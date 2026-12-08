import { module, test } from 'qunit';
import Message from 'hyperchannel/models/message';
import Channel from 'hyperchannel/models/channel';
import UserChannel from 'hyperchannel/models/user_channel';
import { messageKey } from 'hyperchannel/utils/message-key';
import channelMessageFromSockethubObject from 'hyperchannel/utils/channel-message-from-sockethub-object';
import {
  serviceForChannel,
  moduleChannelName,
  moduleChannelType,
  chatMessageFromSockethubObject,
  chatMessageFromChannelMessage,
  channelMessageFromChatMessage
} from 'hyperchannel/utils/chat-message-mapping';
import { ircAccount, xmppAccount } from '../../fixtures/accounts';

module('Unit | Utility | chat message mapping', function () {
  test('#serviceForChannel describes an XMPP room', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    assert.deepEqual(serviceForChannel(channel), { protocol: 'XMPP', domain: 'kosmos.chat' });
  });

  test('#serviceForChannel describes an IRC channel', function (assert) {
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });
    assert.deepEqual(serviceForChannel(channel), { protocol: 'IRC', domain: 'irc.libera.chat' });
  });

  test('#moduleChannelName uses the name for rooms and the bare JID for XMPP DMs', function (assert) {
    assert.strictEqual(
      moduleChannelName(new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' })),
      'kosmos-dev@kosmos.chat'
    );
    assert.strictEqual(
      moduleChannelName(new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org/phone' })),
      'walter@kosmos.org'
    );
  });

  test('#moduleChannelType distinguishes rooms and DMs', function (assert) {
    assert.strictEqual(
      moduleChannelType(new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' })),
      'room'
    );
    assert.strictEqual(
      moduleChannelType(new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org' })),
      'person'
    );
  });

  test('#chatMessageFromSockethubObject maps an action message', function (assert) {
    const chatMessage = chatMessageFromSockethubObject({
      actor: { id: 'room@conference.example.org/alice', type: 'person', name: 'alice' },
      object: {
        type: 'me',
        content: 'waves',
        id: 'msg-1',
        'xmpp:stanza-id': 'sid-1'
      },
      published: '2023-01-02T03:04:05Z'
    });

    assert.deepEqual(chatMessage, {
      timestamp: Date.parse('2023-01-02T03:04:05Z'),
      from: 'alice',
      text: 'waves',
      type: 'action',
      id: 'msg-1',
      'xmpp:stanza-id': 'sid-1'
    });
  });

  test('#chatMessageFromChannelMessage maps an own sent message', function (assert) {
    const chatMessage = chatMessageFromChannelMessage(new Message({
      type: 'message-chat',
      date: new Date('2023-01-02T03:04:05Z'),
      nickname: 'jimmy',
      content: 'hi',
      id: 'hc-1'
    }));

    assert.deepEqual(chatMessage, {
      timestamp: Date.parse('2023-01-02T03:04:05Z'),
      from: 'jimmy',
      text: 'hi',
      id: 'hc-1'
    });
  });

  test('#channelMessageFromChatMessage maps a cached message to a Message', function (assert) {
    const message = channelMessageFromChatMessage({
      timestamp: Date.parse('2023-01-02T03:04:05Z'),
      from: 'alice',
      text: 'hello',
      id: 'msg-1',
      'xmpp:stanza-id': 'sid-1'
    });

    assert.ok(message instanceof Message);
    assert.strictEqual(message.nickname, 'alice');
    assert.strictEqual(message.content, 'hello');
    assert.strictEqual(message.id, 'msg-1');
    assert.strictEqual(message.sid, 'sid-1');
    assert.strictEqual(message.date.getTime(), Date.parse('2023-01-02T03:04:05Z'));
  });

  test('round-tripping through the cache keeps the message key stable', function (assert) {
    const sockethubMessage = {
      actor: { id: 'room@conference.example.org/alice', type: 'person', name: 'alice' },
      object: { type: 'message', content: 'hello', id: 'msg-1', 'xmpp:stanza-id': 'sid-1' },
      published: '2023-01-02T03:04:05Z'
    };

    const live = channelMessageFromSockethubObject(sockethubMessage);
    const cached = channelMessageFromChatMessage(chatMessageFromSockethubObject(sockethubMessage));

    assert.strictEqual(messageKey(cached), messageKey(live));
  });

  test('#chatMessageFromChannelMessage reuses the live message timestamp', function (assert) {
    // No `published`: the live mapping assigns the clock. The cache record must
    // reuse that exact timestamp, not read the clock again (which could cross a
    // millisecond boundary and duplicate the message on reload).
    const live = channelMessageFromSockethubObject({
      actor: { id: 'raucao@irc.libera.chat', type: 'person', name: 'raucao' },
      object: { type: 'message', content: 'hey' }
    });

    assert.strictEqual(chatMessageFromChannelMessage(live).timestamp, live.date.getTime());
  });

  test('round-tripping a live message through the cache keeps the key stable', function (assert) {
    const sockethubMessage = {
      actor: { id: 'room@conference.example.org/alice', type: 'person', name: 'alice' },
      object: { type: 'message', content: 'hello', id: 'msg-1', 'xmpp:stanza-id': 'sid-1' },
      published: '2023-01-02T03:04:05Z'
    };

    // The production write path: the live activity becomes a Message and the
    // cache record is derived from *that* Message (reusing its timestamp), then
    // reloaded from the cache.
    const live = channelMessageFromSockethubObject(sockethubMessage);
    const cached = channelMessageFromChatMessage(chatMessageFromChannelMessage(live));

    assert.strictEqual(messageKey(cached), messageKey(live));
  });
});
