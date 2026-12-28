import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchCoexistenceChatRows,
  fetchRowsInChunks,
  isOwnCoexistenceLinePhone,
  shouldHideCoexistenceThreadAsWhatsAppLead,
  wabaAccountMenuLabel,
} from './whatsappCoexistenceChats';

test('shows a My WhatsApp chat that has no CRM lead yet', () => {
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(0, true), false);
});

test('still hides a chat that only belongs to a new WhatsApp lead', () => {
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(1, true), true);
  assert.equal(shouldHideCoexistenceThreadAsWhatsAppLead(1, false), false);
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
