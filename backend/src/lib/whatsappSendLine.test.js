'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isCompanySendLine, graphMessagesUrl, graphMediaUrl, customerWindowOrFilter } = require('./whatsappSendLine');

test('treats empty or company phone id as the company send line', () => {
  assert.equal(isCompanySendLine('', '601524413037232'), true);
  assert.equal(isCompanySendLine('601524413037232', '601524413037232'), true);
  assert.equal(isCompanySendLine('109876543210987', '601524413037232'), false);
});

test('builds Graph messages URL for the sending phone number id', () => {
  assert.equal(
    graphMessagesUrl('https://graph.facebook.com/v19.0', '109876543210987'),
    'https://graph.facebook.com/v19.0/109876543210987/messages',
  );
  assert.equal(
    graphMediaUrl('https://graph.facebook.com/v19.0', '109876543210987'),
    'https://graph.facebook.com/v19.0/109876543210987/media',
  );
});

test('uses an exact business line filter for CRM-only employee numbers', () => {
  assert.equal(
    customerWindowOrFilter('109876543210987', '601524413037232'),
    null,
  );
  assert.equal(
    customerWindowOrFilter('601524413037232', '601524413037232'),
    'business_phone_number_id.is.null,business_phone_number_id.eq.601524413037232',
  );
});
