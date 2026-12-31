/**
 * WizCloud customer AccountKey for a lead.
 * Prefer a contact passport/ID (≤15 chars). If missing, use the CRM lead number
 * (new leads) or a compact legacy id — never the 36-char UUID.
 */

function compactWizAccountKey(raw) {
  const compact = String(raw || '')
    .replace(/[\s-]/g, '')
    .replace(/[^A-Za-z0-9]/g, '');
  if (!compact || compact === '---') return '';
  return compact;
}

function validWizAccountKey(raw) {
  const compact = compactWizAccountKey(raw);
  if (!compact || compact.length > 15) return '';
  return compact;
}

function passportAccountKey(idPassport) {
  return validWizAccountKey(idPassport);
}

function fallbackLeadAccountKey({ leadNumber, leadId, isLegacy } = {}) {
  const fromNumber = validWizAccountKey(leadNumber);
  if (fromNumber) return fromNumber;

  if (isLegacy) {
    const numeric = String(leadId ?? '').replace(/^legacy_/i, '');
    if (/^\d+$/.test(numeric)) {
      return validWizAccountKey(`G${numeric}`.slice(0, 15));
    }
  }

  const uuid = String(leadId || '').replace(/-/g, '');
  if (/^[0-9a-fA-F]{16,}$/.test(uuid)) {
    return validWizAccountKey(`N${uuid.slice(0, 14)}`);
  }
  return '';
}

function resolveCustomerAccountKey({ idPassport, leadNumber, leadId, isLegacy } = {}) {
  const fromPassport = passportAccountKey(idPassport);
  if (fromPassport) {
    return {
      key: fromPassport,
      source: 'passport',
      taxFile: /^\d{1,9}$/.test(fromPassport) ? fromPassport : '',
    };
  }
  const fallback = fallbackLeadAccountKey({ leadNumber, leadId, isLegacy });
  if (fallback) {
    return { key: fallback, source: 'lead', taxFile: '' };
  }
  return { key: '', source: null, skip: 'missing_id' };
}

function contactHasAccountKey(contact) {
  return Boolean(passportAccountKey(contact?.id_passport));
}

function contactHasSendName(contact) {
  const name = String(contact?.name || '').trim();
  return Boolean(name && name !== '---');
}

/**
 * One contact to create on pay: the payment-row contact if it has a name,
 * otherwise the main contact, otherwise the first named contact.
 * Passport is optional — AccountKey falls back to the CRM lead id.
 */
function pickAutoSyncContactIds(contacts, preferredContactId) {
  const list = Array.isArray(contacts) ? contacts : [];
  const named = list.filter(contactHasSendName);
  if (!named.length) return [];
  if (preferredContactId != null && preferredContactId !== '') {
    const preferred = named.find((contact) => Number(contact.id) === Number(preferredContactId));
    if (preferred) return [preferred.id];
  }
  const main = named.find((contact) => contact.isMain);
  if (main) return [main.id];
  return [named[0].id];
}

module.exports = {
  compactWizAccountKey,
  validWizAccountKey,
  passportAccountKey,
  fallbackLeadAccountKey,
  resolveCustomerAccountKey,
  contactHasAccountKey,
  contactHasSendName,
  pickAutoSyncContactIds,
};
