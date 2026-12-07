const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { tryParseJsonObject } = require('./smartScanModelJson');

describe('tryParseJsonObject', () => {
  it('parses a complete classification payload', () => {
    const parsed = tryParseJsonObject(
      '{"documents":[{"pageStart":1,"pageEnd":33,"documentType":"Application"}],"splitUncertain":false}',
    );
    assert.equal(parsed.documents[0].documentType, 'Application');
    assert.equal(parsed.documents[0].pageEnd, 33);
  });

  it('recovers the first document from truncated JSON', () => {
    const parsed = tryParseJsonObject(
      '{"documents":[{"pageStart":1,"pageEnd":33,"documentType":"Application","title":"Einwilligungserklärung"},{"pageStart":7,"summary":"cut off',
    );
    assert.equal(parsed.documents.length, 1);
    assert.equal(parsed.documents[0].documentType, 'Application');
    assert.equal(parsed.splitUncertain, true);
  });

  it('returns null when there is no JSON object', () => {
    assert.equal(tryParseJsonObject('the model explained the form in prose'), null);
  });
});
