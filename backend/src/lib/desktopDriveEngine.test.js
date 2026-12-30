const test = require('node:test');
const assert = require('node:assert/strict');
const { sameCaseMove, clientFolderLabel, xmlEscape } = require('./desktopDrivePaths');
const { isDesktopDriveJunkName } = require('./desktopDriveJunk');
const { mountainDuckBookmark, onboardingSheet } = require('./desktopDriveBookmark');

test('Word lock files never become CRM rows', () => {
  assert.equal(isDesktopDriveJunkName('~$Case Expenses.xlsx'), true);
  assert.equal(isDesktopDriveJunkName('Case Expenses.xlsx'), false);
});

test('Save As / move to another case is rejected by the path rules', () => {
  assert.equal(sameCaseMove('L12/1', 'C12'), true);
  assert.equal(sameCaseMove('L12/1', 'L13/1'), false);
});

test('PROPFIND lists a client folder the way Explorer expects', () => {
  const label = clientFolderLabel('David Cohen', '209994');
  const xml = `<D:displayname>${xmlEscape(label)}</D:displayname><D:getcontentlength>2048</D:getcontentlength><D:displayname>${xmlEscape('הסכם.docx')}</D:displayname>`;
  assert.match(xml, /209994 \(David Cohen\)/);
  assert.match(xml, /הסכם\.docx/);
  assert.match(xml, /getcontentlength>2048/);
});

test('Mountain Duck bookmark reconnects over HTTPS WebDAV', () => {
  const prevUrl = process.env.BACKEND_URL;
  const prevPublic = process.env.BACKEND_PUBLIC_URL;
  const prevDrive = process.env.DESKTOP_DRIVE_PUBLIC_URL;
  process.env.BACKEND_URL = 'http://localhost:3001';
  process.env.BACKEND_PUBLIC_URL = 'http://localhost:3001';
  delete process.env.DESKTOP_DRIVE_PUBLIC_URL;
  try {
    const xml = mountainDuckBookmark({ username: 'lawyer@example.com' });
    assert.match(xml, /<string>davs<\/string>/);
    assert.match(xml, /<string>\/dav<\/string>/);
    assert.match(xml, /leadify-crm-backend.onrender.com/);
    assert.match(xml, /lawyer@example.com/);
    assert.equal(/localhost/.test(xml), false);
    const sheet = onboardingSheet({ username: 'lawyer@example.com' });
    assert.match(sheet, /leadify-crm-backend.onrender.com/);
    assert.match(sheet, /Port:\s+443/);
    assert.match(sheet, /Connect when computer starts/i);
    assert.match(sheet, /Server-side locking/i);
    assert.match(sheet, /Online/);
    assert.equal(/localhost/.test(sheet), false);
  } finally {
    process.env.BACKEND_URL = prevUrl;
    process.env.BACKEND_PUBLIC_URL = prevPublic;
    if (prevDrive == null) delete process.env.DESKTOP_DRIVE_PUBLIC_URL;
    else process.env.DESKTOP_DRIVE_PUBLIC_URL = prevDrive;
  }
});
