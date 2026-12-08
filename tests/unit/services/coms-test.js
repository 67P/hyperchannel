import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import sinon from 'sinon';
import Channel from 'hyperchannel/models/channel';
import Message from 'hyperchannel/models/message';
import UserChannel from 'hyperchannel/models/user_channel';
import XmppAccount from 'hyperchannel/models/account/xmpp';
import { TrackedArray } from 'tracked-built-ins';
import { ircAccount, xmppAccount } from '../../fixtures/accounts';

function jsonResponse (body) {
  return Promise.resolve({ json: () => Promise.resolve(body) });
}

function flush () {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function archivePage (messages, previous) {
  return { today: { messages, previous } };
}

function archiveMessage (id, from = 'alice', text = `message ${id}`) {
  return { id, from, text, timestamp: '2024-01-05T00:00:00.000Z' };
}

module('Unit | Service | coms', function (hooks) {
  setupTest(hooks);

  hooks.afterEach(function () {
    sinon.restore();
  });

  test('#connectServer calls connect on the appropriate transport service', function (assert) {
    const ircStub = { connect: function () {} };
    const connectStub = sinon.stub(ircStub, 'connect');
    const service = this.owner.factoryFor('service:coms').create({ irc: ircStub });

    service.connectServer(ircAccount);

    assert.ok(connectStub.calledOnce);
    assert.ok(connectStub.calledWith(ircAccount));
  });

  test('#joinChannel calls join on the appropriate transport service', function (assert) {
    const xmppStub = { join: function () {} };
    const joinStub = sinon.stub(xmppStub, 'join');
    const service = this.owner.factoryFor('service:coms').create({ xmpp: xmppStub });

    const channel = new Channel({
      account: xmppAccount,
      name: 'kosmos-random@kosmos.chat'
    });

    service.joinChannel(channel, 'room');

    assert.ok(joinStub.calledOnce);
    assert.ok(joinStub.calledWith(channel, 'room'));
  });

  test('#transferMessage calls transferMessage on the appropriate transport service', function (assert) {
    
    const msg = new Message({
      content: 'hello world',
      id: 'hc-1234abcd'
    });
    const xmppStub = {
      transferMessage: function (target, message) {
        assert.strictEqual(target.id, 'testchannel@kosmos.chat');
        assert.strictEqual(target.type, 'room');
        assert.strictEqual(target.name, 'testchannel@kosmos.chat');
        assert.strictEqual(message, msg);
      }
    };
    const service = this.owner.factoryFor('service:coms').create({ xmpp: xmppStub });

    const channel = new Channel({
      account: xmppAccount,
      name: 'testchannel@kosmos.chat'
    });

    service.transferMessage(channel, msg);
  });

  test('#updateChannelUserList updates the users and connects the channel', function (assert) {
    const observeMessage = {
      "type": "observe",
      "actor": {
          "id": "kosmos@kosmos.chat",
          "type": "room",
          "name": "kosmos"
      },
      "target": {
        "id": "jimmy@kosmos.org/hyperchannel",
        "type": "person"
      },
      "context": "xmpp",
      "object": {
          "type": "attendance",
          "members": [
              "derbumi",
              "galfert",
              "gregkare",
              "raucao",
              "slvrbckt"
          ]
      },
      "published": "2017-06-23T15:44:54.383Z"
    };

    const channel = new Channel({
      account: xmppAccount,
      name: 'kosmos@kosmos.chat',
      connected: false
    });

    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ],
      channels: [ channel ]
    });

    service.updateChannelUserList(observeMessage);

    assert.ok(channel.connected);
    assert.strictEqual(channel.userList.length, 5);
    assert.ok(channel.userList instanceof TrackedArray, 'user list stays tracked');
  });

  test('#updateChannelUserList accepts the IRC attendance response', function (assert) {
    const channel = new Channel({
      account: ircAccount,
      name: '#kosmos',
      connected: false
    });

    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount ],
      channels: [ channel ]
    });

    service.updateChannelUserList({
      type: 'query',
      actor: { id: '#kosmos@irc.libera.chat', type: 'room', name: '#kosmos' },
      target: { id: 'jimmy@irc.libera.chat', type: 'person', name: 'jimmy' },
      object: {
        type: 'attendance',
        members: [ 'raucao', 'galfert', 'jimmy' ],
        roles: { raucao: 'owner' }
      }
    });

    assert.ok(channel.connected);
    assert.deepEqual([...channel.userList], [ 'raucao', 'galfert', 'jimmy' ]);
  });

  test('#updateChannelTopic sets the channel topic from the object content', function (assert) {
    const channel = new Channel({
      account: ircAccount,
      name: '#kosmos'
    });

    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount ],
      channels: [ channel ]
    });

    service.updateChannelTopic({
      type: 'update',
      actor: { type: 'person', id: 'raucao@irc.libera.chat', name: 'raucao' },
      target: { type: 'room', id: '#kosmos@irc.libera.chat', name: '#kosmos' },
      object: { type: 'topic', content: 'Fixing IRC topics' }
    });

    assert.strictEqual(channel.topic, 'Fixing IRC topics');
    assert.strictEqual(channel.formattedTopic.toString(), 'Fixing IRC topics');
  });

  test('#sortedChannels returns channels sorted by name', function (assert) {
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount ]
    });

    ['dominica', 'phu quoc', 'lamu', 'canoa', 'flores'].forEach(cn => {
      service.channels.push(new Channel({ account: ircAccount, name: cn }));
    })

    assert.deepEqual(service.sortedChannels.map(ch => ch.name),
                     [ 'canoa', 'dominica', 'flores', 'lamu', 'phu quoc' ]);
  });

  test('#channelDomains returns unique domains of all channels', function (assert) {
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount, xmppAccount ]
    });
    service.channels.push(new Channel({ account: ircAccount, name: 'kosmos' }));
    service.channels.push(new Channel({ account: ircAccount, name: 'kosmos-random' }));
    service.channels.push(new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' }));
    service.channels.push(new Channel({ account: xmppAccount, name: 'chat@dino.im' }));

    assert.deepEqual(service.channelDomains, ['dino.im', 'irc.libera.chat', 'kosmos.chat']);
  });

  test('#groupedChannelsByDomain returns channels grouped by domain', function (assert) {
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount, xmppAccount ]
    });
    service.channels.push(new Channel({ account: ircAccount, name: 'kosmos' }));
    service.channels.push(new Channel({ account: ircAccount, name: 'kosmos-random' }));
    service.channels.push(new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' }));
    service.channels.push(new Channel({ account: xmppAccount, name: 'chat@dino.im' }));

    const channels = service.groupedChannelsByDomain;

    assert.deepEqual(channels[0].domain, 'dino.im');
    assert.deepEqual(channels[0].channels.length, 1);
    assert.deepEqual(channels[1].domain, 'irc.libera.chat');
    assert.deepEqual(channels[1].channels.length, 2);
    assert.deepEqual(channels[2].domain, 'kosmos.chat');
    assert.deepEqual(channels[2].channels.length, 1);
    assert.deepEqual(channels[2].channels[0].name, 'kosmos@kosmos.chat');
  });

  test('#activeChannel returns the currently active channel', function (assert) {
    const channel1 = new Channel({ account: ircAccount, name: 'kosmos', visible: false });
    const channel2 = new Channel({ account: xmppAccount, name: 'chat@dino.im', visible: true });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount, xmppAccount ],
      channels: [ channel1, channel2 ]
    });

    assert.strictEqual(service.activeChannel, channel2);
  });

  test('#updateChannelRoomInfo updates all standard and extended room info on the channel', function (assert) {
    const channel = new Channel({
      account: xmppAccount,
      name: 'kosmos@kosmos.chat',
      displayName: 'kosmos@kosmos.chat',
      connected: false
    });

    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ],
      channels: [ channel ]
    });

    const roomInfoMessage = {
      type: 'query',
      actor: {
        id: 'kosmos@kosmos.chat',
        type: 'room',
        name: 'Kosmos Development Room'
      },
      object: {
        type: 'room-info',
        features: [
          'http://jabber.org/protocol/muc',
          'muc_persistent'
        ],
        identities: [
          {
            category: 'conference',
            type: 'text',
            name: 'Kosmos Development Room'
          }
        ],
        roominfo: {
          description: {
            type: 'text-single',
            label: 'Room description',
            value: 'The main development room.'
          },
          occupants: {
            type: 'text-single',
            label: 'Number of occupants',
            value: 12
          }
        },
        roomconfig: {
          changesubject: {
            type: 'boolean',
            label: 'Occupants May Change the Subject',
            value: true
          }
        }
      }
    };

    service.updateChannelRoomInfo(roomInfoMessage);

    assert.notOk(channel.connected, 'room metadata does not mark the channel joined');
    assert.ok(channel.roomInfoLoaded);
    assert.strictEqual(channel.displayName, 'Kosmos Development Room');
    assert.strictEqual(channel.description, 'The main development room.');
    assert.deepEqual([...channel.roomFeatures], ['http://jabber.org/protocol/muc', 'muc_persistent']);
    assert.strictEqual(channel.roomInfoData.occupants.value, 12);
    assert.true(channel.roomConfigData.changesubject.value);
  });

  test('#loadOlderMessages returns an empty result when there is no cursor', async function (assert) {
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });
    const service = this.owner.factoryFor('service:coms').create();

    const result = await service.loadOlderMessages(channel);

    assert.deepEqual(result, { added: 0, hasMore: false }, 'reports nothing to add');
    assert.false(channel.hasOlderMessages, 'leaves hasOlderMessages false');
  });

  test('#loadOlderMessages loads a page, filters duplicates, and advances the cursor', async function (assert) {
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });
    channel.searchedPreviousLogsUntilDate = '2024-01-05';

    // Pre-existing message that the archive page will deliver again.
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice',
      content: 'message dup', id: 'dup'
    }));

    const messages = [
      archiveMessage('dup', 'alice', 'message dup'),
      ...Array.from({ length: 30 }, (_, i) => archiveMessage(`m${i}`))
    ];

    const fetchStub = sinon.stub(globalThis, 'fetch').callsFake(url => {
      assert.true(url.endsWith('/2024-01-05'), `requests the cursor date (${url})`);
      return jsonResponse(archivePage(messages, '2024-01-04'));
    });

    const service = this.owner.factoryFor('service:coms').create();
    const result = await service.loadOlderMessages(channel);

    assert.true(fetchStub.calledOnce, 'fetches a single page once it has enough messages');
    assert.strictEqual(result.added, 30, 'counts only the newly added messages');
    assert.true(result.hasMore, 'reports that more history is available');
    assert.strictEqual(channel.searchedPreviousLogsUntilDate, '2024-01-04', 'advances the cursor');
    assert.true(channel.hasOlderMessages, 'updates hasOlderMessages');
  });

  test('#loadOlderMessages follows the cursor across pages until history is exhausted', async function (assert) {
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });
    channel.searchedPreviousLogsUntilDate = '2024-01-05';

    const firstPage = Array.from({ length: 2 }, (_, i) => archiveMessage(`first${i}`));
    const secondPage = Array.from({ length: 30 }, (_, i) => archiveMessage(`second${i}`));

    const fetchStub = sinon.stub(globalThis, 'fetch').callsFake(url => {
      if (url.endsWith('/2024-01-05')) return jsonResponse(archivePage(firstPage, '2024-01-04'));
      if (url.endsWith('/2024-01-04')) return jsonResponse(archivePage(secondPage, null));
      throw new Error(`unexpected URL ${url}`);
    });

    const service = this.owner.factoryFor('service:coms').create();
    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(fetchStub.callCount, 2, 'fetches the next page using the previous cursor');
    assert.strictEqual(result.added, 32, 'adds messages from both pages');
    assert.false(result.hasMore, 'reports exhaustion once there is no previous cursor');
    assert.false(channel.hasOlderMessages, 'clears hasOlderMessages at the end of history');
  });

  //
  // Private cache + XMPP MAM history
  //

  test('#shouldReadPrivateCache scopes IRC rooms to the public logs', function (assert) {
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount, xmppAccount ]
    });

    assert.true(service.shouldReadPrivateCache(new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' })), 'XMPP rooms');
    assert.true(service.shouldReadPrivateCache(new UserChannel({ account: xmppAccount, name: 'walter@kosmos.org' })), 'XMPP DMs');
    assert.true(service.shouldReadPrivateCache(new UserChannel({ account: ircAccount, name: 'walter' })), 'IRC DMs');
    assert.false(service.shouldReadPrivateCache(new Channel({ account: ircAccount, name: '#kosmos' })), 'IRC rooms use public logs');
  });

  test('#loadRecentHistory loads cached messages as historical and requests one MAM page', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const cached = [
      new Message({ type: 'message-chat', date: new Date('2024-01-01'), nickname: 'alice', content: 'old', id: 'c1' })
    ];
    const storage = {
      getCachedMessages: sinon.fake.resolves(cached),
      getDisplayed: sinon.fake.resolves(null)
    };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const promise = service.loadRecentHistory(channel);
    await flush();

    assert.true(channel.messages.some(m => m.content === 'old'), 'adds the cached message');
    assert.false(channel.unreadMessages, 'history does not mark the channel unread');
    assert.ok(xmpp.queryHistory.calledOnce, 'requests one history page');
    const historyOptions = xmpp.queryHistory.getCall(0).args[1];
    assert.true(historyOptions.before);
    assert.strictEqual(historyOptions.max, 50);
    assert.ok(historyOptions.queryId, 'passes a correlation token');

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: true }
    });
    await promise;
  });

  test('#loadRecentHistory skips the private cache and MAM for IRC rooms', async function (assert) {
    const channel = new Channel({ account: ircAccount, name: '#kosmos' });
    const storage = { getCachedMessages: sinon.fake.resolves([]) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount ], channels: [ channel ], storage, xmpp
    });

    await service.loadRecentHistory(channel);

    assert.notOk(storage.getCachedMessages.called, 'no cache read for IRC rooms');
    assert.notOk(xmpp.queryHistory.called, 'no MAM request for IRC');
  });

  test('#loadOlderMessages (XMPP) pages the local cache first', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'a', content: 'newest', id: 'newest'
    }), { historical: true });

    const older = Array.from({ length: 30 }, (_, i) => new Message({
      type: 'message-chat',
      date: new Date(Date.parse('2024-01-01T00:00:00Z') + i * 1000),
      nickname: 'a', content: `m${i}`, id: `m${i}`
    }));
    const storage = { getCachedMessages: sinon.fake.resolves(older) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(result.added, 30, 'adds the cached page');
    assert.true(result.hasMore, 'reports more history');
    assert.notOk(xmpp.queryHistory.called, 'does not hit the server when the cache had a full page');
    assert.strictEqual(storage.getCachedMessages.getCall(0).args[1].limit, 30);
    assert.false(channel.unreadMessages, 'older cached messages do not mark the channel unread');
  });

  test('#loadOlderMessages (XMPP) pages the cache at, not before, the boundary timestamp', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const boundary = new Date('2024-02-01T00:00:00Z');
    channel.addMessage(new Message({
      type: 'message-chat', date: boundary, nickname: 'a', content: 'newest', id: 'newest'
    }), { historical: true });

    // A second message sharing the boundary timestamp was left on an older page
    // by the previous (exclusive) cursor; it must not be skipped.
    const tie = new Message({
      type: 'message-chat', date: boundary, nickname: 'a', content: 'tie', id: 'tie'
    });
    const storage = { getCachedMessages: sinon.fake.resolves([tie]) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(result.added, 1, 'adds the boundary tie');
    assert.strictEqual(
      storage.getCachedMessages.getCall(0).args[1].until.getTime(),
      boundary.getTime(),
      'queries at (not a millisecond before) the boundary timestamp'
    );
  });

  test('#loadOlderMessages (XMPP) grows the cache window past a run of boundary ties', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const boundary = new Date('2024-02-01T00:00:00Z');
    const ties = Array.from({ length: 30 }, (_, i) => new Message({
      type: 'message-chat', date: boundary, nickname: 'a', content: `tie${i}`, id: `tie${i}`
    }));
    ties.forEach(m => channel.addMessage(m, { historical: true }));
    const older = new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'), nickname: 'a', content: 'older', id: 'older'
    });

    const storage = {
      getCachedMessages: sinon.fake((c, opts) =>
        Promise.resolve(opts.limit <= 30 ? ties : [...ties, older]))
    };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(result.added, 1, 'advances to a strictly older message');
    assert.ok(storage.getCachedMessages.callCount >= 2, 'grows the window when a whole page is duplicates');
  });

  test('#loadOlderMessages (XMPP) falls back to MAM and advances the cursor', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'a', content: 'newest', id: 'newest'
    }), { historical: true });
    channel.hasOlderMessages = true;

    const storage = { getCachedMessages: sinon.fake.resolves([]) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const promise = service.loadOlderMessages(channel);
    await flush();

    const historyOptions = xmpp.queryHistory.getCall(0).args[1];
    assert.true(historyOptions.before, 'requests the newest page first');
    assert.strictEqual(historyOptions.max, 30);
    assert.ok(historyOptions.queryId, 'passes a correlation token');

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: false, first: 'arch-1', last: 'arch-9', count: 9 }
    });
    const result = await promise;

    assert.true(result.hasMore, 'reports more history from the completion');
    assert.strictEqual(channel.mamCursor, 'arch-1', 'advances the RSM cursor');
  });

  test('#loadOlderMessages (XMPP) stops at the end of history', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'a', content: 'newest', id: 'newest'
    }), { historical: true });
    channel.hasOlderMessages = false;
    channel.cacheExhausted = true;
    channel.mamExhausted = true;

    const storage = { getCachedMessages: sinon.fake.resolves([]) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.deepEqual(result, { added: 0, hasMore: false });
    assert.notOk(xmpp.queryHistory.called, 'does not request another page');
  });

  test('#handleHistoryCompletion ignores an unknown channel or a stale completion', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });

    service.handleHistoryCompletion({
      actor: { id: 'nope@nowhere' },
      object: { type: 'mam', complete: false, first: 'x' }
    });
    assert.strictEqual(channel.mamCursor, null, 'unknown channel is a no-op');

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: false, first: 'y' }
    });
    assert.strictEqual(channel.mamCursor, null, 'no pending request is a no-op');
  });

  test('#requestHistoryPage clears its state when the query throws', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const xmpp = { queryHistory: sinon.fake.throws(new Error('no socket')) };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], xmpp
    });

    const result = await service.requestHistoryPage(channel, { before: true, max: 30 });

    assert.deepEqual(result, { added: 0, hasMore: false });
    assert.false(channel.historyRequestPending, 'no request is left pending');
  });

  test('#loadOlderMessages (IRC DM) pages the private cache', async function (assert) {
    const channel = new UserChannel({ account: ircAccount, name: 'walter' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'walter', content: 'newest', id: 'newest'
    }), { historical: true });

    const older = Array.from({ length: 3 }, (_, i) => new Message({
      type: 'message-chat',
      date: new Date(Date.parse('2024-01-01T00:00:00Z') + i * 1000),
      nickname: 'walter', content: `m${i}`, id: `m${i}`
    }));
    const storage = { getCachedMessages: sinon.fake.resolves(older) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ ircAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(result.added, 3, 'adds the cached older DM messages');
    assert.false(channel.hasOlderMessages, 'cache exhausted and IRC DMs have no server archive');
    assert.notOk(xmpp.queryHistory.called, 'never requests MAM for an IRC DM');
  });

  test('#handleHistoryCompletion tracks cache and MAM exhaustion separately', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });

    channel.cacheExhausted = false;
    channel._historyRequest = {
      lengthBefore: channel.sortedMessages.length, queryId: 'q1', timer: null, resolve: sinon.fake()
    };
    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: true, first: 'arch-1', queryId: 'q1' }
    });
    assert.true(channel.mamExhausted, 'MAM is exhausted');
    assert.true(channel.hasOlderMessages, 'but the cache may still have older messages');

    channel.cacheExhausted = true;
    channel._historyRequest = {
      lengthBefore: channel.sortedMessages.length, queryId: 'q2', timer: null, resolve: sinon.fake()
    };
    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: true, first: 'arch-2', queryId: 'q2' }
    });
    assert.false(channel.hasOlderMessages, 'both sources exhausted');
  });

  test('#handleHistoryCompletion keeps the backwards frontier on a latest-page refresh', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    // A channel already read deeply: a backwards cursor and an exhausted archive.
    channel.mamCursor = 'arch-deep';
    channel.mamExhausted = true;
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    channel._historyRequest = {
      lengthBefore: 0, queryId: 'q1', isLatest: true, timer: null, resolve: sinon.fake()
    };

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: false, first: 'arch-newest', queryId: 'q1' }
    });

    assert.strictEqual(channel.mamCursor, 'arch-deep', 'keeps the deeper backwards cursor');
    assert.true(channel.mamExhausted, 'does not re-enable an exhausted archive');
  });

  test('#handleHistoryCompletion seeds the backwards frontier from the first latest page', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    channel._historyRequest = {
      lengthBefore: 0, queryId: 'q1', isLatest: true, timer: null, resolve: sinon.fake()
    };

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: false, first: 'arch-oldest-of-newest', queryId: 'q1' }
    });

    assert.strictEqual(channel.mamCursor, 'arch-oldest-of-newest', 'seeds the cursor when none exists yet');
    assert.false(channel.mamExhausted, 'the archive has more history');
  });

  test('#handleHistoryCompletion ignores a completion for a stale query', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ]
    });
    const resolve = sinon.fake();
    channel._historyRequest = {
      lengthBefore: 0, queryId: 'current', timer: null, resolve
    };

    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: false, first: 'arch-1', queryId: 'stale' }
    });

    assert.notOk(resolve.called, 'does not resolve the pending request');
    assert.strictEqual(channel._historyRequest.queryId, 'current', 'keeps the pending request');
  });

  test('#loadRecentHistory skips MAM for a MUC private message', async function (assert) {
    const channel = new UserChannel({
      account: xmppAccount, name: 'party@conference.kosmos.chat/alice', isMucPm: true
    });
    const storage = {
      getCachedMessages: sinon.fake.resolves([]),
      getDisplayed: sinon.fake.resolves(null)
    };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    await service.loadRecentHistory(channel);

    assert.notOk(xmpp.queryHistory.called, 'does not request MAM for a MUC PM');
  });

  test('#loadOlderMessages (MUC PM) pages only the private cache', async function (assert) {
    const channel = new UserChannel({
      account: xmppAccount, name: 'party@conference.kosmos.chat/alice', isMucPm: true
    });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'alice', content: 'newest', id: 'newest'
    }), { historical: true });

    const older = Array.from({ length: 2 }, (_, i) => new Message({
      type: 'message-chat',
      date: new Date(Date.parse('2024-01-01T00:00:00Z') + i * 1000),
      nickname: 'alice', content: `m${i}`, id: `m${i}`
    }));
    const storage = { getCachedMessages: sinon.fake.resolves(older) };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const result = await service.loadOlderMessages(channel);

    assert.strictEqual(result.added, 2, 'adds the cached messages');
    assert.notOk(xmpp.queryHistory.called, 'does not request MAM for a MUC PM');
  });

  //
  // Pre-join metadata + read state (XEP-0490)
  //

  test('#prepareChannel suppresses MUC history when the room has MAM', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], xmpp
    });

    const promise = service.prepareChannel(channel);
    await flush();
    service.updateChannelRoomInfo({
      actor: { id: channel.sockethubChannelId },
      object: {
        type: 'room-info',
        features: [ 'http://jabber.org/protocol/muc', 'urn:xmpp:mam:2' ]
      }
    });
    await promise;

    assert.true(channel.mamEnabled, 'detects MAM support');
    assert.ok(xmpp.queryRoomInfo.calledOnce, 'fetches metadata before joining');
    assert.ok(xmpp.join.calledOnce, 'joins after fetching metadata');
    assert.deepEqual(xmpp.join.getCall(0).args[2], { history: false }, 'suppresses history');
  });

  test('#prepareChannel keeps the room history without MAM', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], xmpp
    });

    const promise = service.prepareChannel(channel);
    await flush();
    service.updateChannelRoomInfo({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'room-info', features: [ 'http://jabber.org/protocol/muc' ] }
    });
    await promise;

    assert.false(channel.mamEnabled);
    assert.deepEqual(xmpp.join.getCall(0).args[2], { history: undefined }, 'keeps the server history');
  });

  test('#prepareChannel keeps the room history when room info fails', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], xmpp
    });

    const promise = service.prepareChannel(channel);
    await flush();
    service.updateChannelRoomInfo({ actor: { id: channel.sockethubChannelId }, error: 'boom' });
    await promise;

    assert.deepEqual(xmpp.join.getCall(0).args[2], { history: undefined }, 'never lose the only history source');
  });

  test('#createChannel defers the XMPP join until metadata is fetched', function (assert) {
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [], xmpp
    });

    service.createChannel(xmppAccount, 'kosmos@kosmos.chat');

    assert.notOk(xmpp.join.called, 'join is deferred');
    assert.ok(xmpp.queryRoomInfo.calledOnce, 'metadata is fetched first');

    const request = service.channels[0]._roomInfoRequest;
    clearTimeout(request.timer);
    service.channels[0]._roomInfoRequest = null;
  });

  test('#markDisplayed persists and publishes the newest stanza-id once', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    account.canPublishDisplayed = true;
    const channel = new Channel({ account, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'a', id: 'm1', sid: 'sid-1'
    }), { historical: true });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'alice', content: 'b', id: 'm2', sid: 'sid-2'
    }), { historical: true });

    const storage = { setDisplayed: sinon.fake.resolves() };
    const xmpp = { publishDisplayed: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ account ], channels: [ channel ], storage, xmpp
    });

    service.markDisplayed(channel);
    assert.strictEqual(channel.displayedPointer.id, 'sid-2', 'tracks the newest stanza-id');
    assert.strictEqual(channel.displayedPointer.timestamp, Date.parse('2024-02-01T00:00:00Z'));
    assert.ok(storage.setDisplayed.calledOnce, 'persists the pointer');
    assert.strictEqual(xmpp.publishDisplayed.getCall(0).args[1].stanzaId, 'sid-2', 'publishes to other clients');

    service.markDisplayed(channel);
    assert.ok(storage.setDisplayed.calledOnce, 'does not persist again without advancing');
    assert.ok(xmpp.publishDisplayed.calledOnce, 'does not publish again without advancing');
  });

  test('#markDisplayed does not publish without the server capability', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    const channel = new Channel({ account, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'a', id: 'm1', sid: 'sid-1'
    }), { historical: true });
    const storage = { setDisplayed: sinon.fake.resolves() };
    const xmpp = { publishDisplayed: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ account ], channels: [ channel ], storage, xmpp
    });

    service.markDisplayed(channel);
    assert.ok(storage.setDisplayed.calledOnce, 'still persists locally');
    assert.notOk(xmpp.publishDisplayed.called, 'does not publish');
  });

  test('#applyDisplayedPointer is forward-only and persists advances', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    const channel = new Channel({ account, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'a', id: 'm1', sid: 'sid-1'
    }), { historical: true });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'alice', content: 'b', id: 'm2', sid: 'sid-2'
    }), { historical: true });
    const storage = { setDisplayed: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ account ], channels: [ channel ], storage
    });

    service.applyDisplayedPointer('kosmos@kosmos.chat', 'sid-1');
    assert.strictEqual(channel.displayedPointer.id, 'sid-1');
    assert.ok(storage.setDisplayed.calledOnce);

    service.applyDisplayedPointer('kosmos@kosmos.chat', 'sid-unknown');
    assert.strictEqual(channel.displayedPointer.id, 'sid-1', 'ignores an unresolvable pointer');
    assert.ok(storage.setDisplayed.calledOnce);

    service.applyDisplayedPointer('kosmos@kosmos.chat', 'sid-2');
    assert.strictEqual(channel.displayedPointer.id, 'sid-2', 'advances forward');
    assert.ok(storage.setDisplayed.calledTwice);
  });

  test('#applyDisplayedPointer holds an unresolvable pointer when none exists yet', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    const channel = new Channel({ account, name: 'kosmos@kosmos.chat' });
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ account ], channels: [ channel ]
    });

    service.applyDisplayedPointer('kosmos@kosmos.chat', 'sid-future');
    assert.strictEqual(channel.displayedPointer.id, 'sid-future');
    assert.strictEqual(channel.displayedPointer.timestamp, undefined, 'held without a timestamp');
  });

  test('#resolveDisplayedTimestamp resolves a stanza-id-only pointer', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    const channel = new Channel({ account, name: 'kosmos@kosmos.chat' });
    channel.displayedPointer = { id: 'sid-1' };
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'a', id: 'm1', sid: 'sid-1'
    }), { historical: true });

    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ account ], channels: [ channel ]
    });
    service.resolveDisplayedTimestamp(channel);

    assert.strictEqual(channel.displayedPointer.timestamp, Date.parse('2024-01-01T00:00:00Z'));
  });

  test('#handleServerInfo records the account publish capability', function (assert) {
    const account = new XmppAccount({ nickname: 'jimmy', username: 'jimmy@kosmos.org' });
    const service = this.owner.factoryFor('service:coms').create({ accounts: [ account ] });

    service.handleServerInfo({
      actor: { id: 'jimmy@kosmos.org', type: 'person' },
      object: { type: 'server-info', 'xmpp:displayed': { publishOptions: true } }
    });
    assert.true(account.canPublishDisplayed);

    service.handleServerInfo({
      actor: { id: 'jimmy@kosmos.org', type: 'person' },
      object: { type: 'server-info', 'xmpp:displayed': { publishOptions: false } }
    });
    assert.false(account.canPublishDisplayed);
  });

  test('#loadRecentHistory seeds unread from the persisted pointer', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.visible = false;
    const cached = [
      new Message({ type: 'message-chat', date: new Date('2024-01-10T00:00:00Z'), nickname: 'alice', content: 'old', id: 'c1' }),
      new Message({ type: 'message-chat', date: new Date('2024-01-20T00:00:00Z'), nickname: 'alice', content: 'new', id: 'c2' })
    ];
    const storage = {
      getCachedMessages: sinon.fake.resolves(cached),
      getDisplayed: sinon.fake.resolves({ id: 'sid-old', timestamp: Date.parse('2024-01-15T00:00:00Z') })
    };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp
    });

    const promise = service.loadRecentHistory(channel);
    await flush();
    service.handleHistoryCompletion({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'mam', complete: true }
    });
    await promise;

    assert.true(storage.getDisplayed.calledOnce, 'reads the persisted pointer');
    assert.true(channel.historyLoaded, 'marks history as loaded');
    assert.true(channel.unreadMessages, 'has a cached message newer than the pointer');
  });

  test('#loadRecentHistory does not reload an already-loaded channel', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.historyLoaded = true;
    const storage = {
      getCachedMessages: sinon.fake.resolves([]),
      getDisplayed: sinon.fake.resolves(null)
    };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp: { queryHistory: sinon.fake() }
    });

    await service.loadRecentHistory(channel);

    assert.notOk(storage.getCachedMessages.called, 'no cache read after the first load');
  });

  //
  // Background history sync
  //

  test('#prepareChannel background-loads history after joining', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const storage = {
      getDisplayed: sinon.fake.resolves(null),
      getCachedMessages: sinon.fake.resolves([]),
      setDisplayed: sinon.fake.resolves()
    };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], xmpp, storage
    });
    const loadSpy = sinon.spy(service, 'loadRecentHistory');

    const promise = service.prepareChannel(channel);
    await flush();
    service.updateChannelRoomInfo({
      actor: { id: channel.sockethubChannelId },
      object: { type: 'room-info', features: [] }
    });
    await promise;

    assert.ok(xmpp.join.calledOnce, 'joins');
    assert.ok(loadSpy.calledOnce, 'loads history in the background after joining');
  });

  test('#syncChannels coalesces overlapping runs and loads each channel once', async function (assert) {
    const a = new Channel({ account: xmppAccount, name: 'a@kosmos.chat' });
    const b = new Channel({ account: xmppAccount, name: 'b@kosmos.chat' });
    const storage = {
      getDisplayed: sinon.fake.resolves(null),
      getCachedMessages: sinon.fake.resolves([]),
      setDisplayed: sinon.fake.resolves()
    };
    const xmpp = { queryHistory: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ a, b ], storage, xmpp
    });
    const loadSpy = sinon.spy(service, 'loadRecentHistory');

    await Promise.all([ service.syncChannels(), service.syncChannels() ]);

    assert.strictEqual(loadSpy.callCount, 2, 'each channel loaded once');
    assert.notOk(a.visible);
  });

  test('#syncChannels includes the visible channel', async function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat', visible: true });
    const storage = {
      getDisplayed: sinon.fake.resolves(null),
      getCachedMessages: sinon.fake.resolves([]),
      setDisplayed: sinon.fake.resolves()
    };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage, xmpp: { queryHistory: sinon.fake() }
    });
    const loadSpy = sinon.spy(service, 'loadRecentHistory');

    await service.syncChannels();

    assert.ok(loadSpy.calledOnce, 'the visible channel syncs too (it loads on open at startup)');
  });

  test('#baselineDisplayedPointer uses the newest stanza-id and persists once', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'a', id: 'm1', sid: 'sid-1'
    }), { historical: true });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-02-01T00:00:00Z'),
      nickname: 'alice', content: 'b', id: 'm2', sid: 'sid-2'
    }), { historical: true });
    const storage = { setDisplayed: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage
    });

    service.baselineDisplayedPointer(channel);
    assert.strictEqual(channel.displayedPointer.id, 'sid-2');
    assert.strictEqual(channel.displayedPointer.timestamp, Date.parse('2024-02-01T00:00:00Z'));
    assert.ok(storage.setDisplayed.calledOnce, 'persists the baseline');

    service.baselineDisplayedPointer(channel);
    assert.ok(storage.setDisplayed.calledOnce, 'no-op once a pointer exists');
  });

  test('#baselineDisplayedPointer skips a channel with no stanza id', function (assert) {
    const channel = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'a', id: 'm1'
    }), { historical: true });
    const storage = { setDisplayed: sinon.fake.resolves() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ channel ], storage
    });

    service.baselineDisplayedPointer(channel);

    assert.strictEqual(channel.displayedPointer, null, 'no baseline without a stanza id');
    assert.notOk(storage.setDisplayed.called);
  });

  test('#handleXmppReconnect re-joins rooms and starts a sync', function (assert) {
    const room = new Channel({ account: xmppAccount, name: 'kosmos@kosmos.chat' });
    room.mamEnabled = true;
    const xmpp = { join: sinon.fake(), queryRoomInfo: sinon.fake() };
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: [ room ], xmpp
    });
    const syncSpy = sinon.spy(service, 'syncChannels');

    service.handleXmppReconnect();

    assert.ok(xmpp.join.calledOnce, 're-joins the room');
    assert.deepEqual(xmpp.join.getCall(0).args[2], { history: false }, 'same history policy');
    assert.ok(syncSpy.calledOnce, 'starts a background sync');
  });

  test('#handleSockethubMessage re-joins and syncs on a connect/online activity', function (assert) {
    const service = this.owner.factoryFor('service:coms').create({
      accounts: [ xmppAccount ], channels: []
    });
    const reconnectSpy = sinon.spy(service, 'handleXmppReconnect');
    const connectMessage = {
      type: 'connect',
      platform: 'xmpp',
      actor: { id: 'jimmy@kosmos.org', type: 'person' },
      object: { type: 'connect', status: 'online' }
    };

    service.handleSockethubMessage(connectMessage);

    assert.ok(reconnectSpy.calledOnce, 'a connect/online activity triggers a reconnect sync');
  });
});
