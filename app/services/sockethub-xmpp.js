import Service, { service } from '@ember/service';
import { isEmpty, isPresent } from '@ember/utils';
import UserChannel from 'hyperchannel/models/user_channel';
import channelMessageFromSockethubObject from 'hyperchannel/utils/channel-message-from-sockethub-object';
import { chatMessageFromChannelMessage } from 'hyperchannel/utils/chat-message-mapping';
import bareJid from 'hyperchannel/utils/bare-jid';

/**
 * This service provides helpers for SocketHub XMPP communications
 * @class hyperchannel/services/sockethub-xmpp
 */
export default class SockethubXmppService extends Service {

  @service sockethub;
  @service logger;
  @service coms;
  @service('remotestorage') storage;

  get sockethubClient () {
    return this.sockethub.client;
  }

  /**
   * Build an activity object for sending to Sockethub
   * @private
   */
  buildActivityObject (account, details) {
    let baseObject = {
      '@context': this.sockethub.contextFor('xmpp'),
      actor: { id: account.sockethubPersonId, type: 'person' }
    };

    return { ...baseObject, ...details };
  }

  /**
   * Build a message object
   * @private
   */
  buildMessageObject (account, target, message) {
    const job = this.buildActivityObject(account, {
      type: 'send',
      target: target,
      object: {
        type: 'message',
        id: message.id,
        content: message.content
      }
    });

    if (message.replaceId) {
      job.object['xmpp:replace'] = { id: message.replaceId };
    }

    return job;
  }

  connectWithCredentials (userAddress, password, callback) {
    const sockethubPersonId = `${userAddress}/hyperchannel`;

    const credentialsJob = {
      '@context': this.sockethub.contextFor('xmpp'),
      type: 'credentials',
      actor: { id: sockethubPersonId, type: 'person' },
      object: {
        type: 'credentials',
        userAddress,
        password: password,
        resource: 'hyperchannel'
      }
    };

    const connectJob = {
      '@context': this.sockethub.contextFor('xmpp'),
      type: 'connect',
      actor: { id: sockethubPersonId, type: 'person' }
    };

    this.log('xmpp', 'connecting to XMPP server...');
    this.sockethubClient.socket.emit('credentials', credentialsJob, (msg) => {
      const error = (msg && typeof msg === 'object') ? msg.error : msg;
      if (error) { this.log('xmpp', 'failed to store credentials: ', error); }
    });
    this.sockethubClient.socket.emit('message', connectJob, callback);
  }

  /**
   * Connect to an XMPP server
   *
   * @param {Account} account
   * @public
   */
  connect (account) {
    const credentialsJob = this.buildActivityObject(account, {
      type: 'credentials',
      object: {
        type: 'credentials',
        userAddress: account.username, // JID
        password: account.password,
        resource: 'hyperchannel'
      }
    });

    const connectJob = this.buildActivityObject(account, {
      type: 'connect'
    });

    this.log('xmpp', 'connecting to XMPP server...');
    this.sockethubClient.socket.emit('credentials', credentialsJob, (msg) => {
      const error = (msg && typeof msg === 'object') ? msg.error : msg;
      if (error) { this.log('xmpp', 'failed to store credentials: ', error); }
    });
    this.sockethubClient.socket.emit('message', connectJob, (message) => {
      if (message.error) {
        this.log('xmpp', 'failed to connect to XMPP server: ', message);
        return;
      }
      this.coms.handleSockethubMessage(message);
      // Become available (needed for PEP), then discover the server's
      // capabilities and catch up on the displayed (read) state (XEP-0490).
      this.setPresence(account, 'online');
      this.queryServerInfo(account);
      this.requestDisplayed(account);
    });
  }

  handleJoinCompleted (message) {
    // Room metadata is fetched before joining (see coms.prepareChannel), so
    // this callback only surfaces join failures.
    if (message?.error) {
      this.log('xmpp', 'join failed', message);
    }
  }

  /**
   * Join a channel/room
   *
   * @param {Channel} channel
   * @param {String} type - Type of channel. Can be "room" or "person".
   * @param {Object} [options] - `history` (false suppresses the room's
   *   discussion history; see coms.prepareChannel).
   * @public
   */
  join (channel, type, options = {}) {
    let joinMsg = this.buildActivityObject(channel.account, {
      type: 'join',
      actor: {
        type: 'person',
        id: channel.sockethubPersonId,
        name: channel.account.nickname
      },
      target: { id: channel.sockethubChannelId, type: type, name: channel.name },
      object: { type: 'join' }
    });
    if (options.history === false) {
      joinMsg.object.history = false;
    }

    this.log('xmpp', 'joining channel', joinMsg);
    this.sockethubClient.socket.emit('message', joinMsg, this.handleJoinCompleted.bind(this));
  }

  /**
   * Send a chat message to a channel
   *
   * @param {Object} target - Channel to send message to
   * @param {Message} - Message instance
   * @public
   */
  transferMessage (target, message) {
    const channel = this.coms.getChannel(target.id);
    const messageJob = this.buildMessageObject(channel.account, target, message);

    this.log('send', 'sending message job', messageJob);
    this.sockethubClient.socket.emit('message', messageJob);
  }

  handlePresenceUpdate (message) {
    if (message.actor.type !== 'room') {
      this.log('xmpp', 'Ignoring non-room presence update:', message.actor.id);
      return;
    }

    const match = message.actor.id.match(/^(.+)\/(.+)$/);

    if (!match) {
      this.log('xmpp', 'Could not parse channel and username from presence update:', message.actor.id);
      return;
    }

    const [, channelId, username] = match;
    const channel = this.coms.getChannel(channelId);

    if (!channel) {
      this.log('xmpp', 'Presence update for unknown channel:', channelId);
      return;
    }

    const isSelf = username === channel.account.nickname;
    if (message.object.presence === 'offline') {
      channel.removeUser(username);
      if (isSelf) { channel.connected = false; }
    } else {
      channel.addUser(username);
      if (isSelf) { channel.connected = true; }
    }

    this.log('xmpp', 'Presence update:', message.actor.id, message.object.presence);
  }

  /**
   * Add an incoming message to a channel
   * @param {Object} messsage
   * @public
   */
  addMessageToChannel (message) {
    if (isEmpty(message.object.content)) return;

    const channel = this.findOrCreateChannelForMessage(message);
    if (!channel) return;

    // The platform leaves `actor.name` unset for 1:1 activities (live carbons
    // and MAM results), so one of our own messages would otherwise be
    // attributed to our resource (`…/hyperchannel`) instead of our nickname.
    // That would break author/client-id dedup against the live copy and cache a
    // second copy of the message. Normalize self-authored activities first.
    if (!message.actor.name &&
        bareJid(message.actor.id) === bareJid(channel.account.sockethubPersonId)) {
      message.actor.name = channel.account.nickname;
    }

    const channelMessage = channelMessageFromSockethubObject(message);
    // Archived MAM results carry `object["xmpp:mam"]`. Sockethub broadcasts a
    // platform's emissions to every session on the instance, so ignore one
    // whose queryId is not the request this channel currently has open, and
    // never treat an archived result as live traffic.
    const mam = message.object['xmpp:mam'];
    if (mam && isPresent(mam.queryId) &&
        mam.queryId !== channel._historyRequest?.queryId) {
      return;
    }
    const historical = Boolean(mam) || channel.isHistoricalMessage(channelMessage);

    // A pending own message is confirmed only by a live echo. An archived copy
    // of our own message (from MAM) must not confirm it: its text may match a
    // distinct pending message, and the archived copy is already deduped
    // against the live one by (author, id).
    if (!historical && message.actor.name &&
       (message.actor.name === channel.account.nickname)) {
      const pendingConfirmed = channel.confirmPendingMessage(message.object.content);
      if (pendingConfirmed) return;
    }

    // Corrections update the original in place (so addMessage returns false),
    // but must still be persisted so the cache can replay the edit.
    const added = channel.addMessage(channelMessage, { historical });
    if (added || channelMessage.replaceId) {
      // Persist the timestamp already assigned to `channelMessage` (the module
      // reads its own clock, which could cross a millisecond boundary and give
      // the cached copy a different key, duplicating the message on reload).
      this.storage.cacheChatMessages(channel, [chatMessageFromChannelMessage(channelMessage)]);
      // A message shown on the active channel is displayed (XEP-0490).
      if (channel.visible) { this.coms.markDisplayed(channel); }
    }
  }

  leave (channel) {
    if (!channel.isUserChannel) {
      const leaveMsg = this.buildActivityObject(channel.account, {
        type: 'leave',
        target: { id: channel.sockethubChannelId, type: 'room' }
      });

      this.log('leave', 'leaving channel', leaveMsg);
      this.sockethubClient.socket.emit('message', leaveMsg, (message) => {
        if (message.error) {
          this.log('leave', 'failed to leave channel: ', message);
        }
      });
    }
  }

  /**
   * Ask for a channel's room info using service discovery
   *
   * @param {Channel} channel
   * @public
   */
  queryRoomInfo (channel) {
    let msg = this.buildActivityObject(channel.account, {
      type: 'query',
      target: {
        id: channel.sockethubChannelId,
        type: 'room'
      },
      object: {
        type: 'room-info'
      }
    });

    this.log('xmpp', 'asking for room info', msg);
    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        console.warn('[xmpp] query (room-info) rejected by Sockethub:', response.error);
      }
    });
  }

  /**
   * Send our presence (availability). Required so the server auto-subscribes
   * this client to the account's PEP nodes before XEP-0490 catch-up.
   * @public
   */
  setPresence (account, presence = 'online') {
    const msg = this.buildActivityObject(account, {
      type: 'update',
      object: { type: 'presence', presence }
    });

    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        this.log('xmpp', 'failed to set presence:', response.error);
      }
    });
  }

  /**
   * Query the account's own server capabilities (disco#info), normalized by the
   * platform. Used to confirm the mandatory publish-options (XEP-0490 §7).
   * @public
   */
  queryServerInfo (account) {
    const msg = this.buildActivityObject(account, {
      type: 'query',
      object: { type: 'server-info' }
    });

    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        console.warn('[xmpp] query (server-info) rejected by Sockethub:', response.error);
      }
    });
  }

  /**
   * Catch up on the displayed (read) state across the user's clients
   * (XEP-0490). The results arrive as a `query`/`displayed` activity.
   * @public
   */
  requestDisplayed (account) {
    const msg = this.buildActivityObject(account, {
      type: 'query',
      object: { type: 'displayed' }
    });

    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        console.warn('[xmpp] query (displayed) rejected by Sockethub:', response.error);
      }
    });
  }

  /**
   * Publish the displayed state for a channel to the account's other clients
   * (XEP-0490). Only call when the server advertised publish-options.
   * @public
   */
  publishDisplayed (channel, { stanzaId }) {
    const msg = this.buildActivityObject(channel.account, {
      type: 'update',
      target: {
        id: channel.sockethubChannelId,
        type: channel.isUserChannel ? 'person' : 'room'
      },
      object: { type: 'displayed', stanzaId, publishOptions: true }
    });

    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        this.log('xmpp', 'displayed publish rejected by Sockethub:', response.error);
      }
    });
  }

  /**
   * Request a page of server-side chat history (XEP-0313 MAM).
   *
   * Results stream back as `send` activities (one per archived message) and a
   * final `query`/`mam` completion carrying the RSM paging state, which
   * `coms.handleHistoryCompletion` uses to advance the cursor.
   *
   * @param {Channel} channel
   * @param {Object} [options] - `before` (RSM id, or true for the most recent
   *   page), `max` (page size), and `queryId` (a client correlation token the
   *   server echoes in the completion, so a late completion can be matched to
   *   its request).
   * @public
   */
  queryHistory (channel, options = {}) {
    const msg = this.buildActivityObject(channel.account, {
      type: 'query',
      target: {
        id: channel.sockethubChannelId,
        type: channel.isUserChannel ? 'person' : 'room'
      },
      object: {
        type: 'mam',
        before: options.before,
        max: options.max,
        queryId: options.queryId
      }
    });

    this.log('xmpp', 'requesting history page', msg);
    this.sockethubClient.socket.emit('message', msg, (response) => {
      if (response && response.error) {
        console.warn('[xmpp] query (mam) rejected by Sockethub:', response.error);
      }
    });
  }

  /**
   * Get the channel for the given message.
   *
   * @param {Object} message
   * @returns {Channel} channel
   * @public
   */
  findOrCreateChannelForMessage (message) {
    const targetChannelId = message.target.id;
    let channel;

    if (message.target.type === 'room') {
      channel = this.coms.channels.find(ch => ch.sockethubChannelId === targetChannelId);

      if (!channel) {
        console.warn('Received message for unknown channel', message);
        return;
      }
    } else {
      // Direct messages are keyed by the peer's bare JID so all resources and
      // both live and MAM copies map to the same channel — except MUC private
      // messages, whose occupant JID identifies a single occupant and must be
      // preserved. For MAM results the `target` is the queried peer, and the
      // message may be from the peer or from us, so derive the peer from
      // whichever side is not our account.
      const account = this.coms.accounts.find(acc =>
        bareJid(acc.sockethubPersonId) === bareJid(message.actor.id) ||
        bareJid(acc.sockethubPersonId) === bareJid(message.target.id)
      );
      const actorIsSelf = account &&
        bareJid(message.actor.id) === bareJid(account.sockethubPersonId);
      const peerJid = actorIsSelf ? message.target.id : message.actor.id;
      const peerId = this.__peerChannelId(peerJid);

      channel = this.coms.channels.find(ch =>
        ch.isUserChannel && ch.sockethubChannelId === peerId);

      if (!channel) {
        if (!account) {
          console.warn('Received direct message for unknown account', message);
          return;
        }
        channel = this.coms.createUserChannel(account, peerJid);
      }
    }

    return channel;
  }

  /**
   * The channel identity for a peer JID: the bare JID for ordinary 1:1
   * conversations, or the full occupant JID (`room@service/nick`) for MUC
   * private messages. Bare-stripping an occupant would merge every occupant's
   * conversation into one and misroute outgoing messages to the room.
   * @private
   */
  __peerChannelId (jid) {
    const bare = bareJid(jid);
    const isOccupant = jid !== bare &&
      this.coms.channels.some(ch =>
        !ch.isUserChannel && ch.sockethubChannelId === bare);
    return isOccupant ? jid : bare;
  }

  /**
   * Create a direct-message channel
   *
   * @param {Account} account
   * @param {String} jid - the peer's JID (an occupant JID is preserved)
   * @returns {UserChannel} user channel
   * @public
   */
  createUserChannel (account, jid) {
    const name = this.__peerChannelId(jid);
    const isMucPm = name !== bareJid(name);
    const channel = new UserChannel({
      account: account,
      name: name,
      displayName: isMucPm ? name.split('/')[1] : name.split('@')[0],
      connected: true,
      isMucPm
    });
    return channel;
  }

  /**
   * Utility function for easier logging
   * @private
   */
  log () {
    this.logger.log(...arguments);
  }

}
