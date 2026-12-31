/**
 * WizCloud customer AccountKey for a lead.
 * Prefer a contact passport/ID (≤15 chars). If missing, use the CRM lead number
 * (new leads) or a compact legacy id — never the 36-char UUID.
 */

export function compactWizAccountKey(raw: unknown): string {
  const compact = String(raw || '')
    .replace(/[\s-]/g, '')
    .replace(/[^A-Za-z0-9]/g, '');
  if (!compact || compact === '---') return '';
  return compact;
}

export function validWizAccountKey(raw: unknown): string {
  const compact = compactWizAccountKey(raw);
  if (!compact || compact.length > 15) return '';
  return compact;
}

export function passportAccountKey(idPassport: unknown): string {
  return validWizAccountKey(idPassport);
}

export function fallbackLeadAccountKey(options: {
  leadNumber?: unknown;
  leadId?: unknown;
  isLegacy?: boolean;
} = {}): string {
  const fromNumber = validWizAccountKey(options.leadNumber);
  if (fromNumber) return fromNumber;

  if (options.isLegacy) {
    const numeric = String(options.leadId ?? '').replace(/^legacy_/i, '');
    if (/^\d+$/.test(numeric)) {
      return validWizAccountKey(`G${numeric}`.slice(0, 15));
    }
  }

  const uuid = String(options.leadId || '').replace(/-/g, '');
  if (/^[0-9a-fA-F]{16,}$/.test(uuid)) {
    return validWizAccountKey(`N${uuid.slice(0, 14)}`);
  }
  return '';
}

export function resolveCustomerAccountKey(options: {
  idPassport?: unknown;
  leadNumber?: unknown;
  leadId?: unknown;
  isLegacy?: boolean;
} = {}): { key: string; source: 'passport' | 'lead' | null; taxFile: string; skip?: string } {
  const fromPassport = passportAccountKey(options.idPassport);
  if (fromPassport) {
    return {
      key: fromPassport,
      source: 'passport',
      taxFile: /^\d{1,9}$/.test(fromPassport) ? fromPassport : '',
    };
  }
  const fallback = fallbackLeadAccountKey(options);
  if (fallback) {
    return { key: fallback, source: 'lead', taxFile: '' };
  }
  return { key: '', source: null, taxFile: '', skip: 'missing_id' };
}
