# Hyperchannel (alpha!)

**Hyperchannel** is the unhosted client application of the
[Kosmos](https://kosmos.org) Chat project. It is based on
[Ember.js](https://emberjs.com), connecting to IRC/XMPP/etc. via
[Sockethub](http://sockethub.org) (WebSockets + ActivityStreams), and
optionally syncing configuration and user data via
[remoteStorage](https://remotestorage.io) (Webfinger + OAuth + CORS + REST).

Hyperchannel is not yet ready for public use, but contributions are very
welcome. If you know JavaScript, and ideally even have experience with
Ember.js, it is easy to hack on any feature imaginable. Check the [GitHub
issues](https://github.com/67P/hyperchannel/issues) to find things you could
start implementing right away.

If you have any questions, please feel free to ask
[in one of our chatrooms](https://wiki.kosmos.org/Main_Page#Chat).

## Prerequisites

You will need the following things properly installed on your computer.

* [Git](https://git-scm.com/)
* [Node.js](https://nodejs.org/) (>= 22.22; Node 24 LTS recommended. The same
  requirement is declared in `package.json` under `engines.node`)
* [pnpm](https://pnpm.io/) (>= 11.22; the exact version is pinned in
  `package.json` via `packageManager`, and `corepack enable` picks it up
  automatically)
* [Ember CLI](https://cli.emberjs.com/release/)
* [Sockethub](http://sockethub.org/)
* [Google Chrome](https://google.com/chrome/)

## Installation

* `git clone git@github.com:67P/hyperchannel.git` this repository
* change into the new directory
* `corepack enable` (once, to provide the pinned pnpm version)
* `pnpm install`
* https://github.com/sockethub/sockethub/wiki/Installing-Sockethub

## Running / Development

* `pnpm start`
* Visit the app at [http://localhost:4200](http://localhost:4200).
* Visit your tests at [http://localhost:4200/tests](http://localhost:4200/tests).

### Accessing the dev server from another machine

The dev server listens on all interfaces, so it can be reached over a LAN or
VPN (e.g. Tailscale/ZeroTier) at `http://<dev-machine-address>:4200`.

Sockethub is used directly by the browser, so it must also be reachable from
the machine running the browser. Bind it to all interfaces by setting
`sockethub.host` to `0.0.0.0` in Sockethub's `sockethub.config.json` (and set
`public.host` to the address clients use), then start it as usual.

In development, Hyperchannel derives the Sockethub URL from the host serving
the app (`http://<same-host>:10550`), so no URL needs to be hardcoded for
remote access.

### Code Generators

Make use of the many generators for code, try `pnpm exec ember help generate` for more details

Caveat: when running the model generator, make sure to adjust the unit test to
not use moduleForModel, as we're not using Ember Data. See existing tests.

### Running Tests

* `pnpm test`
* `pnpm test:ember` (single test run)

### Linting

* `pnpm lint`
* `pnpm lint:fix`

### Building

* `pnpm build` (development)
* `pnpm build-prod` (production, into `release/`)

### Deploying

With push permission for the production Git repo:

* `pnpm run deploy`

## Message cache & history

Chat messages are stored per channel in the user's private remoteStorage
account using the [`chat-messages`](https://gitea.kosmos.org/kosmos/rs-module-chat-messages)
data module (one document per channel per day; protocol-agnostic, with
protocol extras kept as namespaced fields). Every incoming and outgoing
message is written there best-effort.

When a channel is opened, its cached history is shown immediately. For XMPP,
the newest page of server-side history is then fetched with
[XEP-0313 MAM](https://xmpp.org/extensions/xep-0313.html) (via Sockethub's
`query` verb with `object.type: "mam"`), and scrolling back pages through the
private cache first and then older MAM pages using the RSM `before` cursor.
Backfilled history is merged with — and deduplicated against — the live
messages, and never marks a channel unread. IRC rooms keep reading the public
Kosmos logs; IRC direct messages read the private cache.

### Read state

A channel's read position is stored per channel in the same private cache (the
`chat-messages` module's `displayed` document: the stanza-id of the last
displayed message plus its timestamp) and is synchronized across the user's
clients with [XEP-0490](https://xmpp.org/extensions/xep-0490.html) — the
displayed state is caught up on connect, published when a channel is displayed,
and applied from other clients' changes. Unread flags are recomputed from the
loaded messages against that pointer, so read state survives a relaunch.

Before joining an XMPP room, its metadata (disco#info) is fetched. If the room
advertises MAM (`urn:xmpp:mam:2`), the join requests no discussion history
(`<history maxchars="0"/>`) — the private cache and MAM backfill replace it,
which stops the room replaying already-read messages on every relaunch. The
same metadata fetch is the seam for a future join dialog (members-only and
password-protected rooms).

## Further Reading / Useful Links

* [ember.js](https://emberjs.com/)
* [ember-cli](https://cli.emberjs.com/release/)
* Development Browser Extensions
  * [ember inspector for chrome](https://chrome.google.com/webstore/detail/ember-inspector/bmdblncegkenkacieihfhpjfppoconhi)
  * [ember inspector for firefox](https://addons.mozilla.org/en-US/firefox/addon/ember-inspector/)

## House Rules

[Contributor Code of Conduct](http://contributor-covenant.org/version/1/2/0/) (TL;DR: Be excellent to each other.)
