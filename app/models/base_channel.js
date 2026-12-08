import { isEmpty, isPresent } from '@ember/utils';
import { tracked, cached } from '@glimmer/tracking';
import { TrackedArray } from 'tracked-built-ins';
import Message from 'hyperchannel/models/message';
import domainFromId from 'hyperchannel/utils/domain-from-id';
import { messageKey, dateHeadlineKey } from 'hyperchannel/utils/message-key';
import moment from 'moment';

export default class BaseChannel {

  @tracked account = null;
  @tracked id = '';
  @tracked name = ''; // e.g. kosmos-dev@kosmos.chat or #kosmos-dev
  @tracked displayName = ''; // e.g. Kosmos Dev
  @tracked isLogged;
  @tracked connected = false;
  @tracked topic = null;
  @tracked userList = new TrackedArray([]);
  @tracked messages = new TrackedArray([]);
  @tracked unreadMessages = false;
  @tracked unreadMentions = false;
  @tracked hasOlderMessages = false;
  @tracked loadingOlderMessages = false;
  @tracked visible = false; // Current/active channel
  @tracked roomInfoLoaded = false;
  @tracked description = null;
  @tracked roomFeatures = new TrackedArray([]);
  @tracked roomIdentities = new TrackedArray([]);
  @tracked roomInfoData = null;
  @tracked roomConfigData = null;
  @tracked roomCustomData = null;
  // History paging state: `mamCursor` is the RSM `before` id for the next MAM
  // page; `historyFetchStartedAt` marks the start of a history request so
  // streamed results can be recognised as historical (and never mark the
  // channel unread). `cacheExhausted`/`mamExhausted` track the two history
  // sources independently, so exhausting the server archive never hides older
  // messages still in the private cache. See coms.loadOlderMessages.
  @tracked mamCursor = null;
  @tracked historyRequestPending = false;
  @tracked historyFetchStartedAt = null;
  @tracked cacheExhausted = false;
  @tracked mamExhausted = false;
  // Corrections (XEP-0308) whose original has not been loaded yet, keyed by
  // author + replaced id. Cache/MAM paging is newest-first, so an edit can
  // arrive before its target; the pending edit is applied when the original
  // arrives. See replaceMessage / addMessage.
  _pendingCorrections = new Map();
  // Read state: the last message the user displayed, `{ id, timestamp }` (the
  // XEP-0490 stanza-id plus its time), persisted in the private cache. When only
  // the stanza-id is known (an incoming pointer not yet resolved to a message)
  // it is held without a timestamp and does not affect unread math until the
  // message is found, per XEP-0490 §5.1.
  @tracked displayedPointer = null;
  @tracked historyLoaded = false;
  // Room metadata, fetched before joining (see coms.prepareChannel). Drives the
  // history-suppression decision now and a future join dialog.
  @tracked mamEnabled = false;
  @tracked membersOnly = false;
  @tracked passwordRequired = false;

  constructor (props) {
    Object.assign(this, props);

    if (isEmpty(this.id)) {
      switch(this.protocol) {
        case 'XMPP':
          this.id = this.name;
          break;
        case 'IRC':
          this.id = `${this.name}@${this.account.server.hostname}`;
          break;
      }
    }
  }

  get protocol () {
    return this.account.protocol;
  }

  get sockethubPersonId () {
    return this.account.sockethubPersonId;
  }

  get sockethubChannelId () {
    let id;
    switch (this.protocol) {
      case 'XMPP':
        id = this.name;
        break;
      case 'IRC':
        // Use the same value as the internal `id` (name@host), so the
        // Sockethub channel ID and the internal channel ID never diverge.
        id = this.id;
        break;
    }
    return id;
  }

  get slug () {
    // Strip a single leading '#' only for single-hash IRC channels, so they
    // keep clean URLs (e.g. #kosmos-dev -> kosmos-dev@server). Multi-hash
    // channels preserve all '#' characters (e.g. ##kosmos-dev ->
    // ##kosmos-dev@server, URL-encoded as %23%23kosmos-dev@server).
    return this.id.replace(/^#(?=[^#])/, '');
  }

  get sidebarName () {
    switch (this.protocol) {
      case 'IRC':
        // Strip a single leading '#' so the sidebar (which already renders a
        // leading '#') shows all hashes of the channel name, e.g.
        // #kosmos-dev -> kosmos-dev (renders as "# kosmos-dev"),
        // ##kosmos-dev -> #kosmos-dev (renders as "# #kosmos-dev").
        return this.name.replace(/^#/, '');
      case 'XMPP':
        return this.name.match(/^(.+)@/)[1];
      default:
        return this.name;
    }
  }

  get domain () {
    return domainFromId(this.id);
  }

  get unreadMessagesClass () {
    if (this.visible || !this.unreadMessages) {
      return null;
    }
    return this.unreadMentions ? 'unread-mentions' : 'unread-messages';
  }

  @cached
  get sortedMessages () {
    return [...this.messages].sort((a, b) => {
      return new Date(a.date) - new Date(b.date);
    });
  }

  @cached
  get sortedUserList () {
    return [...this.userList].sort(function (a, b) {
      return a.toLowerCase().localeCompare(b.toLowerCase());
    });
  }

  addDateHeadline (newMessage) {
    let headlineDate = moment(newMessage.date).startOf('day').toDate();

    let existingDateHeadline = this.messages.find(function (message) {
      return message.type === 'date-headline' &&
             message.date.toString() === headlineDate.toString();
    });

    if (existingDateHeadline) { return; }

    let dateMessage = new Message({ type: 'date-headline', date: headlineDate });
    dateMessage.key = dateHeadlineKey(headlineDate);
    this.messages.push(dateMessage);
  }

  /**
   * Adds a message to the channel. Returns `true` when it was appended, or
   * `false` when it was a duplicate/replacement. Pass `{ historical: true }`
   * for cached or backfilled history so it doesn't mark the channel unread.
   */
  addMessage (message, { historical = false } = {}) {
    if (message.replaceId) {
      this.replaceMessage(message);
      return false;
    }

    if (!message.key) {
      message.key = messageKey(message);
    }

    // Ignore duplicates: the same transport message delivered twice, a cache
    // message that later arrives again via MAM carrying a server id, or an
    // id-less archive message whose derived key matches an existing one.
    if (this.hasMessage(message)) {
      return false;
    }

    this.addDateHeadline(message);

    // Find the last non-date-headline message for grouping check
    const chatMessages = this.messages.filter(m => m.type !== 'date-headline');
    const prevMsg = chatMessages[chatMessages.length - 1];

    if (prevMsg &&
        (prevMsg.nickname === message.nickname) &&
         moment(message.date).isBefore(moment(prevMsg.date).add(120, 'seconds'))) {
      message.grouped = true;
    }

    this.messages.push(message);

    // An edit may have arrived before its original (cache/MAM pagination is
    // newest-first); apply it now that the original is present.
    this._applyPendingCorrection(message);

    // Historical (cached/backfilled) messages must not mark a background
    // channel unread or fire mention highlights. A live message counts only
    // when it is newer than the displayed pointer and is not one of our own.
    if (!this.visible && !historical && this.isUnreadMessage(message)) {
      this.unreadMessages = true;
      if (message.content.match(this.account.nickname)) {
        this.unreadMentions = true;
      }
    }

    return true;
  }

  /**
   * Whether a message is newer than the displayed (read) pointer. With no
   * resolved pointer everything counts as newer, preserving the behavior from
   * before read state existed.
   */
  isAfterDisplayed (message) {
    const pointer = this.displayedPointer;
    if (isEmpty(pointer) || typeof pointer.timestamp !== 'number') {
      return true;
    }
    return new Date(message.date).getTime() > pointer.timestamp;
  }

  /** Whether a message should count toward the channel's unread state. */
  isUnreadMessage (message) {
    if (message.type === 'date-headline') { return false; }
    if (message.nickname === this.account.nickname) { return false; }
    return this.isAfterDisplayed(message);
  }

  /**
   * Recomputes the unread/mention flags from the loaded messages against the
   * displayed pointer. A visible channel is always considered read; without a
   * resolved pointer (or before any read position exists) the flags are left
   * as-is, so cached history is never resurrected as unread.
   */
  refreshUnread () {
    if (this.visible) {
      this.unreadMessages = false;
      this.unreadMentions = false;
      return;
    }
    const pointer = this.displayedPointer;
    if (isEmpty(pointer) || typeof pointer.timestamp !== 'number') { return; }
    let unread = false;
    let mentions = false;
    for (const message of this.messages) {
      if (!this.isUnreadMessage(message)) { continue; }
      unread = true;
      if (message.content && message.content.match(this.account.nickname)) {
        mentions = true;
      }
    }
    this.unreadMessages = unread;
    this.unreadMentions = mentions;
  }

  /**
   * Whether the message is already in the channel. Besides the stable
   * `messageKey`, match a client `id` seen live against the same id carried by
   * the MAM copy of that message (which also has a server `sid`, so it would
   * otherwise hash to a different key). The client-id fallback is only used
   * when at least one of the two lacks a server id: client ids can be reused
   * after a client restart, so two distinct archived messages with different
   * stanza ids must not be merged just because their client id coincides.
   */
  hasMessage (message) {
    if (this.messages.some(m => m.key === message.key)) {
      return true;
    }
    if (isPresent(message.id)) {
      return this.messages.some(m =>
        m.type !== 'date-headline' &&
        m.id === message.id &&
        m.nickname === message.nickname &&
        (!m.sid || !message.sid)
      );
    }
    return false;
  }

  /**
   * Whether a message belongs to a history fetch: MAM results are always older
   * than the request start, while live messages are not. Used to suppress
   * unread/mention flags for backfilled history.
   */
  isHistoricalMessage (message) {
    return this.historyFetchStartedAt !== null &&
           new Date(message.date).getTime() <= this.historyFetchStartedAt;
  }

  /**
   * Applies a message correction (XEP-0308) to the message it replaces and
   * returns that original (or null when it is not in the channel). The original
   * is matched by author and client id anywhere in the channel, not just the
   * last message, so a correction still applies when replayed from the cache.
   * When the original is not (yet) loaded, the correction is retained and
   * applied once that original arrives (see addMessage).
   */
  replaceMessage (newMessage) {
    const original = this.messages.find(msg =>
      msg.type !== 'date-headline' &&
      msg.nickname === newMessage.nickname &&
      isPresent(msg.id) &&
      msg.id === newMessage.replaceId);

    if (!original) {
      this._rememberPendingCorrection(newMessage);
      return null;
    }

    this._applyCorrection(original, newMessage);
    return original;
  }

  /** Apply a correction's content to its original and mark it edited. */
  _applyCorrection (original, correction) {
    original.content = correction.content;
    original.edited = true;
    // TODO replace date?
  }

  /**
   * Retain a correction whose original has not been loaded yet, keyed by the
   * author + replaced id so it can be matched to the original later. Bounded so
   * corrections whose original never arrives cannot accumulate indefinitely.
   * @private
   */
  _rememberPendingCorrection (correction) {
    if (isEmpty(correction.replaceId)) { return; }
    const key = JSON.stringify([correction.nickname ?? '', correction.replaceId]);
    this._pendingCorrections.set(key, correction);
    if (this._pendingCorrections.size > 500) {
      this._pendingCorrections.delete(this._pendingCorrections.keys().next().value);
    }
  }

  /**
   * Apply a retained correction to a message that has just arrived (its
   * original), if one is waiting for it.
   * @private
   */
  _applyPendingCorrection (message) {
    if (this._pendingCorrections.size === 0 || !isPresent(message.id)) { return; }
    const key = JSON.stringify([message.nickname ?? '', message.id]);
    const correction = this._pendingCorrections.get(key);
    if (correction) {
      this._applyCorrection(message, correction);
      this._pendingCorrections.delete(key);
    }
  }

  confirmPendingMessage (content) {
    const message = this.messages.filter(msg => msg.pending)
                                 .find(msg => msg.content === content);

    if (isPresent(message)) {
      message.pending = false;
      return true;
    } else {
      return false;
    }
  }

  addUser (username) {
    if (!this.userList.includes(username)) {
      this.userList.push(username);
    }
  }

  removeUser (username) {
    const index = this.userList.indexOf(username);
    if (index > -1) {
      this.userList.splice(index, 1);
    }
  }

  serialize () {
    return {
      accountId: this.account.id,
      id: this.id,
      name: this.name,
      displayName: this.displayName
    }
  }

}
