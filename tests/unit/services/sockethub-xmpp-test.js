import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import Channel from 'hyperchannel/models/channel';
import Message from 'hyperchannel/models/message';
import UserChannel from 'hyperchannel/models/user_channel';
import { xmppAccount } from '../../fixtures/accounts';
import sinon from 'sinon';

function createMockSockethubService () {
  const emittedEvents = [];

  return {
    contextFor () {
      return [
        'https://www.w3.org/ns/activitystreams',
        'https://sockethub.org/ns/v0',
        'https://sockethub.org/ns/context/xmpp'
      ];
    },
    client: {
      socket: {
        emit (event, content, callback) {
          emittedEvents.push({ event, content, callback });
        }
      },
      _emittedEvents: emittedEvents
    }
  };
}

module('Unit | Service | sockethub xmpp', function (hooks) {
  setupTest(hooks);

  test('#handlePresenceUpdate adds new users to the channel', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const presenceUpdate = {
      actor: { id: 'some-channel@kosmos.chat/walter', type: 'room' },
      target: { id: 'jimmy@kosmos.org/hyperchannel', type: 'person' },
      object: { presence: 'online' }
    };

    service.handlePresenceUpdate(presenceUpdate);

    assert.ok(channel.userList.includes('walter'));
  });

  test('#handlePresenceUpdate removes offline users from the channel', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    channel.addUser('walter');
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const presenceUpdate = {
      actor: { id: 'some-channel@kosmos.chat/walter', type: 'room' },
      target: { id: 'jimmy@kosmos.org/hyperchannel', type: 'person' },
      object: { presence: 'offline' }
    };

    service.handlePresenceUpdate(presenceUpdate);

    assert.notOk(channel.userList.includes('walter'));
  });

  test('#handlePresenceUpdate ignores non-room presence updates', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const presenceUpdate = {
      actor: { id: 'walter@kosmos.org/hyperchannel', type: 'person' },
      target: { id: 'jimmy@kosmos.org/hyperchannel', type: 'person' },
      object: { presence: 'online' }
    };

    service.handlePresenceUpdate(presenceUpdate);

    assert.notOk(channel.userList.includes('walter'));
  });

  test('#handlePresenceUpdate marks the channel connected on its own self-presence', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    service.handlePresenceUpdate({
      actor: { id: 'some-channel@kosmos.chat/jimmy', type: 'room' },
      object: { presence: 'online' }
    });
    assert.true(channel.connected, 'own join presence marks the channel connected');

    service.handlePresenceUpdate({
      actor: { id: 'some-channel@kosmos.chat/walter', type: 'room' },
      object: { presence: 'online' }
    });
    assert.true(channel.connected, 'another occupant does not disconnect it');

    service.handlePresenceUpdate({
      actor: { id: 'some-channel@kosmos.chat/jimmy', type: 'room' },
      object: { presence: 'offline' }
    });
    assert.false(channel.connected, 'own leave presence marks it disconnected');
  });

  test('#findOrCreateChannelForMessage returns the channel for a given message', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const message = {
      actor: {
        id: 'some_user@some-server.com/hyperchannel',
        type: 'person',
        name: 'some_user'
      },
      target: {
        id: 'some-channel@kosmos.chat',
        type: 'room',
        name: 'some-channel@kosmos.chat'
      },
      object: {
        type: 'message',
        content: 'hello world'
      }
    };

    assert.strictEqual(service.findOrCreateChannelForMessage(message), channel);
  });

  test('#addMessageToChannel adds the message to the channel', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const message = {
      actor: {
        id: 'some_user@some-server.com/hyperchannel',
        type: 'person',
        name: 'some_user'
      },
      target: {
        id: 'some-channel@kosmos.chat',
        type: 'room',
        name: 'some-channel@kosmos.chat'
      },
      object: {
        type: 'message',
        content: 'hello world'
      }
    };

    service.addMessageToChannel(message);

    assert.strictEqual(channel.messages.at(-1).content, 'hello world');
  });

  test('#addMessageToChannel updates pending status when receiving an outgoing message', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    const outgoingMessage = new Message({
      type: 'message-chat',
      date: new Date(),
      nickname: 'jimmy',
      content: 'yo, gang!',
      pending: true
    });
    channel.messages.push(outgoingMessage);

    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const message = {
      actor: { id: 'kosmos-dev@kosmos.chat/jimmy', type: 'person', name: 'jimmy' },
      target: { id: 'kosmos-dev@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'yo, gang!' }
    };

    service.addMessageToChannel(message);

    assert.strictEqual(channel.messages.filter(m => m.nickname === 'jimmy').length, 1);
    assert.strictEqual(channel.messages.at(-1).content, 'yo, gang!');
    assert.notOk(channel.messages.at(-1).pending);
  });

  test('#createUserChannel', function (assert) {
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const channel = service.createUserChannel(xmppAccount, 'walter@kosmos.org/phone');

    assert.strictEqual(channel.name, 'walter@kosmos.org', 'keys the DM by the peer bare JID');
    assert.strictEqual(channel.displayName, 'walter');
    assert.ok(channel.isUserChannel);
    assert.ok(channel.connected);
  });

  test('#createUserChannel preserves a MUC occupant JID when the room is joined', function (assert) {
    const room = new Channel({ account: xmppAccount, name: 'party@conference.kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ room ]
    });
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService });

    const channel = service.createUserChannel(xmppAccount, 'party@conference.kosmos.chat/alice');

    assert.strictEqual(channel.name, 'party@conference.kosmos.chat/alice', 'preserves the occupant JID');
    assert.strictEqual(channel.displayName, 'alice');
    assert.true(channel.isMucPm, 'flagged as a MUC private message');
  });

  test('#addMessageToChannel does not let an archived own message confirm a pending one', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    channel.historyFetchStartedAt = Date.now();
    const pending = new Message({
      type: 'message-chat', date: new Date(), nickname: 'jimmy',
      content: 'same text', pending: true, id: 'hc-1'
    });
    channel.messages.push(pending);

    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'kosmos-dev@kosmos.chat/jimmy', type: 'person', name: 'jimmy' },
      target: { id: 'kosmos-dev@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'same text', id: 'arch-1', 'xmpp:stanza-id': 'sid-1' },
      published: '2020-01-01T00:00:00.000Z'
    });

    assert.true(pending.pending, 'the pending message is not confirmed by the archived copy');
    assert.true(channel.messages.some(m => m.sid === 'sid-1'), 'the archived message is added');
    assert.true(storage.cacheChatMessages.called, 'the archived message is cached');
  });

  test('#addMessageToChannel normalizes a self-authored 1:1 MAM result to our nickname', function (assert) {
    const channel = new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org' });
    // Live/locally cached copy of our own sent message.
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'jimmy', content: 'hi there', id: 'hc-1'
    }));

    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'jimmy@kosmos.org/hyperchannel', type: 'person' },
      target: { id: 'walter@kosmos.org', type: 'person' },
      object: { type: 'message', content: 'hi there', id: 'hc-1', 'xmpp:mam': {} },
      published: '2024-01-01T00:00:00.000Z'
    });

    assert.strictEqual(
      channel.messages.filter(m => m.type === 'message-chat' && m.content === 'hi there').length,
      1,
      'dedupes the archived copy against the live one'
    );
    assert.notOk(storage.cacheChatMessages.called, 'does not cache the duplicate archived copy');
  });

  test('#addMessageToChannel caches a message correction', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    channel.messages.push(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'typo', id: 'orig-1'
    }));

    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'kosmos-dev@kosmos.chat/alice', type: 'person', name: 'alice' },
      target: { id: 'kosmos-dev@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'fixed', id: 'corr-1', 'xmpp:replace': { id: 'orig-1' } },
      published: '2024-01-01T00:05:00.000Z'
    });

    assert.strictEqual(channel.messages.find(m => m.id === 'orig-1').content, 'fixed', 'applies the correction');
    assert.true(storage.cacheChatMessages.calledOnce, 'caches the correction');
    assert.strictEqual(
      storage.cacheChatMessages.getCall(0).args[1][0]['xmpp:replace'], 'orig-1',
      'persists the replace link');
  });

  test('#addMessageToChannel treats an archived MAM result as historical', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    channel._historyRequest = { queryId: 'tok-1' };
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'kosmos-dev@kosmos.chat/alice', type: 'person', name: 'alice' },
      target: { id: 'kosmos-dev@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'old', id: 'a1', 'xmpp:mam': { queryId: 'tok-1' } },
      published: '2020-01-01T00:00:00.000Z'
    });

    assert.true(channel.messages.some(m => m.id === 'a1'), 'adds the archived message');
    assert.false(channel.unreadMessages, 'an archived message never marks the channel unread');
    assert.true(storage.cacheChatMessages.called, 'caches it');
  });

  test('#addMessageToChannel ignores an archived result for a query it did not issue', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos-dev@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'kosmos-dev@kosmos.chat/alice', type: 'person', name: 'alice' },
      target: { id: 'kosmos-dev@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'elsewhere', id: 'a2', 'xmpp:mam': { queryId: 'other' } },
      published: '2020-01-01T00:00:00.000Z'
    });

    assert.notOk(channel.messages.some(m => m.id === 'a2'), 'ignores the result');
    assert.notOk(storage.cacheChatMessages.called, 'does not cache it');
  });

  test('#transferMessage', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'elsalvador@chat.hackerbeach.org' });
    const message = new Message({ content: 'Only 4 days until 2022!', id: 'hc-123abcde'});
    const coms = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = this.owner.factoryFor('service:sockethub-xmpp').create({
      sockethub: mockSockethub, coms
    });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');

    const target = { id: channel.sockethubChannelId, type: 'room', name: channel.name };

    xmpp.transferMessage(target, message);

    assert.ok(socketEmitSpy.calledOnce, 'emits a sockethub job message');

    const jobMessage = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(jobMessage.type, 'send', 'job type is correct');
    assert.strictEqual(jobMessage.object.type, 'message', 'job object type is correct');
    assert.strictEqual(jobMessage.object.content, 'Only 4 days until 2022!', 'job object content is correct');
    assert.strictEqual(jobMessage.object.id, 'hc-123abcde', 'job object contains a message ID');
    assert.ok(Array.isArray(jobMessage['@context']), '@context is an array');
  });

  test('#transferMessage for correction', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'elsalvador@chat.hackerbeach.org' });
    const message = new Message({
      content: 'Only 4 days until 2022!',
      id: 'hc-123abcde', replaceId: 'hc-234ghijk'
    });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = this.owner.factoryFor('service:sockethub-xmpp').create({
      sockethub: mockSockethub,
      coms: comsService
    });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');

    const target = { id: channel.sockethubChannelId, type: 'room', name: channel.name };

    xmpp.transferMessage(target, message);

    const jobMessage = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(jobMessage.object.id, 'hc-123abcde', 'job object contains a message ID');
    assert.deepEqual(jobMessage.object['xmpp:replace'], { id: 'hc-234ghijk' }, 'job object contains the replace property');
  });

  test('#queryRoomInfo emits a query message with object type room-info', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'elsalvador@chat.hackerbeach.org' });
    const coms = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = this.owner.factoryFor('service:sockethub-xmpp').create({
      sockethub: mockSockethub, coms
    });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');

    xmpp.queryRoomInfo(channel);

    assert.ok(socketEmitSpy.calledOnce, 'emits a sockethub job message');

    const jobMessage = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(jobMessage.type, 'query', 'job type is query');
    assert.strictEqual(jobMessage.object.type, 'room-info', 'job object type is room-info');
    assert.strictEqual(jobMessage.target.id, 'elsalvador@chat.hackerbeach.org', 'job target JID is correct');
    assert.strictEqual(jobMessage.target.type, 'room', 'job target type is correct');
  });

  test('#queryHistory emits a query/mam job with the paging cursor', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'elsalvador@chat.hackerbeach.org' });
    const coms = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = this.owner.factoryFor('service:sockethub-xmpp').create({ sockethub: mockSockethub, coms });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');

    xmpp.queryHistory(channel, { before: true, max: 30 });

    assert.ok(socketEmitSpy.calledOnce, 'emits a sockethub job message');
    const job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'query', 'job type is query');
    assert.strictEqual(job.object.type, 'mam', 'job object type is mam');
    assert.true(job.object.before, 'requests the most recent page');
    assert.strictEqual(job.object.max, 30, 'page size is the job max');
    assert.strictEqual(job.target.id, 'elsalvador@chat.hackerbeach.org');
    assert.strictEqual(job.target.type, 'room');  });

  test('#queryHistory targets a DM channel as a person with a cursor', function (assert) {
    const channel = new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org' });
    const coms = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = this.owner.factoryFor('service:sockethub-xmpp').create({ sockethub: mockSockethub, coms });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');

    xmpp.queryHistory(channel, { before: 'arch-1', max: 30 });

    const job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.target.type, 'person');
    assert.strictEqual(job.target.id, 'walter@kosmos.org');
    assert.strictEqual(job.object.before, 'arch-1');
  });

  test('#addMessageToChannel caches a newly added message once', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    const message = {
      actor: { id: 'some_user@some-server.com/hyperchannel', type: 'person', name: 'some_user' },
      target: { id: 'some-channel@kosmos.chat', type: 'room', name: 'some-channel@kosmos.chat' },
      object: { type: 'message', content: 'hello world', id: 'm1' },
      published: '2024-01-05T00:00:00.000Z'
    };

    service.addMessageToChannel(message);
    service.addMessageToChannel(message);

    assert.true(storage.cacheChatMessages.calledOnce, 'caches only the newly added message');
    assert.deepEqual(storage.cacheChatMessages.getCall(0).args[1][0], {
      timestamp: Date.parse('2024-01-05T00:00:00.000Z'),
      from: 'some_user',
      text: 'hello world',
      id: 'm1'
    });
  });

  test('#addMessageToChannel caches history without marking the channel unread', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'some-channel@kosmos.chat' });
    channel.historyFetchStartedAt = Date.now();
    const comsService = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const storage = { cacheChatMessages: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:sockethub-xmpp').create({ coms: comsService, storage });

    service.addMessageToChannel({
      actor: { id: 'some-channel@kosmos.chat/alice', type: 'person', name: 'alice' },
      target: { id: 'some-channel@kosmos.chat', type: 'room' },
      object: { type: 'message', content: 'an old one', id: 'h1' },
      published: '2020-01-01T00:00:00.000Z'
    });

    assert.true(storage.cacheChatMessages.calledOnce, 'history is still cached');
    assert.false(channel.unreadMessages, 'history does not mark the channel unread');
  });

  function xmppServiceWithSocket (context) {
    const channel = new Channel({ account: xmppAccount, name: 'elsalvador@chat.hackerbeach.org' });
    const coms = context.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const mockSockethub = createMockSockethubService();
    const xmpp = context.owner.factoryFor('service:sockethub-xmpp').create({
      sockethub: mockSockethub, coms
    });
    const socketEmitSpy = sinon.spy(mockSockethub.client.socket, 'emit');
    return { channel, xmpp, socketEmitSpy };
  }

  test('#join requests no discussion history only when asked', function (assert) {
    const { channel, xmpp, socketEmitSpy } = xmppServiceWithSocket(this);

    xmpp.join(channel, 'room', { history: false });
    let job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'join', 'job type is join');
    assert.strictEqual(job.object.type, 'join', 'join object type');
    assert.false(job.object.history, 'requests no discussion history');

    socketEmitSpy.resetHistory();
    xmpp.join(channel, 'room');
    job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.object.history, undefined, 'no history option by default');
  });

  test('#publishDisplayed emits an update/displayed job', function (assert) {
    const { channel, xmpp, socketEmitSpy } = xmppServiceWithSocket(this);

    xmpp.publishDisplayed(channel, { stanzaId: 'sid-1' });

    const job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'update', 'job type is update');
    assert.strictEqual(job.object.type, 'displayed', 'object type is displayed');
    assert.strictEqual(job.object.stanzaId, 'sid-1', 'carries the stanza-id');
    assert.true(job.object.publishOptions, 'confirms publish-options');
    assert.strictEqual(job.target.id, 'elsalvador@chat.hackerbeach.org');
    assert.strictEqual(job.target.type, 'room');
  });

  test('#setPresence / #queryServerInfo / #requestDisplayed emit the expected jobs', function (assert) {
    const { xmpp, socketEmitSpy } = xmppServiceWithSocket(this);

    xmpp.setPresence(xmppAccount, 'online');
    let job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'update');
    assert.strictEqual(job.object.type, 'presence');
    assert.strictEqual(job.object.presence, 'online');

    socketEmitSpy.resetHistory();
    xmpp.queryServerInfo(xmppAccount);
    job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'query');
    assert.strictEqual(job.object.type, 'server-info');

    socketEmitSpy.resetHistory();
    xmpp.requestDisplayed(xmppAccount);
    job = socketEmitSpy.getCall(0).args[1];
    assert.strictEqual(job.type, 'query');
    assert.strictEqual(job.object.type, 'displayed');
  });
});
