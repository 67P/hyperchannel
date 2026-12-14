/**
 * Returns the bare JID / base address of a chat id, dropping any resource
 * suffix after the first `/` (e.g. `user@example.org/phone` -> `user@example.org`).
 *
 * Used to key XMPP direct-message channels by peer rather than by session,
 * so the same conversation maps to one channel across resources and across
 * live messages, the remoteStorage cache, and MAM history.
 */
export default function bareJid (jid) {
  const str = String(jid ?? '');
  const slash = str.indexOf('/');
  return slash < 0 ? str : str.slice(0, slash);
}
