import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatInboundRequestJson,
  inboundRequestSections,
  leadInboundRequestBody,
  leadSourcePageUrl,
} from './leadInboundRequest';

test('prefers inbound_request_body over utm_params', () => {
  const body = leadInboundRequestBody({
    inbound_request_body: { body: { name: 'Ada' } },
    utm_params: { lpurl: 'https://example.com' },
  });
  assert.deepEqual(body, { body: { name: 'Ada' } });
});

test('falls back to utm_params when inbound body is missing', () => {
  const body = leadInboundRequestBody({
    utm_params: { campaignid: '99' },
  });
  assert.deepEqual(body, { campaignid: '99' });
});

test('finds the landing page URL from lpurl, source_url, or facts', () => {
  assert.equal(
    leadSourcePageUrl({
      utm_params: { lpurl: 'https://jointlife.co.il/form?gclid=1' },
    }),
    'https://jointlife.co.il/form?gclid=1',
  );
  assert.equal(
    leadSourcePageUrl({ source_url: 'https://ads.example/landing' }),
    'https://ads.example/landing',
  );
  assert.equal(
    leadSourcePageUrl({ facts: 'Source URL: https://site.example/path\nCountry: IL' }),
    'https://site.example/path',
  );
});

test('pretty-prints stored JSON', () => {
  const text = formatInboundRequestJson({ name: 'Ada', source: 'google' });
  assert.match(text, /"name": "Ada"/);
});

test('lays out every nested request field in readable sections', () => {
  const sections = inboundRequestSections({
    received_at: '2026-12-13T12:00:00.000Z',
    method: 'POST',
    path: '/hook/catch',
    query: {},
    body: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+972500000000',
      lpurl: 'https://services.lawoffice.org.il/israel?utm_term=gov%20service',
      campaignid: '245138817019',
      keyword: 'german citizenship',
      field_data: [
        { name: 'full_name', values: ['Ada Lovelace'] },
        { name: 'city', values: ['Tel Aviv'] },
      ],
    },
  });
  const byTitle = Object.fromEntries(sections.map((section) => [section.title, section.fields]));
  assert.deepEqual(
    byTitle.Contact.map((field) => field.label),
    ['Name', 'Email', 'Phone'],
  );
  assert.equal(byTitle.Contact.filter((field) => field.label === 'Name').length, 1);
  assert.equal(byTitle.Campaign.find((field) => field.label === 'Campaign ID')?.value, '245138817019');
  assert.equal(byTitle.Campaign.find((field) => field.label === 'Keyword')?.value, 'german citizenship');
  assert.match(byTitle['Landing page'][0].value, /utm_term=gov service/);
  assert.equal(byTitle['Landing page'][0].href, 'https://services.lawoffice.org.il/israel?utm_term=gov%20service');
  assert.equal(byTitle['More details'].find((field) => field.label === 'City')?.value, 'Tel Aviv');
  assert.equal(byTitle['How it arrived'].find((field) => field.label === 'Method')?.value, 'POST');
  assert.ok(byTitle['How it arrived'].some((field) => field.label === 'Received' && field.value.includes('2026')));
});
