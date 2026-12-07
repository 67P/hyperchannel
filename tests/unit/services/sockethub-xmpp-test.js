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
});
