import assert from 'node:assert/strict';
import test from 'node:test';
import {
  crmOnlyInboxCutoff,
  fetchCoexistenceChatRows,
  fetchRowsInChunks,
  isOwnCoexistenceLinePhone,
  rowBelongsInCrmOnlyInbox,
  shouldHideCoexistenceThreadAsWhatsAppLead,
  wabaAccountMenuLabel,
} from './whatsappCoexistenceChats';

test('shows a My WhatsApp chat that has no CRM lead yet', () => {
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(0, true), false);
});

test('keeps a chat on My WhatsApp after it is linked to a CRM lead', () => {
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(1, true), false);
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(1, false), false);
});

test('CRM-only My WhatsApp hides chats that were already on the number before connect', () => {
  const cutoff = crmOnlyInboxCutoff('2026-12-29T08:00:00.000Z');
  assert.equal(rowBelongsInCrmOnlyInbox('2026-12-18T21:11:00.000Z', cutoff), false);
  assert.equal(rowBelongsInCrmOnlyInbox('2026-12-29T08:05:00.000Z', cutoff), true);
  assert.equal(rowBelongsInCrmOnlyInbox('2026-12-18T21:11:00.000Z', null), true);
});

test('labels an all-accounts dropdown row with the employee and number', () => {
  assert.equal(
    wabaAccountMenuLabel('Michael D.', '+972 54-765-2074', '+972 54-765-2074'),
    'Michael D. · +972 54-765-2074',
  );
  assert.equal(wabaAccountMenuLabel('', '+972 54-765-2074', '+972 54-765-2074'), '+972 54-765-2074');
});

test('treats the employee WABA display number as the line itself', () => {
  assert.equal(isOwnCoexistenceLinePhone('972547652074', ['+972 54-765-2074']), true);
  assert.equal(isOwnCoexistenceLinePhone('972507748544', ['+972 54-765-2074']), false);
});

test('pages through every stored chat instead of stopping at the first 400 rows', async () => {
  const pages = [
    Array.from({ length: 1000 }, (_, index) => ({ id: index + 1 })),
    Array.from({ length: 4 }, (_, index) => ({ id: 1001 + index })),
  ];
  let calls = 0;
  const client = {
    from() {
      return {
        select() {
          return {
            in() {
              return {
                order() {
                  return {
                    order() {
                      return {
                        async range() {
                          const data = pages[calls] || [];
                          calls += 1;
                          return { data, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  const result = await fetchCoexistenceChatRows<{ id: number }>(client, ['1530441876819445']);
  assert.equal(result.error, null);
  assert.equal(result.rows.length, 1004);
  assert.equal(calls, 2);
});

test('loads lead labels in chunks so a full inbox does not overflow the query', async () => {
  const ids = Array.from({ length: 151 }, (_, index) => `lead-${index}`);
  const seen: number[] = [];
  const rows = await fetchRowsInChunks(ids, async (chunk) => {
    seen.push(chunk.length);
    return { data: chunk.map((id) => ({ id })) };
  });
  assert.deepEqual(seen, [80, 71]);
  assert.equal(rows.length, 151);
});
