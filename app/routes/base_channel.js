import Route from '@ember/routing/route';
import { service } from '@ember/service';
import { action } from '@ember/object';
import domainFromId from 'hyperchannel/utils/domain-from-id';

export default class BaseChannelRoute extends Route {

  @service router;
  @service coms;
  @service localData;

  get userSettings () {
    return this.localData.stores.userSettings;
  }

  model (params) {
    const slug = params.slug;
    let channel = this.coms.channels.find(ch => ch.slug === slug);
    if (channel) return channel;

    const domain = domainFromId(slug);
    const randomChannelForDomain = domain && this.coms.channels.find(ch => ch.domain === domain);

    if (randomChannelForDomain) {
      channel = this.createChannelOrUserChannel(randomChannelForDomain.account, slug);
      return channel;
    } else {
      const firstChannel = this.coms.channels[0];
      if (firstChannel) {
        this.router.transitionTo('channel', firstChannel);
      } else {
        this.router.transitionTo('welcome');
      }
    }
  }

  setupController (controller) {
    super.setupController(...arguments);

    controller.focusMessageInput();
  }

  @action
  async didTransition () {
    const channel = this.modelFor(this.routeName);

    await this.userSettings.setItem('currentChannel', channel.slug);

    // Mark all other channels as inactive/invisible
    this.coms.channels.forEach(ch => ch.visible = false);

    // Mark channel as active/visible
    channel.visible = true;

    // Mark unread messages as read
    channel.unreadMessages = false;
    channel.unreadMentions = false;

    // Show cached history and (for XMPP) backfill the newest page from MAM.
    await this.coms.loadRecentHistory(channel);

    // Record (and publish) that the channel has been displayed (XEP-0490).
    this.coms.markDisplayed(channel);
  }

}
