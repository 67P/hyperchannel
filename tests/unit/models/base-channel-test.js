import { module, test } from 'qunit';
import { setupTest } from 'ember-qunit';
import Message from 'hyperchannel/models/message';
import BaseChannel from 'hyperchannel/models/base_channel';
import { ircAccount, xmppAccount } from '../../fixtures/accounts';
import moment from 'moment';
import sinon from 'sinon';

module('Unit | Model | base-channel', function (hooks) {
  setupTest(hooks);

  test('#slug', function (assert) {
    const model = new BaseChannel({
      account: ircAccount,
      name: '#kosmos-dev'
    });

    assert.strictEqual(model.slug, 'kosmos-dev@irc.libera.chat');
  });

  test('#slug strips only one leading hash for multi-hash channels', function (assert) {
    const model = new BaseChannel({
      account: ircAccount,
      name: '##kosmos-dev'
    });

    assert.strictEqual(model.slug, '##kosmos-dev@irc.libera.chat');
  });

  test('#id and #sockethubChannelId preserve all hashes for IRC channels', function (assert) {
    let model = new BaseChannel({
      account: ircAccount,
      name: '#kosmos-dev'
    });
    assert.strictEqual(model.id, '#kosmos-dev@irc.libera.chat', 'id preserves single hash');
    assert.strictEqual(model.sockethubChannelId, '#kosmos-dev@irc.libera.chat', 'sockethubChannelId matches id');

    model = new BaseChannel({
      account: ircAccount,
      name: '##kosmos-dev'
    });
    assert.strictEqual(model.id, '##kosmos-dev@irc.libera.chat', 'id preserves all hashes');
    assert.strictEqual(model.sockethubChannelId, '##kosmos-dev@irc.libera.chat', 'sockethubChannelId matches id');
  });

  test('#sidebarName (IRC) strips a single leading hash', function (assert) {
    let model = new BaseChannel({
      account: ircAccount,
      name: '#kosmos-dev'
    });
    assert.strictEqual(model.sidebarName, 'kosmos-dev', 'strips the single leading hash');

    model = new BaseChannel({
      account: ircAccount,
      name: '##kosmos-dev'
    });
    assert.strictEqual(model.sidebarName, '#kosmos-dev', 'preserves remaining hashes');
  });

  test('#sidebarName (XMPP) returns the local part', function (assert) {
    const model = new BaseChannel({
      account: xmppAccount,
      name: 'kosmos-dev@kosmos.chat'
    });
    assert.strictEqual(model.sidebarName, 'kosmos-dev');
  });

  //
  // unreadMessagesClass
  //

  test('#unreadMessagesClass is null when channel is visible', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.unreadMessages = true;
    channel.visible = true;

    assert.strictEqual(channel.unreadMessagesClass, null);
  });

  test('#unreadMessagesClass is null when channel has no unread messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.unreadMessages = false;
    channel.visible = false;

    assert.strictEqual(channel.unreadMessagesClass, null);
  });

  test('#unreadMessagesClass is correct for unread messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.unreadMessages = true;
    channel.unreadMentions = false;
    channel.visible = false;

    assert.strictEqual(channel.unreadMessagesClass, 'unread-messages');
  });

  test('#unreadMessagesClass is correct for unread mentions', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.unreadMessages = true;
    channel.unreadMentions = true;
    channel.visible = false;

    assert.strictEqual(channel.unreadMessagesClass, 'unread-mentions');
  });

  //
  // sortedMessages
  //

  test('#sortedMessages returns an empty array if there are no messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    assert.ok(Array.isArray(channel.sortedMessages));
    assert.strictEqual(channel.sortedMessages.length, 0);
  });

  //
  // sortedUserList
  //

  test('#sortedUserList returns an empty array if there are no users', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    assert.ok(Array.isArray(channel.sortedUserList));
    assert.strictEqual(channel.sortedUserList.length, 0);
  });

  test('#sortedUserList returns a list of sorted usernames', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.userList = ['silverbucket', 'XioNox', 'raucau', '@operator',
                        'gregkare', 'galfert', '@MrOps', '~TheOwner',
                        '&DaAdmin', '%HalfOp', '+TheVoice'];

    assert.deepEqual(channel.sortedUserList, ['@MrOps', '@operator', '&DaAdmin',
                                              '%HalfOp', '+TheVoice', '~TheOwner',
                                              'galfert', 'gregkare', 'raucau',
                                              'silverbucket', 'XioNox']);
  });

  //
  // addDateHeadline
  //

  test('#addDateHeadline adds a date-headline when none exists yet', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.addDateHeadline(
      new Message({
        type: 'message-chat',
        date: new Date(),
        message: 'hi'
      })
    );

    assert.strictEqual(channel.sortedMessages.length, 1, 'has no messages');
    let firstMessage = channel.sortedMessages[0];
    assert.strictEqual(firstMessage.type, 'date-headline', 'has the wrong type');
  });

  test('#addDateHeadline does not add a date-headline when one exists already', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.messages.push(
      new Message({
        type: 'date-headline',
        date: moment().startOf('day').toDate(),
        message: 'old message'
      })
    );

    channel.addDateHeadline(
      new Message({
        type: 'message-chat',
        date: new Date(),
        message: 'new message'
      })
    );

    assert.strictEqual(channel.sortedMessages.length, 1);
  });

  //
  // addMessage
  //

  test('#addMessage', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const addDateHeadlineStub = sinon.stub(channel, 'addDateHeadline');
    const replaceMessage = sinon.stub(channel, 'replaceMessage');

    channel.messages.push(new Message({
      type: 'message-chat', date: new Date(), id: '123bca',
      content: 'Once we accept our limits, we go beyond them.'
    }));

    const newMessage = new Message({
      type: 'message-chat', date: new Date(), id: '234abc',
      content: 'Human beings, vegetables, or cosmic dust, we all dance to a mysterious tune, intoned in the distance by an invisible piper.'
    });

    channel.addMessage(newMessage);

    assert.strictEqual(channel.messages.filter(item => item['type'] === 'message-chat').length, 2,
                 'adds the new message');

    assert.ok(addDateHeadlineStub.calledOnce);
    assert.ok(addDateHeadlineStub.calledWith(newMessage));
    assert.notOk(replaceMessage.calledOnce);
  });

  test('#addMessage grouped messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    let date;

    channel.addMessage(new Message({
      type: 'message-chat', date: moment().toDate(),
      nickname: 'iceman', content: 'hi there', id: '123'
    }));
    assert.false(channel.messages.at(-1).grouped,
                 'does not mark message as grouped when there is no previous message');

    date = moment(channel.messages.at(-1).date).add(3, 'seconds').toDate();
    channel.addMessage(new Message({
      type: 'message-chat', date: date,
      nickname: 'cyberbob', content: 'ohai', id: '234'
    }));
    assert.false(channel.messages.at(-1).grouped,
                 'does not mark message as grouped when previous one is from different nick');

    date = moment(channel.messages.at(-1).date).add(300, 'seconds').toDate();
    channel.addMessage(new Message({
      type: 'message-chat', date: date,
      nickname: 'cyberbob', content: 'how is life?', id: '456'
    }));
    assert.false(channel.messages.at(-1).grouped,
                 'does not mark message as grouped when previous one is too long ago');

    date = moment(channel.messages.at(-1).date).add(30, 'seconds').toDate();
    channel.addMessage(new Message({
      type: 'message-chat', date: date,
      nickname: 'cyberbob', content: 'want to meet afk?', id: '567'
    }));
    assert.true(channel.messages.at(-1).grouped,
                 'marks message as grouped');
  });

  test('#addMessage for message correction', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const addDateHeadlineStub = sinon.stub(channel, 'addDateHeadline');
    const replaceMessage = sinon.stub(channel, 'replaceMessage');

    channel.messages.push(new Message({
      type: 'message-chat', date: new Date(), id: '123bca',
      content: 'Once we accept our limits, we go beyond them.'
    }));

    const newMessage = new Message({
      type: 'message-chat', date: new Date(), id: '234abc',
      content: 'Human beings, vegetables, or cosmic dust, we all dance to a mysterious tune, intoned in the distance by an invisible piper.',
      replaceId: '123bca'
    });

    channel.addMessage(newMessage);

    assert.strictEqual(channel.messages.filter(item => item['type'] === 'message-chat').length, 1,
                 'does not add a new message');

    assert.ok(replaceMessage.calledOnce);
    assert.ok(replaceMessage.calledWith(newMessage));
    assert.notOk(addDateHeadlineStub.calledOnce);
  });

  test('#addMessage assigns a stable key', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const message = new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice',
      content: 'hello', id: 'key-1'
    });

    channel.addMessage(message);

    assert.strictEqual(message.key, JSON.stringify(['alice', 'key-1']), 'keys the transport id by author');
    const stored = channel.messages.find(item => item.type === 'message-chat');
    assert.strictEqual(stored.key, JSON.stringify(['alice', 'key-1']));
  });

  test('#addMessage uses a server stanza id as the key', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const message = new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice',
      content: 'hello', id: 'client-id', sid: 'stanza-42'
    });

    channel.addMessage(message);

    assert.strictEqual(message.key, 'sid:stanza-42');
  });

  test('#addMessage keeps the same transport id from different authors', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice',
      content: 'from alice', id: 'shared'
    }));
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'bob',
      content: 'from bob', id: 'shared'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      2,
      'keeps both messages despite the shared id'
    );
  });

  test('#addMessage derives a key for id-less messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const message = new Message({
      type: 'message-chat', date: new Date('2024-01-02T03:04:05.678Z'),
      nickname: 'alice', content: 'hello'
    });

    channel.addMessage(message);

    assert.ok(message.key.startsWith('1704164645678-'), `derives a composite key (${message.key})`);
  });

  test('#addMessage ignores duplicates with the same id', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const date = new Date();

    channel.addMessage(new Message({
      type: 'message-chat', date, nickname: 'alice', content: 'hello', id: 'dup-1'
    }));
    channel.addMessage(new Message({
      type: 'message-chat', date, nickname: 'alice', content: 'hello', id: 'dup-1'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      1,
      'only adds the message once'
    );
  });

  test('#addMessage dedupes id-less messages with identical timestamp and content', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const date = new Date('2024-01-02T03:04:05.678Z');

    channel.addMessage(new Message({
      type: 'message-chat', date, nickname: 'alice', content: 'hello'
    }));
    channel.addMessage(new Message({
      type: 'message-chat', date, nickname: 'alice', content: 'hello'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      1,
      'only adds the message once'
    );
  });

  test('#addMessage keeps id-less messages with the same content at different times', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-02T03:04:05.678Z'),
      nickname: 'alice', content: 'hello'
    }));
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-02T03:04:06.678Z'),
      nickname: 'alice', content: 'hello'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      2,
      'keeps both messages'
    );
  });

  test('#addMessage keeps distinct archived messages that share a client id but have different stanza ids', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'one', id: 'reused', sid: 'sid-1'
    }));
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-02T00:00:00Z'),
      nickname: 'alice', content: 'two', id: 'reused', sid: 'sid-2'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      2,
      'does not merge distinct messages just because the client id coincides'
    );
  });

  test('#addMessage dedupes a live message against its MAM copy via the client id', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    // Live copy: has the client id but no server stanza id yet.
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'jimmy', content: 'hi', id: 'hc-1'
    }));
    // MAM copy: same client id, plus the archive's stanza id.
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'jimmy', content: 'hi', id: 'hc-1', sid: 'arch-9'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      1,
      'dedupes once the MAM copy arrives'
    );
  });

  //
  // replaceMessage
  //

  test('#replaceMessage', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.messages.push(new Message({
      date: moment().subtract(1, 'minutes'),
      type: 'message-chat', nickname: 'alice',
      id: '234abc', content: 'Merry Christmus, Mr. Klaus!'
    }));

    const newMessage = new Message({
      date: new Date(),
      type: 'message-chat', nickname: 'alice',
      id: '678abc', content: 'Merry Christmas, Mr. Klaus!',
      replaceId: '234abc'
    });

    channel.replaceMessage(newMessage);

    const oldMessage = channel.messages.find(item => item['id'] === '234abc');

    assert.strictEqual(oldMessage.content, newMessage.content, 'replaces the message content');
    assert.true(oldMessage.edited, 'marks the old message as edited');
  });

  test('#replaceMessage from wrong sender', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.messages.push(new Message({
      nickname: 'mrklaus',
      type: 'message-chat', date: new Date(),
      id: '234abc', content: 'Merry Christmas, everyone!'
    }));

    const newMessage = new Message({
      nickname: 'thegrinch',
      type: 'message-chat', date: new Date(),
      id: '678abc', content: 'You can find hidden presents outside in the snow!',
      replaceId: '234abc'
    });

    channel.replaceMessage(newMessage);

    const oldMessage = channel.messages.find(item => item['id'] === '234abc');

    assert.notEqual(oldMessage.content, newMessage.content, 'does not replace the message content');
    assert.false(oldMessage.edited, 'does not mark the old message as edited');
  });

  test('#replaceMessage applies a correction to an earlier message from the same author', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.messages.push(new Message({
      date: moment().subtract(5, 'minutes').toDate(),
      nickname: 'mrklaus', type: 'message-chat',
      id: '234abc', content: 'Merry Christmus, everyone!'
    }));

    channel.messages.push(new Message({
      date: moment().subtract(1, 'minutes').toDate(),
      nickname: 'mrklaus', type: 'message-chat',
      id: '567cde', content: 'My workshop is closed over the holidays.'
    }));

    const newMessage = new Message({
      date: new Date(),
      nickname: 'mrklaus', type: 'message-chat',
      id: '678abc', content: 'Merry Christmas, everyone!',
      replaceId: '234abc'
    });

    const original = channel.replaceMessage(newMessage);

    const oldMessage = channel.messages.find(item => item['id'] === '234abc');

    assert.strictEqual(original, oldMessage, 'returns the replaced message');
    assert.strictEqual(oldMessage.content, newMessage.content, 'replaces the earlier message content');
    assert.true(oldMessage.edited, 'marks the earlier message as edited');
  });

  test('#addMessage applies a correction that arrived before its original', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    // Cache pagination is newest-first: the edit is added before its original.
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-02T00:00:00Z'),
      nickname: 'alice', content: 'fixed', id: 'corr-1', replaceId: 'orig-1'
    }));

    assert.strictEqual(
      channel.messages.filter(item => item.type === 'message-chat').length,
      0,
      'does not add the correction as a new message'
    );

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'),
      nickname: 'alice', content: 'typo', id: 'orig-1'
    }), { historical: true });

    const original = channel.messages.find(item => item.id === 'orig-1');
    assert.strictEqual(original.content, 'fixed', 'applies the retained correction to the original');
    assert.true(original.edited, 'marks the original as edited');
  });

  //
  // isLogged
  // TODO Re-implement without custom space/network IDs
  //

  // skip('#isLogged returns true when channel is logged', function(assert) {
  //   const channel = new BaseChannel({
  //     account: xmppAccount,
  //     name: '#kosmos'
  //   });
  //
  //   assert.ok(channel.isLogged);
  // });
  //
  // skip('#isLogged returns false when channel is not logged', function(assert) {
  //   const channel = new BaseChannel({
  //     account: xmppAccount,
  //     name: '#some-random-chan'
  //   });
  //
  //   assert.notOk(channel.isLogged);
  // });

  //
  // addUser
  //

  test('#addUser adds a user to the list', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.addUser('some-random-user');

    assert.ok(channel.userList.includes('some-random-user'));
  });

  test('#addUser does not add duplicates', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.addUser('some-random-user');
    channel.addUser('some-random-user');

    assert.deepEqual(channel.userList, ['some-random-user']);
  });

  test('#domain (XMPP)', function (assert) {
    let channel = new BaseChannel({
      account: xmppAccount,
      name: 'kosmos-dev@kosmos.chat'
    });
    assert.strictEqual(channel.domain, 'kosmos.chat', 'returns the MUC domain for rooms');

    channel = new BaseChannel({
      account: xmppAccount,
      isUserChannel: true,
      name: 'kosmos-dev@kosmos.chat/jimmy'
    });
    assert.strictEqual(channel.domain, 'kosmos.chat', 'returns the MUC domain for direct message channels');
  });

  test('#domain (IRC)', function (assert) {
    const channel = new BaseChannel({
      account: ircAccount,
      name: '#kosmos-dev'
    });
    assert.strictEqual(channel.domain, 'irc.libera.chat', 'returns the network/account domain');
  });

  test('#domain (IRC) preserves @ characters in the channel name', function (assert) {
    let channel = new BaseChannel({
      account: ircAccount,
      name: '##kosmos-dev'
    });
    assert.strictEqual(channel.domain, 'irc.libera.chat', 'returns the network/account domain for multi-hash channels');

    channel = new BaseChannel({
      account: ircAccount,
      name: '#foo@bar'
    });
    assert.strictEqual(channel.domain, 'irc.libera.chat', 'splits on the final @');
  });

  test('#domain (IRC) handles channel names containing a slash', function (assert) {
    const channel = new BaseChannel({
      account: ircAccount,
      name: '#foo/bar'
    });
    assert.strictEqual(channel.id, '#foo/bar@irc.libera.chat', 'the slash belongs to the IRC name');
    assert.strictEqual(channel.domain, 'irc.libera.chat', 'a slash belongs to the IRC name, not an XMPP resource');
  });

  //
  // addMessage history / dedup behaviour
  //

  test('#addMessage returns whether the message was appended', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const message = new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'hi', id: 'm1'
    });

    assert.true(channel.addMessage(message), 'returns true for a new message');
    assert.false(channel.addMessage(message), 'returns false for a duplicate');
  });

  test('#addMessage with historical does not mark an invisible channel unread', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount, visible: false });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'jimmy: hi', id: 'm1'
    }), { historical: true });

    assert.false(channel.unreadMessages, 'no unread flag for history');
    assert.false(channel.unreadMentions, 'no mention flag for history');
  });

  test('#addMessage marks an invisible channel unread for live messages', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount, visible: false });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'jimmy: hi', id: 'm1'
    }));

    assert.true(channel.unreadMessages, 'marks unread');
    assert.true(channel.unreadMentions, 'marks the mention');
  });

  test('#addMessage dedupes a live message against its MAM copy (sid vs client id)', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'jimmy',
      content: 'mine', id: 'hc-1'
    }));

    const mamCopy = new Message({
      type: 'message-chat', date: new Date(), nickname: 'jimmy',
      content: 'mine', id: 'hc-1', sid: 'stanza-9'
    });

    assert.false(channel.addMessage(mamCopy), 'does not add the MAM copy');
    assert.strictEqual(channel.messages.filter(m => m.type === 'message-chat').length, 1);
  });

  test('#isHistoricalMessage classifies messages older than the fetch start', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const now = Date.now();
    channel.historyFetchStartedAt = now;

    assert.true(channel.isHistoricalMessage(new Message({
      type: 'message-chat', date: new Date(now - 1000), nickname: 'a', content: 'old'
    })), 'historical before the request start');
    assert.false(channel.isHistoricalMessage(new Message({
      type: 'message-chat', date: new Date(now + 1000), nickname: 'a', content: 'new'
    })), 'not historical after the request start');
  });

  test('#isHistoricalMessage is false when no history fetch ran', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    assert.false(channel.isHistoricalMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'a', content: 'x'
    })));
  });

  //
  // Read state (XEP-0490)
  //

  test('#isAfterDisplayed is true without a resolved pointer', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    const message = () => new Message({
      type: 'message-chat', date: new Date('2024-01-01T00:00:00Z'), nickname: 'a', content: 'x'
    });

    assert.true(channel.isAfterDisplayed(message()), 'no pointer');
    channel.displayedPointer = { id: 'sid-1' }; // unresolved (stanza-id only)
    assert.true(channel.isAfterDisplayed(message()), 'an unresolved pointer is ignored');
  });

  test('#isAfterDisplayed compares against a resolved pointer', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });
    channel.displayedPointer = { id: 'sid-1', timestamp: Date.parse('2024-01-15T00:00:00Z') };

    assert.false(channel.isAfterDisplayed(new Message({
      type: 'message-chat', date: new Date('2024-01-10T00:00:00Z'), nickname: 'a', content: 'old'
    })), 'older than the pointer');
    assert.true(channel.isAfterDisplayed(new Message({
      type: 'message-chat', date: new Date('2024-01-20T00:00:00Z'), nickname: 'a', content: 'new'
    })), 'newer than the pointer');
  });

  test('#isUnreadMessage excludes our own messages and date headlines', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount });

    assert.false(channel.isUnreadMessage(new Message({ type: 'date-headline', date: new Date() })));
    assert.false(channel.isUnreadMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'jimmy', content: 'mine'
    })), 'our own message');
    assert.true(channel.isUnreadMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'theirs'
    })));
  });

  test('#addMessage does not mark a message at or before the pointer unread', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount, visible: false });
    channel.displayedPointer = { id: 'sid-1', timestamp: Date.parse('2024-01-15T00:00:00Z') };

    channel.addMessage(new Message({
      type: 'message-chat', date: new Date('2024-01-10T00:00:00Z'), nickname: 'alice', content: 'old', id: 'm1'
    }));

    assert.false(channel.unreadMessages, 'already displayed');
  });

  test('#refreshUnread leaves flags untouched without a resolved pointer', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount, visible: false });
    channel.addMessage(new Message({
      type: 'message-chat', date: new Date(), nickname: 'alice', content: 'hi', id: 'm1'
    }));
    assert.true(channel.unreadMessages);

    channel.refreshUnread();
    assert.true(channel.unreadMessages, 'does not resurrect or clear without a pointer');
  });

  test('#refreshUnread recomputes from the messages against a resolved pointer', function (assert) {
    const channel = new BaseChannel({ account: xmppAccount, visible: false });
    channel.messages.push(new Message({
      type: 'message-chat', date: new Date('2024-01-10T00:00:00Z'), nickname: 'alice', content: 'old', id: 'm1'
    }));
    channel.messages.push(new Message({
      type: 'message-chat', date: new Date('2024-01-20T00:00:00Z'), nickname: 'alice', content: 'new', id: 'm2'
    }));

    channel.displayedPointer = { id: 'sid-1', timestamp: Date.parse('2024-01-15T00:00:00Z') };
    channel.refreshUnread();
    assert.true(channel.unreadMessages, 'a message is newer than the pointer');

    channel.displayedPointer = { id: 'sid-2', timestamp: Date.parse('2024-01-25T00:00:00Z') };
    channel.refreshUnread();
    assert.false(channel.unreadMessages, 'the pointer covers every message');
  });
});
