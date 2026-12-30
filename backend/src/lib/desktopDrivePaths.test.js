const test = require('node:test');
const assert = require('node:assert/strict');
const {
  clientFolderLabel,
  parseClientFolderLabel,
  parseDestinationPath,
  sameCaseMove,
  spaceFromSegment,
  splitDavPath,
  xmlEscape,
} = require('./desktopDrivePaths');

test('client folders keep a readable name and encode slashes in the lead number', () => {
  const label = clientFolderLabel('David Cohen', 'L209994/3');
  assert.equal(label, 'L209994-3 (David Cohen)');
  assert.deepEqual(parseClientFolderLabel(label), { name: 'David Cohen', leadNumber: 'L209994/3' });
  assert.deepEqual(parseClientFolderLabel('David Cohen (L209994-3)'), {
    name: 'David Cohen',
    leadNumber: 'L209994/3',
  });
});

test('opening a client folder reads the lead number from the name without listing every case', () => {
  assert.deepEqual(parseClientFolderLabel('1300 (נבות אייל)'), {
    name: 'נבות אייל',
    leadNumber: '1300',
  });
  assert.deepEqual(parseClientFolderLabel('1742-5 (בעז בעל טכסא)'), {
    name: 'בעז בעל טכסא',
    leadNumber: '1742/5',
  });
});

test('Hebrew and Russian names survive as folder segments', () => {
  assert.equal(clientFolderLabel('דוד כהן', '209994'), '209994 (דוד כהן)');
  assert.equal(clientFolderLabel('Иван Петров', 'C12'), 'C12 (Иван Петров)');
  assert.equal(clientFolderLabel('', '1300'), '1300');
});

test('splits WebDAV paths including the /dav prefix', () => {
  assert.deepEqual(splitDavPath('/dav/Clients/David%20Cohen%20(L1)/Passport.pdf'), [
    'Clients',
    'David Cohen (L1)',
    'Passport.pdf',
  ]);
  assert.deepEqual(splitDavPath('/Clients'), ['Clients']);
});

test('Destination headers map back onto the virtual tree', () => {
  assert.deepEqual(
    parseDestinationPath('https://leadify-crm-backend.onrender.com/dav/Clients/A/file.docx'),
    ['Clients', 'A', 'file.docx'],
  );
});

test('cross-case MOVE is not a rename of the same lead', () => {
  assert.equal(sameCaseMove('L209994/3', '209994/3'), true);
  assert.equal(sameCaseMove('L209994/3', 'L209994/4'), false);
  assert.equal(spaceFromSegment('My space'), 'personal');
  assert.equal(xmlEscape('a < b & c'), 'a &lt; b &amp; c');
});
