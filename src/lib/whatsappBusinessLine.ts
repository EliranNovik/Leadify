export type WhatsAppBusinessLine = {
  phoneNumberId: string;
  display: string;
  test: boolean;
  employeeName?: string | null;
  employeeId?: number | null;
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
    employee_id?: number | string | null;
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
    const employeeId = row.employee_id == null || row.employee_id === '' ? NaN : Number(row.employee_id);
    byId.set(id, {
      phoneNumberId: id,
      display: row.display_phone_number || existing?.display || id,
      test: String(row.status || '').toLowerCase() === 'test' || existing?.test === true,
      employeeName: row.employee_name || existing?.employeeName || null,
      employeeId: Number.isFinite(employeeId) ? employeeId : existing?.employeeId || null,
    });
  }
  return Array.from(byId.values());
}

/** History echoes from a connected employee number are stored as this generic sender. */
export function isGenericWhatsAppBusinessSender(name: string | null | undefined): boolean {
  return String(name || '').trim().toLowerCase() === 'whatsapp business';
}

/** Employee connected to the number that sent a coexistence message. */
export function coexistenceEmployeeForOutgoingMessage(
  message: { sender_name?: string | null; business_phone_number_id?: string | null },
  lines: WhatsAppBusinessLine[],
): { name: string; employeeId: number | null } | null {
  if (!isGenericWhatsAppBusinessSender(message.sender_name)) return null;
  const line = whatsAppLineForMessage(message.business_phone_number_id, lines);
  if (!line.employeeName && line.employeeId == null) return null;
  return {
    name: String(line.employeeName || '').trim(),
    employeeId: line.employeeId ?? null,
  };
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

export function formatWhatsAppLineDisplay(display: string | null | undefined, phoneNumberId?: string | null): string {
  const raw = String(display || '').trim();
  const id = String(phoneNumberId || '').trim();
  if (!raw || (id && raw === id)) return '';
  if (/[\s-]/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  if (id && digits === id) return '';
  if (digits.length >= 14) return '';
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 12 && digits.startsWith('972')) {
    return `+972 ${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
  }
  if (digits.length === 12 && digits.startsWith('44')) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  return digits ? `+${digits}` : raw;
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
