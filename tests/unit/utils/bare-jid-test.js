import { module, test } from 'qunit';
import bareJid from 'hyperchannel/utils/bare-jid';

module('Unit | Utility | bare jid', function () {
  test('it strips an XMPP resource suffix', function (assert) {
    assert.strictEqual(bareJid('user@example.org/phone'), 'user@example.org');
  });

  test('it keeps the input when there is no resource', function (assert) {
    assert.strictEqual(bareJid('user@example.org'), 'user@example.org');
  });

  test('it handles nicknames and empty input', function (assert) {
    assert.strictEqual(bareJid('walter'), 'walter');
    assert.strictEqual(bareJid(null), '');
    assert.strictEqual(bareJid(undefined), '');
  });
});
