export type WhatsAppBusinessLine = {
  phoneNumberId: string;
  display: string;
  test: boolean;
  employeeName?: string | null;
};

/** The company WhatsApp line. Messages saved before per-number tagging use this number. */
export const COMPANY_WHATSAPP_LINE: WhatsAppBusinessLine = {
  phoneNumberId: '601524413037232',
  display: '+972 55-278-0162',
  test: false,
};

const TEST_WHATSAPP_LINES: WhatsAppBusinessLine[] = [
  { phoneNumberId: '601141436409556', display: '+1 555-172-4236', test: true },
  { phoneNumberId: '305733782628447', display: '+1 555-606-1500', test: true },
];

export function mergeWhatsAppBusinessLines(
  rows: Array<{
    phone_number_id?: string | null;
    display_phone_number?: string | null;
    status?: string | null;
    employee_name?: string | null;
  }>,
): WhatsAppBusinessLine[] {
  const byId = new Map<string, WhatsAppBusinessLine>();
  for (const line of [COMPANY_WHATSAPP_LINE, ...TEST_WHATSAPP_LINES]) {
    byId.set(line.phoneNumberId, line);
  }
  for (const row of rows) {
    const id = String(row.phone_number_id || '').trim();
    if (!id) continue;
    const existing = byId.get(id);
    byId.set(id, {
      phoneNumberId: id,
      display: row.display_phone_number || existing?.display || id,
      test: String(row.status || '').toLowerCase() === 'test' || existing?.test === true,
      employeeName: row.employee_name || existing?.employeeName || null,
    });
  }
  return Array.from(byId.values());
}

/** Free text is sent from the company line. A blank id is that line (messages saved before per-number tagging). */
export function isCompanyWhatsAppBusinessNumber(businessPhoneNumberId: string | null | undefined): boolean {
  const id = String(businessPhoneNumberId || '').trim();
  return !id || id === COMPANY_WHATSAPP_LINE.phoneNumberId;
}

/** Latest customer reply on the company line. Replies to another number do not open its 24-hour window. */
export function latestIncomingOnCompanyLine<T extends {
  direction?: string | null;
  business_phone_number_id?: string | null;
  sent_at?: string | null;
}>(messages: T[]): T | undefined {
  let latest: T | undefined;
  let latestMs = -Infinity;
  for (const message of messages) {
    if (message.direction !== 'in') continue;
    if (!isCompanyWhatsAppBusinessNumber(message.business_phone_number_id)) continue;
    const ms = new Date(message.sent_at || 0).getTime();
    if (!Number.isFinite(ms) || ms < latestMs) continue;
    latest = message;
    latestMs = ms;
  }
  return latest;
}

export function whatsAppLineForMessage(
  businessPhoneNumberId: string | null | undefined,
  lines: WhatsAppBusinessLine[],
): WhatsAppBusinessLine {
  const id = String(businessPhoneNumberId || '').trim();
  if (!id) return COMPANY_WHATSAPP_LINE;
  return lines.find((line) => line.phoneNumberId === id) || {
    phoneNumberId: id,
    display: id,
    test: false,
  };
}
