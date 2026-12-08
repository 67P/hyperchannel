import Service, { service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { isEmpty } from '@ember/utils';
import RemoteStorage from 'remotestoragejs';
import Kosmos from '@kosmos/remotestorage-module-kosmos';
import ChatMessages from 'remotestorage-module-chat-messages';
import {
  serviceForChannel,
  moduleChannelName,
  moduleChannelType,
  channelMessageFromChatMessage
} from 'hyperchannel/utils/chat-message-mapping';
// import config from 'hyperchannel/config/environment';

export default class RemotestorageService extends Service {

  @service logger;

  @tracked rsReady = false;

  constructor () {
    super(...arguments);

    this.rs = new RemoteStorage({modules: [Kosmos, ChatMessages]});
    this.rs.access.claim('kosmos', 'rw');
    this.rs.access.claim('chat-messages', 'rw');
    this.rs.caching.enable('/kosmos/');
    this.rs.caching.enable('/chat-messages/');
  }

  async ensureReadiness () {
    return new Promise(resolve => {
      if (this.rsReady) { resolve(); }
      else { this.rs.on('ready', () => resolve()); }
    });
  }

  /**
   * The chat-messages data module (exposed by remoteStorage.js camelized from
   * `chat-messages`).
   */
  get chatMessages () {
    return this.rs.chatMessages;
  }

  saveAccount (account) {
    return this.rs.kosmos.accounts.storeConfig(account.serialize())
      .then(() => this.log('storage', `saved account ${account.id}`))
      .catch(err => console.error('saving account failed:', err));
  }

  removeAccount (account) {
    return this.rs.kosmos.accounts.remove(account.id)
      .then(() => this.log('storage', `removed account ${account.id}`));
  }

  saveChannel (channel) {
    return this.rs.kosmos.channels.store(channel.serialize())
      .then(() => this.log('storage', `saved channel ${channel.id}`))
      .catch(err => console.error('saving channel failed:', err));
  }

  removeChannel (channel) {
    return this.rs.kosmos.channels.remove(channel.account.id, channel.id)
      .then(() => this.log('storage', `removed channel ${channel.id}`))
      .catch(err => console.error('removing channel failed:', err));
  }

  /**
   * Build the private chat-messages module channel for a Hyperchannel channel.
   * @private
   */
  chatChannelFor (channel) {
    return new this.chatMessages.Channel({
      service: serviceForChannel(channel),
      name: moduleChannelName(channel),
      type: moduleChannelType(channel)
    });
  }

  /**
   * Read cached messages for a channel, mapped to Hyperchannel Message models.
   * Best-effort: returns [] when the cache is unavailable (e.g. RS offline).
   *
   * @param {Channel} channel
   * @param {Object} [options] - chat-messages `getMessages` options (limit/since/until)
   * @returns {Promise<Message[]>}
   * @public
   */
  async getCachedMessages (channel, options = {}) {
    try {
      const chatMessages = await this.chatChannelFor(channel).getMessages(options);
      return chatMessages.map(channelMessageFromChatMessage);
    } catch (err) {
      this.log('storage', `failed to read cached messages for ${channel.id}`, err);
      return [];
    }
  }

  /**
   * Read the channel meta document (oldest/newest archive dates), or null.
   * @public
   */
  async getCachedMeta (channel) {
    try {
      return await this.chatChannelFor(channel).getMeta();
    } catch (err) {
      this.log('storage', `failed to read cached meta for ${channel.id}`, err);
      return null;
    }
  }

  /**
   * Read the persisted displayed (read-state) pointer for a channel, mapped to
   * `{ id, timestamp }`, or null when unset/unavailable.
   * @public
   */
  async getDisplayed (channel) {
    try {
      const displayed = await this.chatChannelFor(channel).getDisplayed();
      if (isEmpty(displayed) || isEmpty(displayed.id)) { return null; }
      return { id: displayed.id, timestamp: displayed.timestamp };
    } catch (err) {
      this.log('storage', `failed to read displayed state for ${channel.id}`, err);
      return null;
    }
  }

  /**
   * Persist a channel's displayed (read-state) pointer. Best-effort. Only
   * resolved pointers (with a timestamp) are stored.
   * @public
   */
  async setDisplayed (channel, pointer) {
    if (isEmpty(pointer?.id) || typeof pointer.timestamp !== 'number') { return; }
    try {
      await this.chatChannelFor(channel).setDisplayed({
        id: pointer.id,
        timestamp: pointer.timestamp
      });
    } catch (err) {
      this.log('storage', `failed to save displayed state for ${channel.id}`, err);
    }
  }

  /**
   * Persist chat messages (canonical chat-messages shape) into the private
   * cache, grouped by UTC day. Best-effort: failures are logged, not thrown.
   *
   * @param {Channel} channel
   * @param {Array<Object>} chatMessages
   * @public
   */
  async cacheChatMessages (channel, chatMessages) {
    const messages = (chatMessages ?? []).filter(m => m && !isEmpty(m.text));
    if (isEmpty(messages)) { return; }

    try {
      const chatChannel = this.chatChannelFor(channel);

      const byDay = new Map();
      for (const message of messages) {
        const date = new Date(message.timestamp);
        const dayId = date.toISOString().slice(0, 10);
        if (!byDay.has(dayId)) {
          byDay.set(dayId, { date: new Date(`${dayId}T00:00:00.000Z`), messages: [] });
        }
        byDay.get(dayId).messages.push(message);
      }

      for (const { date, messages: dayMessages } of byDay.values()) {
        await chatChannel.openArchive(date).addMessages(dayMessages);
      }
    } catch (err) {
      this.log('storage', `failed to cache messages for ${channel.id}`, err);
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
