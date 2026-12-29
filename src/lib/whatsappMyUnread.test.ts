import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cloudApiLineIdsFromNumbers,
  cloudApiUnreadSinceFromNumbers,
  countUnreadOnCloudApiLines,
  formatWhatsAppUnreadBadge,
  isUnreadIncomingWhatsApp,
  markLocalMessagesRead,
  markWhatsAppMessagesRead,
  unreadIncomingWhatsAppCount,
  unreadIncomingWhatsAppIds,
} from './whatsappMyUnread';

test('only CRM-only Cloud API lines count toward My WhatsApp unread', () => {
  assert.deepEqual(
    cloudApiLineIdsFromNumbers([
      { phone_number_id: 'crm-1', connection_mode: 'cloud_api', status: 'connected' },
      { phone_number_id: 'phone-1', connection_mode: 'coexistence', status: 'connected' },
      { phone_number_id: 'pending:abc', connection_mode: 'cloud_api', status: 'pending' },
      { phone_number_id: 'crm-2', connection_mode: 'cloud_api', status: 'active' },
    ]),
    ['crm-1', 'crm-2'],
  );
});

test('header unread ignores CRM-only history from before the employee connected', () => {
  const since = cloudApiUnreadSinceFromNumbers([
    { phone_number_id: 'crm-1', connection_mode: 'cloud_api', status: 'connected', connected_at: '2026-12-29T08:00:00.000Z' },
    { phone_number_id: 'phone-1', connection_mode: 'coexistence', status: 'connected', connected_at: '2026-01-01T00:00:00.000Z' },
  ]);
  assert.equal(since, '2026-12-29T07:59:00.000Z');
});

test('treats inbound messages without is_read as unread', () => {
  assert.equal(isUnreadIncomingWhatsApp({ id: 1, direction: 'in', is_read: false }), true);
  assert.equal(isUnreadIncomingWhatsApp({ id: 2, direction: 'in', is_read: null }), true);
  assert.equal(isUnreadIncomingWhatsApp({ id: 3, direction: 'in' }), true);
  assert.equal(isUnreadIncomingWhatsApp({ id: 4, direction: 'in', is_read: true }), false);
  assert.equal(isUnreadIncomingWhatsApp({ id: 5, direction: 'out', is_read: false }), false);
});

test('counts and lists unread inbound ids for a contact thread', () => {
  const rows = [
    { id: 1, direction: 'in', is_read: false },
    { id: 2, direction: 'out', is_read: false },
    { id: 3, direction: 'in', is_read: true },
    { id: 1, direction: 'in', is_read: false },
  ];
  assert.equal(unreadIncomingWhatsAppCount(rows), 2);
  assert.deepEqual(unreadIncomingWhatsAppIds(rows), [1]);
});

test('formats header badges with a 99+ cap', () => {
  assert.equal(formatWhatsAppUnreadBadge(0), '');
  assert.equal(formatWhatsAppUnreadBadge(7), '7');
  assert.equal(formatWhatsAppUnreadBadge(99), '99');
  assert.equal(formatWhatsAppUnreadBadge(100), '99+');
});

test('clears unread locally as soon as a contact row is opened', () => {
  const next = markLocalMessagesRead(
    [
      { id: 1, is_read: false },
      { id: 2, is_read: false },
    ],
    [1],
  );
  assert.equal(next[0].is_read, true);
  assert.equal(next[1].is_read, false);
});

test('counts unread inbound on CRM-only line ids', async () => {
  let selected: string | null = null;
  let countedExact = false;
  let direction: string | null = null;
  let lineIds: string[] | null = null;
  let unreadFilter: unknown[] | null = null;
  const client = {
    from(table: string) {
      assert.equal(table, 'whatsapp_messages');
      return {
        select(columns: string, options: { count?: string; head?: boolean }) {
          selected = columns;
          countedExact = options?.count === 'exact' && options?.head === true;
          return {
            eq(column: string, value: string) {
              direction = `${column}=${value}`;
              return {
                in(column: string, values: string[]) {
                  lineIds = [column, ...values];
                  return {
                    async not(column: string, op: string, value: unknown) {
                      unreadFilter = [column, op, value];
                      return { count: 4, error: null };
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

  const count = await countUnreadOnCloudApiLines(client, ['crm-1', 'crm-1']);
  assert.equal(count, 4);
  assert.equal(selected, 'id');
  assert.equal(countedExact, true);
  assert.equal(direction, 'direction=in');
  assert.deepEqual(lineIds, ['business_phone_number_id', 'crm-1']);
  assert.deepEqual(unreadFilter, ['is_read', 'is', true]);
});

test('marks clicked inbound messages as read without touching outbound', async () => {
  const updates: Record<string, unknown>[] = [];
  const filters: unknown[] = [];
  const client = {
    from() {
      return {
        update(patch: Record<string, unknown>) {
          updates.push(patch);
          return {
            in(column: string, values: number[]) {
              filters.push(['in', column, values]);
              return {
                eq(column: string, value: string) {
                  filters.push(['eq', column, value]);
                  return {
                    async not(column: string, op: string, value: unknown) {
                      filters.push(['not', column, op, value]);
                      return { error: null };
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

  await markWhatsAppMessagesRead(client, [9, 9, 8], '2026-12-29T08:00:00.000Z');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].is_read, true);
  assert.equal(updates[0].read_at, '2026-12-29T08:00:00.000Z');
  assert.deepEqual(filters, [
    ['in', 'id', [9, 8]],
    ['eq', 'direction', 'in'],
    ['not', 'is_read', 'is', true],
  ]);
});
