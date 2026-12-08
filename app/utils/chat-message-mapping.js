import { isEmpty, isPresent } from '@ember/utils';
import Message from 'hyperchannel/models/message';
import bareJid from 'hyperchannel/utils/bare-jid';

/**
 * Mapping between the three message representations in play:
 *
 * - a Sockethub ActivityStreams `send` activity (live and MAM history),
 * - the remoteStorage `chat-messages` module's canonical `ChatMessage`
 *   (`{ timestamp, from, text, type?, id?, 'xmpp:stanza-id'? }`),
 * - Hyperchannel's `Message` model.
 *
 * Keeping these in one place is what keeps `messageKey` stable across the live
 * path and the cache/history path, so the same message dedupes instead of
 * showing up twice.
 */

/** Provider descriptor for the chat-messages module (`domain` is opaque). */
export function serviceForChannel (channel) {
  return {
    protocol: channel.protocol,
    domain: channel.domain
  };
}

/**
 * Channel name for the chat-messages module. XMPP DMs are keyed by the peer's
 * bare JID (resources collapse to one conversation) except for MUC private
 * messages, whose occupant JID (`room@service/nick`) identifies a distinct
 * conversation. That JID contains a slash, which would corrupt the module's
 * per-day path walk, so it is encoded into a single path segment. Everything
 * else uses the channel name as-is.
 */
export function moduleChannelName (channel) {
  if (channel.protocol === 'XMPP' && channel.isUserChannel) {
    if (channel.isMucPm) {
      return channel.name.replace(/\//g, '%2F');
    }
    return bareJid(channel.name);
  }
  return channel.name;
}

export function moduleChannelType (channel) {
  return channel.isUserChannel ? 'person' : 'room';
}

/** Sockethub `send` activity -> chat-messages `ChatMessage`. */
export function chatMessageFromSockethubObject (message) {
  const object = message.object ?? {};
  const chatMessage = {
    timestamp: extractTimestamp(message.published),
    from: extractNickname(message.actor),
    text: object.content
  };

  if (isPresent(object.id)) {
    chatMessage.id = object.id;
  }
  if (isPresent(object['xmpp:stanza-id'])) {
    chatMessage['xmpp:stanza-id'] = object['xmpp:stanza-id'];
  }
  if (isPresent(object['xmpp:replace']?.id)) {
    chatMessage['xmpp:replace'] = object['xmpp:replace'].id;
  }
  if (object.type === 'me') {
    chatMessage.type = 'action';
  }

  return chatMessage;
}

/** Hyperchannel `Message` -> chat-messages `ChatMessage` (e.g. own sent messages). */
export function chatMessageFromChannelMessage (message) {
  const chatMessage = {
    timestamp: new Date(message.date).getTime(),
    from: message.nickname,
    text: message.content
  };

  if (isPresent(message.id)) {
    chatMessage.id = message.id;
  }
  if (isPresent(message.sid)) {
    chatMessage['xmpp:stanza-id'] = message.sid;
  }
  if (isPresent(message.replaceId)) {
    chatMessage['xmpp:replace'] = message.replaceId;
  }
  if (message.type === 'message-chat-me') {
    chatMessage.type = 'action';
  }

  return chatMessage;
}

/** chat-messages `ChatMessage` -> Hyperchannel `Message`. */
export function channelMessageFromChatMessage (chatMessage) {
  const message = new Message({
    type: chatMessage.type === 'action' ? 'message-chat-me' : 'message-chat',
    date: new Date(chatMessage.timestamp),
    nickname: chatMessage.from,
    content: chatMessage.text,
    id: chatMessage.id
  });

  if (isPresent(chatMessage['xmpp:stanza-id'])) {
    message.sid = chatMessage['xmpp:stanza-id'];
  }
  if (isPresent(chatMessage['xmpp:replace'])) {
    message.replaceId = chatMessage['xmpp:replace'];
  }

  return message;
}

function extractNickname (actor) {
  if (!actor) {
    return '';
  }
  if (actor.name) {
    return actor.name;
  }
  const matchChannelUser = actor.id?.match(/^.+@.+\/(.*)$/);
  return matchChannelUser ? matchChannelUser[1] : (actor.id ?? '');
}

function extractTimestamp (dateField) {
  if (isEmpty(dateField)) {
    return Date.now();
  }

  const value = dateField.toString();
  // ISO 8601 date string
  if (value.match(/^\d{4}(-\d\d(-\d\d(T\d\d:\d\d(:\d\d)?(\.\d+)?(([+-]\d\d:\d\d)|Z)?)?)?)?$/i)) {
    return new Date(dateField).getTime();
  }
  // unix timestamp
  return Number(dateField);
}
