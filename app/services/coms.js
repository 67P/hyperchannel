import Service, { service } from '@ember/service';
import { isPresent, isEmpty } from '@ember/utils';
import { tracked } from '@glimmer/tracking';
import { TrackedArray } from 'tracked-built-ins';
import IrcAccount from 'hyperchannel/models/account/irc';
import XmppAccount from 'hyperchannel/models/account/xmpp';
import Channel from 'hyperchannel/models/channel';
import Message from 'hyperchannel/models/message';
import generateMessageId from 'hyperchannel/utils/generate-message-id';
import bareJid from 'hyperchannel/utils/bare-jid';
import config from 'hyperchannel/config/environment';

/**
 * This service provides the central command interface for communicating with
 * chat servers/networks
 * @class hyperchannel/services/coms
 */
export default class ComsService extends Service {

  // Utils
  @service logger;
  // Data storage
  @service('remotestorage') storage;
  // Message transport
  @service sockethub;
  @service('sockethub-irc') irc;
  @service('sockethub-xmpp') xmpp;

  /**
   * A collection of all account model instances
   * @type {Account[]}
   */
  @tracked accounts = new TrackedArray([]);
  /**
   * A collection of all channel instances
   * @type {Channel[] | UserChannel}
   */
  @tracked channels = new TrackedArray([]);

  // Background history sync state (see syncChannels): `_syncInFlight` coalesces
  // overlapping runs.
  _syncInFlight = false;

  get sortedChannels () {
    return [...this.channels].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  get channelDomains () {
    const domains = this.channels.map(ch => ch.domain);
    return [...new Set(domains)].sort();
  }

  get groupedChannelsByDomain () {
    return this.channelDomains.map(domain => {
      const domainChannels = this.channels.filter(ch => ch.domain === domain);
      return {
        domain: domain,
        channels: [...domainChannels].sort((a, b) => a.name.localeCompare(b.name))
      };
    });
  }

  get activeChannel () {
    return this.channels.find(ch => ch.visible);
  }

  get onboardingComplete () {
    return isPresent(this.accounts);
  }

  /**
   * This is called from the application route on app startup. Sets up all
   * listeners for incoming Sockethub messages.
   * @public
   */
  setupListeners () {
    this.sockethub.client.socket.on('message', this.handleSockethubMessage.bind(this));
    this.sockethub.client.socket.on('client_error', (err) => {
      console.error('Sockethub client error:', err);
    });
  }

  /**
   * This is called from the application route on app startup. Instantiates,
   * connects, and joins all configured/saved or default accounts and channels
   * @public
   */
  async instantiateAccountsAndChannels () {
    return new Promise((resolve, reject) => {
      this.storage.rs.kosmos.accounts.getIds().then(accountIds => {
        if (isEmpty(accountIds)) {
          console.debug('No accounts found in RS');
          resolve(); return;
        }
        console.debug('Loading account config for', accountIds);

        const allAccounts = accountIds.map(async id => {
          const config = await this.storage.rs.kosmos.accounts.getConfig(id);
          if (isEmpty(config)) {
            console.debug('RS: config missing for account', id);
            return;
          }

          const properties = {
            username: config.username, password: config.password,
            nickname: config.nickname, botkaURL: config.botkaURL,
            server: config.server
          }
          let account;
          switch(config.protocol) {
            case 'XMPP':
              account = new XmppAccount(properties);
              break;
            case 'IRC':
              account = new IrcAccount(properties);
              break;
          }

          this.connectServer(account);

          this.accounts.push(account);

          // TODO wait for successful server connection before joining
          return this.instantiateChannels(account);
        });

        Promise.all(allAccounts).then(resolve);
      }, e => {
        this.log('error', 'Failed to load accounts from RS', e);
        reject();
      });
    });
  }

  /**
   * Invokes the connect function on the appropriate transport service
   * @public
   */
  connectServer (account) { // JID
    this.getServiceForSockethubPlatform(account.protocol)
        .connect(account);
  }

  /**
   * Invokes the channel-join function on the appropriate transport service
   * @param {Channel} channel
   * @param {String} type - Type of channel. Can be "room" or "person"
   * @param {Object} [options] - transport-specific join options (e.g. `history`)
   * @public
   */
  joinChannel (channel, type, options = {}) {
    this.getServiceForSockethubPlatform(channel.protocol)
        .join(channel, type, options);
  }

  /**
   * Invokes the send-message function on the appropriate transport service
   * @param {Channel} channel
   * @param {String} content
   * @param {String} [id]
   * @public
   */
  transferMessage (channel, message) {
    const target = {
      id: channel.sockethubChannelId,
      type: channel.isUserChannel ? 'person' : 'room',
      name: channel.name
    };
    this.getServiceForSockethubPlatform(channel.protocol)
        .transferMessage(target, message);
  }

  /**
   * Invokes the send-action-message function on the appropriate transport service
   * @public
   */
  transferMeMessage (channel, content) {
    const target = {
      id: channel.sockethubChannelId,
      type: channel.isUserChannel ? 'person' : 'room',
      name: channel.name
    };
    switch (channel.protocol) {
      case 'XMPP':
        // TODO implement
        break;
      case 'IRC':
        this.irc.transferMeMessage(target, content);
        break;
    }
  }

  leaveChannel (channel) {
    this.getServiceForSockethubPlatform(channel.protocol)
        .leave(channel);
  }

  changeTopic (channel, topic) {
    switch (channel.protocol) {
      case 'XMPP':
        // TODO implement
        break;
      case 'IRC':
        this.irc.changeTopic(channel, topic);
        break;
    }
  }

  updateChannelUserList (message) {
    const channel = this.getChannel(message.actor.id);

    if (channel) {
      channel.connected = true;
      if (Array.isArray(message.object.members)) {
        // Keep the list tracked, so later join/leave updates re-render.
        channel.userList = new TrackedArray(message.object.members);
      }
    }
  }

  updateChannelRoomInfo (message) {
    this.log('xmpp', 'Room info update:', message.actor?.id, message.object);
    const channel = this.getChannel(message.actor.id);
    if (!channel) return;

    // Settle a pending pre-join metadata request (see coms.fetchRoomInfo).
    const request = channel._roomInfoRequest;
    if (request) {
      clearTimeout(request.timer);
      channel._roomInfoRequest = null;
    }

    if (message.error) {
      console.warn('Error querying room info:', message.error);
      request?.resolve(null);
      return;
    }

    channel.roomInfoLoaded = true;

    if (message.actor && message.actor.name) {
      channel.displayName = message.actor.name;
    }

    if (message.object) {
      if (Array.isArray(message.object.features)) {
        channel.roomFeatures = message.object.features;
      }

      if (Array.isArray(message.object.identities)) {
        channel.roomIdentities = message.object.identities;
      }

      if (message.object.roominfo) {
        channel.roomInfoData = message.object.roominfo;
        if (message.object.roominfo.description && message.object.roominfo.description.value) {
          channel.description = message.object.roominfo.description.value;
        }
      }

      if (message.object.roomconfig) {
        channel.roomConfigData = message.object.roomconfig;
      }

      if (message.object.custom) {
        channel.roomCustomData = message.object.custom;
      }
    }

    request?.resolve(message);
  }

  addUserToChannelUserList (message) {
    const channel = this.getChannel(message.target.id);
    if (channel) {
      channel.addUser(message.actor.name);
    }
  }

  removeUserFromChannelUserList (message) {
    // TODO handle user quit leaves (multiple channels)
    // e.g. target is `{ type: 'service', id: 'irc.freenode.net' }`
    const sockethubChannelId = typeof message.target === 'object' ? message.target.id : message.target;
    const channel = this.getChannel(sockethubChannelId);
    if (channel) {
      channel.removeUser(message.actor.name);
    }
  }

  /**
   * @param {String} channelId - a Sockethub channel ID
   */
  getChannel (channelId) {
    const channel = this.channels.find(ch => ch.sockethubChannelId === channelId);

    if (isEmpty(channel)) {
      console.warn('Could not find channel by sockethubChannelId', channelId);
      return;
    }

    return channel;
  }

  updateUsername (message) {
    if (typeof message.actor === 'object') {
      const actorId = message.actor.id;
      const account = this.accounts.find(acc => acc.sockethubPersonId === actorId);
      if (isPresent(account)) {
        account.updateUsername(message.target.name);
      }
      // TODO update nickname in channels
    }
  }

  updateChannelTopic (message) {
    let channel = this.getChannel(message.target.id);

    if (isEmpty(channel)) {
      console.warn('No channel for update topic message found.', message);
      return;
    }

    const currentTopic = channel.topic;
    const newTopic = message.object.content;

    channel.topic = newTopic;

    if (isPresent(currentTopic) && (newTopic !== currentTopic) && !channel.visible) {
      Notification.requestPermission(function () {
        new Notification(channel.name, {
          body: `New Topic: ${newTopic}`
        });
      });
    }

    // TODO obsolete? if not, name a function for it
    // let notification = new Message({
    //   type: 'notification-topic-change',
    //   date: new Date(message.published),
    //   nickname: message.actor.name,
    //   content: message.object.content
    // });
    // channel.messages.pushObject(notification);
  }

  async instantiateChannels (account) {
    const channelData = await this.storage.rs.kosmos.channels.getAll(account.id);

    for (const cid in channelData) {
      this.createChannel(account, channelData[cid].name, {
        isLogged: channelData[cid].isLogged
      });
    }
  }

  createChannel (account, channelName, options = {}) {
    const channel = new Channel({
      account: account,
      name: channelName,
      displayName: channelName,
      isLogged: options.isLogged
    });
    this.channels.push(channel);

    if (options.saveConfig) {
      this.storage.saveChannel(channel);
    }

    if (account.protocol === 'IRC') {
      this.joinChannel(channel, 'room');
      this.loadLastMessagesFromKosmosArchives(channel, { isLogged: options.isLogged });
    } else {
      // Fetch room metadata before joining, so channel capabilities are known
      // (MAM for history suppression now; a future join dialog reuses this).
      this.prepareChannel(channel);
    }

    return channel;
  }

  /**
   * Fetches a channel's metadata, then joins it. For XMPP the room's MAM support
   * decides whether the room's discussion history is suppressed; when metadata
   * cannot be fetched, history is left to the server so the only history source
   * is never lost.
   * @public
   */
  async prepareChannel (channel) {
    if (channel.protocol !== 'XMPP') {
      this.joinChannel(channel, 'room');
      return;
    }
    await this.fetchRoomInfo(channel);
    const features = channel.roomFeatures ?? [];
    channel.mamEnabled = features.includes('urn:xmpp:mam:2');
    channel.membersOnly = features.includes('muc_membersonly');
    channel.passwordRequired = features.includes('muc_passwordprotected');
    this.joinChannel(channel, 'room', {
      history: channel.mamEnabled ? false : undefined
    });
    // Backfill history in the background so missed messages appear without
    // opening the channel (best-effort; guarded by historyLoaded).
    this.loadRecentHistory(channel);
  }

  /**
   * Request a channel's room metadata and resolve with the room-info activity,
   * or null on timeout/error. Awaitable, so a future join dialog can present
   * the metadata before joining.
   * @public
   */
  fetchRoomInfo (channel) {
    return new Promise((resolve) => {
      const request = { timer: null, resolve };
      channel._roomInfoRequest = request;

      request.timer = setTimeout(() => {
        if (channel._roomInfoRequest === request) {
          channel._roomInfoRequest = null;
          this.log('xmpp', 'Timed out fetching room info for', channel.name);
          resolve(null);
        }
      }, 10000);

      try {
        this.getServiceForSockethubPlatform(channel.protocol).queryRoomInfo(channel);
      } catch (err) {
        clearTimeout(request.timer);
        channel._roomInfoRequest = null;
        this.log('error', 'Failed to request room info', err);
        resolve(null);
      }
    });
  }

  loadLastMessagesFromKosmosArchives (channel, options = {}) {
    // TODO implement a channel getter for the hostname so it works with
    // protocols other than IRC
    const channelNetworkHostname = channel.account.server.hostname;

    const discoverPublicLogs = !options.isLogged;
    const networkIsLogged    = config.publicLogs.knownLoggedNetworks.includes(channelNetworkHostname);

    if (discoverPublicLogs && !networkIsLogged) return false;

    return fetch(`${channel.publicLogsBaseUrl}/meta`).then(res => res.json()).then(meta => {
      channel.isLogged = true;
      return this.loadArchiveMessages(channel, meta.last);
    }).catch(() => {
      channel.isLogged = false;
    }).finally(() => {
      if (discoverPublicLogs) { this.storage.saveChannel(channel); }
    });
  }

  async loadArchiveMessages (channel, dateStr, options = {}) {
    options.minMessages = options.minMessages || 10;
    options.maxDays = options.maxDays || 5;

    let messagesCount = 0;
    let archivesCount = 0;
    let added = 0;

    while ((messagesCount < options.minMessages) &&
           (archivesCount < options.maxDays)) {
      const archive = await fetch(`${channel.publicLogsBaseUrl}/${dateStr}`).then(res => res.json());

      archive.today?.messages?.forEach(message => {
        let channelMessage = new Message({
          type: 'message-chat',
          date: new Date(message.timestamp),
          nickname: message.from,
          content: message.text,
          id: message.id
        });

        if (channel.addMessage(channelMessage, { historical: true })) added += 1;
      });

      messagesCount += archive.today?.messages?.length || 0;
      archivesCount += 1;

      dateStr = archive.today?.previous;
      if (isEmpty(dateStr)) break;
    }

    channel.searchedPreviousLogsUntilDate = dateStr;
    channel.hasOlderMessages = !isEmpty(dateStr);

    return { added, hasMore: channel.hasOlderMessages };
  }

  /**
   * Loads cached history into the channel and, for XMPP, backfills the newest
   * page from the server (XEP-0313 MAM). Called when a channel is opened.
   *
   * @param {Channel} channel
   * @public
   */
  async loadRecentHistory (channel) {
    if (channel.historyLoaded) { return; }

    // Read the persisted read pointer first, so unread can be seeded against it.
    if (this.shouldReadPrivateCache(channel)) {
      if (isEmpty(channel.displayedPointer)) {
        const pointer = await this.storage.getDisplayed(channel);
        if (pointer) { channel.displayedPointer = pointer; }
      }
      try {
        const cached = await this.storage.getCachedMessages(channel, { limit: 50 });
        for (const message of cached) {
          channel.addMessage(message, { historical: true });
        }
        // The cache returned the most recent 50; fewer means it is exhausted.
        channel.cacheExhausted = cached.length < 50;
        // Optimistically allow paging; the MAM completion refines this.
        if (!channel.cacheExhausted) { channel.hasOlderMessages = true; }
      } catch (err) {
        this.log('error', 'Failed to load cached history', err);
      }
    }

    // MUC private messages have no per-occupant MAM query (the platform
    // archives the room), so only the private cache is backfilled for them.
    if (channel.protocol === 'XMPP' && !channel.isMucPm) {
      try {
        await this.requestHistoryPage(channel, { before: true, max: 50 });
      } catch (err) {
        this.log('error', 'Failed to load MAM history', err);
      }
    }

    channel.historyLoaded = true;
    // Resolve a stanza-id-only pointer against the loaded messages, baseline a
    // channel with no read position yet, then seed the unread flags (a visible
    // channel is always considered read).
    this.resolveDisplayedTimestamp(channel);
    this.baselineDisplayedPointer(channel);
    channel.refreshUnread();
  }

  /**
   * Background-sync every XMPP channel's newest history without opening it, so
   * missed messages show up (and badge) while the channel is inactive.
   *
   * Coalesced: a run already in flight is not restarted, so the initial connect
   * and a reconnect collapse into one pass. Channels are staggered so their
   * queries don't all fire at once. The visible channel is skipped (it loads on
   * open); already-loaded channels catch up instead of reloading.
   * @public
   */
  async syncChannels () {
    if (this._syncInFlight) { return; }
    this._syncInFlight = true;
    try {
      for (const channel of [...this.channels]) {
        if (channel.protocol !== 'XMPP') { continue; }
        await new Promise(resolve => setTimeout(resolve, 150));
        // Fire-and-forget so one slow channel doesn't block the rest.
        if (channel.historyLoaded) {
          this.catchUpChannel(channel).catch(err =>
            this.log('error', 'Background history catch-up failed', err));
        } else {
          this.loadRecentHistory(channel).catch(err =>
            this.log('error', 'Background history load failed', err));
        }
      }
    } finally {
      this._syncInFlight = false;
    }
  }

  /**
   * Re-fetches a channel's newest history and re-seeds its unread state, for a
   * channel whose history is already loaded (e.g. after a reconnect). MUC
   * private messages have no MAM query, so only their cache is read.
   * @public
   */
  async catchUpChannel (channel) {
    if (this.shouldReadPrivateCache(channel)) {
      try {
        const cached = await this.storage.getCachedMessages(channel, { limit: 50 });
        for (const message of cached) {
          channel.addMessage(message, { historical: true });
        }
      } catch (err) {
        this.log('error', 'Failed to load cached history', err);
      }
    }

    if (channel.protocol === 'XMPP' && !channel.isMucPm) {
      try {
        await this.requestHistoryPage(channel, { before: true, max: 50 });
      } catch (err) {
        this.log('error', 'Failed to load MAM history', err);
      }
    }

    this.resolveDisplayedTimestamp(channel);
    this.baselineDisplayedPointer(channel);
    channel.refreshUnread();
  }

  /**
   * Give a channel with no read position yet a baseline pointer at its newest
   * message that carries a stanza-id, so the first sync reads as "read" and
   * later missed messages badge correctly. Persisted locally only — a synthetic
   * baseline must not be published to other devices (XEP-0490 §4.2).
   * @private
   */
  baselineDisplayedPointer (channel) {
    if (isPresent(channel.displayedPointer)) { return; }
    const message = [...channel.sortedMessages].reverse().find(m => m.sid);
    if (!message) { return; }
    channel.displayedPointer = {
      id: message.sid,
      timestamp: new Date(message.date).getTime()
    };
    this.storage.setDisplayed(channel, channel.displayedPointer);
  }

  /**
   * React to an XMPP reconnection: a reconnect drops MUC membership, so re-join
   * every room (with the same history policy) and backfill what was missed.
   * @private
   */
  handleXmppReconnect () {
    this.log('xmpp', 'Reconnected: re-joining rooms and syncing history');
    for (const channel of this.channels) {
      if (channel.protocol !== 'XMPP' || channel.isUserChannel) { continue; }
      this.joinChannel(channel, 'room', {
        history: channel.mamEnabled ? false : undefined
      });
    }
    this.syncChannels();
  }

  /**
   * Resolve a displayed pointer held as stanza-id-only against the loaded
   * messages. Left unresolved when the message is not cached; it is then
   * ignored for unread math until found (XEP-0490 §5.1).
   * @private
   */
  resolveDisplayedTimestamp (channel) {
    const pointer = channel.displayedPointer;
    if (isEmpty(pointer) || typeof pointer.timestamp === 'number') { return; }
    const message = channel.messages.find(m => m.sid && m.sid === pointer.id);
    if (message) {
      channel.displayedPointer = {
        id: pointer.id,
        timestamp: new Date(message.date).getTime()
      };
    }
  }

  /**
   * Record (and publish) that a channel has been displayed up to its newest
   * message that carries a stanza-id. A no-op when that does not advance the
   * current pointer, so repeated views cost no storage/publish round trip.
   * @public
   */
  markDisplayed (channel) {
    const message = [...channel.sortedMessages].reverse().find(m => m.sid);
    if (!message) { return; }

    const timestamp = new Date(message.date).getTime();
    const current = channel.displayedPointer?.timestamp;
    if (typeof current === 'number' && timestamp <= current) { return; }

    channel.displayedPointer = { id: message.sid, timestamp };
    this.storage.setDisplayed(channel, channel.displayedPointer);

    // Inform the user's other clients (XEP-0490), when the server advertised
    // the mandatory publish-options (XEP-0490 §7).
    if (channel.protocol === 'XMPP' && channel.account.canPublishDisplayed) {
      this.xmpp.publishDisplayed(channel, { stanzaId: message.sid });
    }
  }

  /**
   * Apply an XEP-0490 displayed pointer (chat JID + stanza-id) to the matching
   * channel. Forward-only: an older pointer is ignored (XEP-0490 §5.1).
   * @private
   */
  applyDisplayedPointer (chatJid, stanzaId) {
    const channel = this.channels.find(ch => ch.sockethubChannelId === chatJid);
    if (isEmpty(channel) || isEmpty(stanzaId)) { return; }

    const message = channel.messages.find(m => m.sid && m.sid === stanzaId);
    if (!message) {
      // Cannot compare an unknown stanza-id; hold it only when there is no read
      // position yet, and resolve it against the messages on load (XEP-0490
      // §5.1: an unfound pointer is ignored until found).
      if (isEmpty(channel.displayedPointer)) {
        channel.displayedPointer = { id: stanzaId };
      }
      return;
    }

    const timestamp = new Date(message.date).getTime();
    const current = channel.displayedPointer?.timestamp;
    if (typeof current === 'number' && timestamp <= current) { return; }

    channel.displayedPointer = { id: stanzaId, timestamp };
    this.storage.setDisplayed(channel, channel.displayedPointer);
    channel.refreshUnread();
  }

  /** XEP-0490 catch-up: apply every displayed pointer the server returned. */
  handleDisplayedCatchUp (message) {
    if (message.error) {
      this.log('xmpp', 'Displayed catch-up failed', message.error);
      return;
    }
    for (const entry of message.object?.entries ?? []) {
      this.applyDisplayedPointer(entry.chat, entry.stanzaId);
    }
  }

  /** XEP-0490 notification: another client changed a chat's displayed state. */
  handleDisplayedUpdate (message) {
    this.applyDisplayedPointer(message.target?.id, message.object?.stanzaId);
  }

  /** Normalized account capabilities from `query`/`server-info`. */
  handleServerInfo (message) {
    if (message.error) { return; }
    const actorId = bareJid(message.actor?.id);
    const account = this.accounts.find(acc =>
      bareJid(acc.sockethubPersonId) === actorId);
    if (account) {
      account.canPublishDisplayed =
        message.object?.['xmpp:displayed']?.publishOptions === true;
    }
  }

  /**
   * Whether the private remoteStorage cache is a read source for this channel.
   * IRC rooms stay on the public Kosmos logs; IRC DMs and all XMPP channels
   * read the private cache.
   * @private
   */
  shouldReadPrivateCache (channel) {
    return channel.protocol !== 'IRC' || channel.isUserChannel === true;
  }

  /**
   * The oldest chat message currently in the channel, or null.
   * @private
   */
  oldestChatMessage (channel) {
    return channel.sortedMessages.find(m => m.type !== 'date-headline') ?? null;
  }

  /**
   * Fetches an additional page of older messages into the channel.
   *
   * Returns `{ added, hasMore }` so the caller can reveal them and know whether
   * more history is available.
   */
  async loadOlderMessages (channel, options = {}) {
    if (channel.protocol === 'XMPP') {
      // MUC private messages have no per-occupant server archive, so never
      // issue a MAM query for them (the platform would target the room).
      return this.loadOlderCachedMessages(channel, {
        ...options,
        allowMam: !channel.isMucPm
      });
    }

    if (this.shouldReadPrivateCache(channel)) {
      // IRC DMs read the private cache and have no server archive to page.
      return this.loadOlderCachedMessages(channel, { ...options, allowMam: false });
    }

    if (isEmpty(channel.searchedPreviousLogsUntilDate)) {
      channel.hasOlderMessages = false;
      return { added: 0, hasMore: false };
    }

    return this.loadArchiveMessages(channel, channel.searchedPreviousLogsUntilDate, {
      minMessages: 30,
      maxDays: 3,
      ...options
    });
  }

  /**
   * Pages older messages from the private cache, then — when `allowMam` and the
   * cache is exhausted — requests the next MAM page from the server.
   *
   * Cache and MAM exhaustion are tracked separately, so an exhausted server
   * archive (which may retain less than remoteStorage) never hides older
   * cached messages.
   * @private
   */
  async loadOlderCachedMessages (channel, options = {}) {
    const { allowMam = false, limit = 30 } = options;
    const oldest = this.oldestChatMessage(channel);

    if (oldest && !channel.cacheExhausted) {
      // `until` is inclusive in the chat-messages module, so query *at* the
      // boundary timestamp (rather than a millisecond before it) and rely on
      // deduplication, so a page boundary that splits messages sharing a
      // timestamp does not skip the rest of the ties. The window grows (bounded)
      // while a whole page is already-known ties, so a run of ties longer than
      // the limit still advances to strictly older messages.
      const until = new Date(oldest.date);
      let added = 0;
      let window = limit;
      let exhausted = false;
      try {
        for (let attempt = 0; attempt <= 4; attempt += 1) {
          const cached = await this.storage.getCachedMessages(channel, { until, limit: window });
          added = 0;
          for (const message of cached) {
            if (channel.addMessage(message, { historical: true })) added += 1;
          }
          exhausted = cached.length < window;
          if (added > 0 || exhausted) { break; }
          window *= 2;
        }
      } catch (err) {
        this.log('error', 'Failed to load older cached messages', err);
      }
      channel.cacheExhausted = exhausted;
      if (!exhausted) {
        channel.hasOlderMessages = true;
        return { added, hasMore: true };
      }
      if (added > 0) {
        // Reveal this last cached page; the next call pages MAM (if allowed).
        channel.hasOlderMessages = allowMam && !channel.mamExhausted;
        return { added, hasMore: channel.hasOlderMessages };
      }
    }

    if (!allowMam) {
      channel.hasOlderMessages = !channel.cacheExhausted;
      return { added: 0, hasMore: channel.hasOlderMessages };
    }

    if (channel.mamExhausted) {
      channel.hasOlderMessages = false;
      return { added: 0, hasMore: false };
    }

    return this.requestHistoryPage(channel, {
      before: channel.mamCursor ?? true,
      max: limit
    });
  }

  /**
   * Requests a MAM history page and resolves when its completion arrives (or a
   * timeout expires). Concurrent requests for the same channel are coalesced.
   * @private
   */
  requestHistoryPage (channel, options) {
    if (channel.historyRequestPending) {
      return Promise.resolve({ added: 0, hasMore: channel.hasOlderMessages });
    }

    const lengthBefore = channel.sortedMessages.length;
    // A client correlation token, echoed by the server in the completion, so a
    // late completion from a timed-out request cannot resolve a newer one.
    const queryId = generateMessageId();
    const request = {
      lengthBefore,
      queryId,
      timer: null,
      resolve: null,
      // A `before: true` query refreshes the newest page. Its completion only
      // seeds the backwards frontier when none exists yet and must not clobber
      // it, or re-opening a channel would redownload every loaded page (see
      // handleHistoryCompletion).
      isLatest: options.before === true
    };

    const completion = new Promise((resolve) => { request.resolve = resolve; });

    channel._historyRequest = request;
    channel.historyRequestPending = true;
    channel.historyFetchStartedAt = Date.now();

    const timeout = new Promise((resolve) => {
      request.timer = setTimeout(() => {
        // Only time out this request; a stale timer must not clear a newer one.
        if (channel._historyRequest === request) {
          channel._historyRequest = null;
          channel.historyRequestPending = false;
          resolve({
            added: channel.sortedMessages.length - lengthBefore,
            hasMore: channel.hasOlderMessages
          });
        }
      }, 10000);
    });

    try {
      this.xmpp.queryHistory(channel, { ...options, queryId: request.queryId });
    } catch (err) {
      clearTimeout(request.timer);
      channel._historyRequest = null;
      channel.historyRequestPending = false;
      this.log('error', 'Failed to request MAM history page', err);
      return Promise.resolve({ added: 0, hasMore: channel.hasOlderMessages });
    }

    return Promise.race([completion, timeout]);
  }

  /**
   * Handles the `query`/`mam` completion that ends a MAM page: advances the RSM
   * cursor and resolves the pending request. A completion for an unknown
   * channel, or with no pending request, is ignored.
   * @private
   */
  handleHistoryCompletion (message) {
    const channel = this.getChannel(message.actor?.id);
    if (!channel) { return; }

    const request = channel._historyRequest;
    if (!request) { return; }

    // Ignore a completion that belongs to a superseded (timed-out) request: the
    // server echoes the request's correlation token.
    const completionQueryId = message.object?.queryId;
    if (completionQueryId && request.queryId && completionQueryId !== request.queryId) {
      this.log('xmpp', 'Ignoring MAM completion for a stale query', completionQueryId);
      return;
    }

    clearTimeout(request.timer);
    channel._historyRequest = null;
    channel.historyRequestPending = false;

    if (message.error) {
      this.log('xmpp', 'MAM history request failed', message.error);
    } else {
      // A latest-page refresh (before: true) only seeds the backwards frontier
      // when none exists yet. It must not overwrite a deeper backwards cursor or
      // re-enable an already-exhausted archive, or switching a deeply-read
      // channel away and back would redownload every loaded page and reset
      // exhaustion.
      if (!request.isLatest || channel.mamCursor === null) {
        channel.mamCursor = message.object.first ?? null;
        channel.mamExhausted = message.object.complete !== false;
      }
      // Older messages may still be in the cache even when MAM is exhausted.
      channel.hasOlderMessages = !channel.cacheExhausted || !channel.mamExhausted;
    }

    request.resolve({
      added: channel.sortedMessages.length - request.lengthBefore,
      hasMore: channel.hasOlderMessages
    });
  }

  createUserChannel (account, name) {
    const channel = this.getServiceForSockethubPlatform(account.protocol)
                        .createUserChannel(account, name);

    this.channels.push(channel);
    return channel;
  }

  async removeChannel (channel) {
    this.leaveChannel(channel);
    const channelIndex = this.channels.indexOf(channel);
    if (channelIndex > -1) {
      this.channels.splice(channelIndex, 1);
    }
    if (!channel.isUserChannel) {
      await this.storage.removeChannel(channel);
    }
    return;
  }

  async removeAccount (account) {
    const channels = this.channels.filter(ch => ch.account === account);
    console.debug(`Removing ${channels.length} channels before removing account:`, channels);
    for (const channel of channels) {
      await this.removeChannel(channel);
    }

    const accountIndex = this.accounts.indexOf(account);
    if (accountIndex > -1) {
      this.accounts.splice(accountIndex, 1);
    }
    await this.storage.removeAccount(account);
    return;
  }

  getServiceForSockethubPlatform (protocol) {
    return this[protocol.toLowerCase()];
  }

  /**
   * Handles incoming Sockethub messages:
   * - Attendance list for channel
   * - Another user joined or left a channel
   * - Received a channel message (normal or me/action)
   * - A channel topic was updated
   * - The username/address changed
   * @private
   */
  handleSockethubMessage (message) {
    const platform = this.sockethub.platformForMessage(message);
    if (!platform) {
      console.warn('Could not determine platform for message', message);
      return;
    }
    this.log(`${platform}_message`, 'SH message', message);

    if (message.actor.type === 'service') {
      this.log(`${platform}_message`, 'skipping service message');
      return;
    }

    switch (message.type) {
      case 'connect':
        // The platform announces a reconnection here (the initial connect is
        // reported via the connect job callback), so re-join rooms and sync.
        if (platform === 'xmpp' && message.object?.status === 'online') {
          this.handleXmppReconnect();
        }
        break;
      case 'query':
        switch (message.object?.type) {
          case 'attendance':
            this.updateChannelUserList(message);
            break;
          case 'room-info':
            this.updateChannelRoomInfo(message);
            break;
          case 'mam':
            this.handleHistoryCompletion(message);
            break;
          case 'displayed':
            this.handleDisplayedCatchUp(message);
            break;
          case 'server-info':
            this.handleServerInfo(message);
            break;
        }
        break;
      case 'room-info':
        this.updateChannelRoomInfo(message);
        break;
      case 'join':
        this.addUserToChannelUserList(message);
        break;
      case 'leave':
        this.removeUserFromChannelUserList(message);
        break;
      case 'send':
        switch (message.object.type) {
          case 'message':
          case 'me':
            this.getServiceForSockethubPlatform(platform)
                .addMessageToChannel(message);
            break;
        }
        break;
      case 'update':
        switch (message.object.type) {
          case 'topic':
            this.updateChannelTopic(message);
            break;
          case 'address':
            this.updateUsername(message);
            break;
          case 'presence':
            this.getServiceForSockethubPlatform(platform)
                .handlePresenceUpdate(message)
            break;
          case 'displayed':
            this.handleDisplayedUpdate(message);
            break;
          case 'error':
            console.warn('Received error update message', message.actor.id, message.object.content);
            break;
        }
        break;
    }
  }

  /**
   * Utility function for easier logging
   * @private
   */
  log () {
    this.logger.log(...arguments);
  }
}
