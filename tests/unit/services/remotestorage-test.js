import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import Channel from 'hyperchannel/models/channel';
import Message from 'hyperchannel/models/message';
import UserChannel from 'hyperchannel/models/user_channel';
import { ircAccount, xmppAccount } from '../../fixtures/accounts';

/**
 * Replace the real chat-messages module with a fake `Channel` class that
 * records the calls the storage service makes.
 */
function stubChatMessages (service, behavior = {}) {
  const calls = { archives: [] };

  class FakeChannel {
    constructor (options) { calls.options = options; }

    getMessages (options) {
      calls.getMessages = options;
      if (behavior.getMessages) { return behavior.getMessages(options); }
      return Promise.resolve(behavior.messages ?? []);
    }

    getMeta () {
      return Promise.resolve(behavior.meta ?? null);
    }

    getDisplayed () {
      if (behavior.getDisplayed) { return behavior.getDisplayed(); }
      return Promise.resolve(behavior.displayed ?? null);
    }

    setDisplayed (pointer) {
      calls.setDisplayed = pointer;
      return Promise.resolve(true);
    }

    openArchive (date) {
      return {
        addMessages: (messages) => {
          calls.archives.push({ date, messages });
          return Promise.resolve(true);
        }
      };
    }
  }

  service.rs = { chatMessages: { Channel: FakeChannel } };
  return calls;
}

module('Unit | Service | remotestorage', function (hooks) {
  setupTest(hooks);

  test('#rs returns a remoteStorage instance', function (assert) {
    let service = this.owner.lookup('service:remotestorage');
    let remoteStorage = service.rs;

    assert.strictEqual(typeof remoteStorage.scope, 'function');
  });

  test('#chatChannelFor builds the module channel options', function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });

    service.chatChannelFor(channel);

    assert.deepEqual(calls.options, {
      service: { protocol: 'XMPP', domain: 'kosmos.chat' },
      name: 'kosmos-dev@kosmos.chat',
      type: 'room'
    });
  });

  test('#chatChannelFor keys XMPP DMs by the peer bare JID', function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org/phone' });

    service.chatChannelFor(channel);

    assert.strictEqual(calls.options.name, 'walter@kosmos.org');
    assert.strictEqual(calls.options.type, 'person');
  });

  test('#getCachedMessages maps cached chat messages to Message instances', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    stubChatMessages(service, {
      messages: [
        { timestamp: Date.parse('2023-01-02T03:04:05Z'), from: 'alice', text: 'hi', id: 'm1' }
      ]
    });
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    const messages = await service.getCachedMessages(channel, { limit: 10 });

    assert.strictEqual(messages.length, 1);
    assert.ok(messages[0] instanceof Message);
    assert.strictEqual(messages[0].nickname, 'alice');
    assert.strictEqual(messages[0].content, 'hi');
  });

  test('#getCachedMessages passes its options through and swallows read errors', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service, {
      getMessages: () => Promise.reject(new Error('offline'))
    });
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    const messages = await service.getCachedMessages(channel, { limit: 5 });

    assert.deepEqual(calls.getMessages, { limit: 5 }, 'passes the options to the module');
    assert.deepEqual(messages, [], 'returns an empty list on error');
  });

  test('#cacheChatMessages groups messages by UTC day', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    await service.cacheChatMessages(channel, [
      { timestamp: Date.parse('2023-01-02T23:59:00Z'), from: 'alice', text: 'late' },
      { timestamp: Date.parse('2023-01-03T00:01:00Z'), from: 'bob', text: 'early' },
      { timestamp: Date.parse('2023-01-02T12:00:00Z'), from: 'carol', text: 'noon' }
    ]);

    assert.strictEqual(calls.archives.length, 2, 'opens one archive per day');
    const day2 = calls.archives.find(a => a.date.toISOString().startsWith('2023-01-02'));
    const day3 = calls.archives.find(a => a.date.toISOString().startsWith('2023-01-03'));
    assert.strictEqual(day2.messages.length, 2);
    assert.strictEqual(day3.messages.length, 1);
  });

  test('#cacheChatMessages skips empty content without touching the module', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    await service.cacheChatMessages(channel, [
      { timestamp: Date.now(), from: 'alice', text: '' },
      null
    ]);

    assert.strictEqual(calls.archives.length, 0);
  });

  test('#chatChannelFor keys a MUC private message by a path-safe occupant JID', function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new UserChannel({
      account: xmppAccount,
      name: 'party@conference.kosmos.chat/alice',
      isMucPm: true
    });

    service.chatChannelFor(channel);

    assert.strictEqual(calls.options.name, 'party@conference.kosmos.chat%2Falice');
    assert.strictEqual(calls.options.type, 'person');
  });

  test('#getDisplayed maps the module displayed document', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    stubChatMessages(service, { displayed: { id: 'sid-1', timestamp: 123 } });
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    const pointer = await service.getDisplayed(channel);

    assert.deepEqual(pointer, { id: 'sid-1', timestamp: 123 });
  });

  test('#getDisplayed returns null when unset or on error', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    stubChatMessages(service, { getDisplayed: () => Promise.reject(new Error('offline')) });
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    assert.strictEqual(await service.getDisplayed(channel), null, 'returns null on error');
  });

  test('#setDisplayed stores only a resolved pointer', async function (assert) {
    const service = this.owner.lookup('service:remotestorage');
    const calls = stubChatMessages(service);
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });

    await service.setDisplayed(channel, { id: 'sid-1', timestamp: 456 });
    assert.deepEqual(calls.setDisplayed, { id: 'sid-1', timestamp: 456 });

    await service.setDisplayed(channel, { id: 'sid-1' });
    assert.deepEqual(calls.setDisplayed, { id: 'sid-1', timestamp: 456 }, 'ignores a pointer without a timestamp');
  });

});
