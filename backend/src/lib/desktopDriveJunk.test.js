const test = require('node:test');
const assert = require('node:assert/strict');
const { isDesktopDriveJunkName } = require('./desktopDriveJunk');

test('ignores Word lock files, Finder and Explorer clutter', () => {
  assert.equal(isDesktopDriveJunkName('~$Legal Agreement.docx'), true);
  assert.equal(isDesktopDriveJunkName('/Clients/David/~$Passport.docx'), true);
  assert.equal(isDesktopDriveJunkName('.DS_Store'), true);
  assert.equal(isDesktopDriveJunkName('Thumbs.db'), true);
  assert.equal(isDesktopDriveJunkName('desktop.ini'), true);
  assert.equal(isDesktopDriveJunkName('._hidden'), true);
});

test('keeps real office documents', () => {
  assert.equal(isDesktopDriveJunkName('Legal Agreement.docx'), false);
  assert.equal(isDesktopDriveJunkName('Passport.pdf'), false);
  assert.equal(isDesktopDriveJunkName('הסכם.docx'), false);
  assert.equal(isDesktopDriveJunkName('Договор.xlsx'), false);
});
