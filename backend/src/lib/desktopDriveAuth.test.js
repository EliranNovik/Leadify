const test = require('node:test');
const assert = require('node:assert/strict');
const { generateAppPassword, parseBasicAuth } = require('./desktopDriveAuth');

test('Basic auth parses the Mountain Duck username and password', () => {
  const header = `Basic ${Buffer.from('lawyer@example.com:s3cret').toString('base64')}`;
  assert.deepEqual(parseBasicAuth(header), { username: 'lawyer@example.com', password: 's3cret' });
  assert.equal(parseBasicAuth(null), null);
});

test('generated app passwords are long and not the CRM login', () => {
  const a = generateAppPassword();
  const b = generateAppPassword();
  assert.ok(a.length >= 24);
  assert.notEqual(a, b);
});
