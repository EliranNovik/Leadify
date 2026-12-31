/**
 * Create or update a WizCloud customer account (כרטיס חשבון) from a lead's contacts.
 * Used by the manual Send to WizCloud action and automatically on successful pay
 * when the lead has no wizcloud_account_key yet. Does not use AUTOMATED_INVOICE —
 * that switch is only for tax invoices.
 */
const supabase = require('../config/supabase');
const { getWizcloudSessionToken, clearWizcloudSession } = require('./wizcloudInvoiceService');
const {
  pickAutoSyncContactIds,
  resolveCustomerAccountKey,
  validWizAccountKey,
} = require('../lib/wizcloudAccountPick');
const { normalizeWizcloudMainAccount } = require('../lib/wizcloudAccountTypes');

function sanitizeWizText(value) {
  return String(value || '')
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/׳/g, "'")
    .replace(/״/g, '"')
    .replace(/[־–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/₪/g, 'NIS')
    .replace(/€/g, 'EUR')
    .replace(/[^\u0000-\u00FF\u05D0-\u05EA]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(value, max) {
  const text = sanitizeWizText(value);
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

function parseLeadRef(leadId) {
  const raw = String(leadId || '').trim();
  if (!raw) return null;
  if (raw.startsWith('legacy_')) {
    const id = raw.slice('legacy_'.length);
    const numeric = Number(id);
    return { table: 'leads_lead', id: Number.isFinite(numeric) ? numeric : id, isLegacy: true };
  }
  return { table: 'leads', id: raw, isLegacy: false };
}

function firstContactValue(value) {
  if (!value) return '';
  const list = Array.isArray(value) ? value : [value];
  for (const item of list) {
    if (typeof item === 'string' && item.trim() && item.trim() !== '---') return item.trim();
    if (item && typeof item === 'object') {
      const found = item.email || item.phone || item.mobile || item.value || item.number || item.address;
      if (found && String(found).trim() && String(found).trim() !== '---') return String(found).trim();
    }
  }
  return '';
}

function addressText(address) {
  if (!address) return '';
  if (typeof address === 'string') return address === '---' ? '' : address;
  if (typeof address === 'object') {
    return [address.street, address.line1, address.address, address.city, address.zip]
      .filter((part) => part && String(part).trim() && String(part).trim() !== '---')
      .join(', ');
  }
  return '';
}

function accountKeyFromId(raw) {
  const compact = validWizAccountKey(raw);
  if (!compact) return { skip: 'missing_id' };
  const safe = sanitizeWizText(compact);
  if (!safe) return { skip: 'missing_id' };
  if (safe.length > 15) return { skip: 'id_longer_than_15' };
  return { key: safe };
}

function fieldOn(flags, key) {
  if (!flags || typeof flags !== 'object') return true;
  return flags[key] !== false;
}

function rowFromContact(contact, countryName, leadContext, flags, mainAccount) {
  const resolved = resolveCustomerAccountKey({
    idPassport: contact.id_passport,
    leadNumber: leadContext?.leadNumber,
    leadId: leadContext?.leadId,
    isLegacy: leadContext?.isLegacy,
  });
  const idResult = resolved.key ? accountKeyFromId(resolved.key) : { skip: resolved.skip || 'missing_id' };
  if (!idResult.key) return { skip: idResult.skip, name: contact.name || null };

  const name = clip(contact.name, 50);
  if (!name) return { skip: 'missing_name', name: null, accountKey: idResult.key };

  const phone = fieldOn(flags, 'phone')
    ? clip(contact.mobile || contact.phone || firstContactValue(contact.additional_phones), 30)
    : '';
  const email = fieldOn(flags, 'email')
    ? clip(contact.email || firstContactValue(contact.additional_emails), 50)
    : '';
  const address = fieldOn(flags, 'address') ? clip(addressText(contact.address), 50) : '';
  const country = fieldOn(flags, 'country') ? clip(countryName, 20) : '';
  const details = clip(leadContext?.leadNumber ? `Lead ${leadContext.leadNumber}` : '', 50);
  const taxFile = resolved.taxFile || '';

  const row = {
    AccountKey: idResult.key,
    FullName: name,
    MainAccount: normalizeWizcloudMainAccount(mainAccount),
  };
  if (address) row.Address = address;
  if (country) row.Country = country;
  if (phone) row.Phone = phone;
  if (email) row.Email = email;
  if (taxFile) row.TaxFileNum = taxFile;
  if (details) row.Details = details;
  return { row, accountKey: idResult.key, name };
}

async function loadLead(ref) {
  const { data, error } = await supabase
    .from(ref.table)
    .select('id, lead_number, name, email, phone, mobile')
    .eq('id', ref.id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function loadContacts(ref) {
  const column = ref.isLegacy ? 'lead_id' : 'newlead_id';
  const { data, error } = await supabase
    .from('lead_leadcontact')
    .select(`
      main,
      contact_id,
      leads_contact (
        id,
        name,
        mobile,
        phone,
        email,
        address,
        country_id,
        id_passport,
        additional_emails,
        additional_phones
      )
    `)
    .eq(column, ref.id);
  if (error) throw error;
  return data || [];
}

async function countryNames(ids) {
  const unique = [...new Set(ids.filter((id) => id != null))];
  if (!unique.length) return new Map();
  const { data, error } = await supabase.from('misc_country').select('id, name').in('id', unique);
  if (error) return new Map();
  return new Map((data || []).map((row) => [row.id, row.name]));
}

function isMainLink(link) {
  return link?.main === true || link?.main === 'true' || link?.main === 't' || link?.main === 1;
}

async function syncLeadToWizcloud(leadId, options = {}) {
  const requestedIds = Array.isArray(options.contactIds)
    ? options.contactIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
    : [];
  if (!requestedIds.length) {
    return { success: false, statusCode: 400, error: 'Choose at least one contact to send.' };
  }
  const requested = new Set(requestedIds);
  const fieldsById = options.fields && typeof options.fields === 'object' ? options.fields : {};
  const mainAccount = normalizeWizcloudMainAccount(options.mainAccount);

  const ref = parseLeadRef(leadId);
  if (!ref) return { success: false, statusCode: 400, error: 'Missing lead' };

  const lead = await loadLead(ref);
  if (!lead) return { success: false, statusCode: 404, error: 'Lead not found' };

  const links = await loadContacts(ref);
  const contacts = links
    .map((link) => {
      const raw = link.leads_contact;
      const contact = Array.isArray(raw) ? raw[0] : raw;
      return contact ? { ...contact, isMain: isMainLink(link) } : null;
    })
    .filter((contact) => contact && requested.has(Number(contact.id)));

  const countries = await countryNames(contacts.map((contact) => contact.country_id));
  const built = [];
  const skipped = [];
  const seen = new Set();

  for (const contact of contacts) {
    const flags = fieldsById[String(contact.id)] || fieldsById[contact.id];
    const result = rowFromContact(
      contact,
      countries.get(contact.country_id),
      { leadNumber: lead.lead_number, leadId: ref.id, isLegacy: ref.isLegacy },
      flags,
      mainAccount,
    );
    if (!result.row) {
      skipped.push({ name: result.name, reason: result.skip });
      continue;
    }
    if (seen.has(result.accountKey)) continue;
    seen.add(result.accountKey);
    built.push({ ...result, isMain: contact.isMain });
  }

  if (!built.length) {
    const missingName = skipped.length > 0 && skipped.every((item) => item.reason === 'missing_name');
    return {
      success: false,
      statusCode: 400,
      error: missingName
        ? 'Add a name on a contact before sending to WizCloud.'
        : 'Could not build a WizCloud account key for this lead.',
      skipped,
    };
  }

  const imported = await importAccountRows(built.map((item) => item.row));
  if (!imported.success) {
    if (imported.reason === 'missing_credentials') {
      return {
        success: false,
        statusCode: 503,
        error: 'WizCloud is not set up yet. Add the server, private key, and database name on the backend.',
        reason: 'missing_credentials',
        skipped,
      };
    }
    return {
      success: false,
      statusCode: 502,
      error: imported.error || 'WizCloud rejected the account',
      skipped,
    };
  }

  const main = built.find((item) => item.isMain) || built[0];
  const saved = await saveLeadAccountKey(ref, main.accountKey);

  return {
    success: true,
    accounts: built.map((item) => ({
      accountKey: item.accountKey,
      name: item.name,
      main: item.isMain,
    })),
    skipped,
    saved,
  };
}

function contactsFromLinks(links) {
  return (links || [])
    .map((link) => {
      const raw = link.leads_contact;
      const contact = Array.isArray(raw) ? raw[0] : raw;
      return contact ? { ...contact, isMain: isMainLink(link) } : null;
    })
    .filter(Boolean);
}

async function saveLeadAccountKey(ref, accountKey) {
  const { error } = await supabase
    .from(ref.table)
    .update({
      wizcloud_account_key: accountKey,
      wizcloud_account_synced_at: new Date().toISOString(),
    })
    .eq('id', ref.id);
  return !error;
}

async function importAccountRows(rows) {
  let session;
  try {
    session = await getWizcloudSessionToken();
  } catch (error) {
    if (error?.code === 'missing_credentials') {
      return { success: false, reason: 'missing_credentials', error: 'missing_credentials' };
    }
    throw error;
  }

  const response = await fetch(`https://${session.server}/IndexApi/importIndex`, {
    method: 'POST',
    headers: {
      Authorization: session.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      myindex: 'acc',
      insertnew: 'true',
      updexist: 'true',
      rows,
    }),
  });
  const rawText = await response.text();
  let payload = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = { errors: rawText.slice(0, 300) };
  }

  const statusCode = Number(payload?.statusCode ?? response.status);
  const errors = payload?.errors || payload?.status?.errors || payload?.status || null;
  const errorsOk = errors == null || errors === 'OK' || (typeof errors === 'object' && errors.errors === 'OK');
  if (!response.ok || (statusCode && statusCode !== 200) || (errors && !errorsOk)) {
    clearWizcloudSession();
    const message = typeof errors === 'string' ? errors : 'WizCloud rejected the account';
    console.error('[WizCloud] importIndex failed', {
      http: response.status,
      statusCode,
      errors,
      snippet: String(rawText || '').slice(0, 300),
    });
    return { success: false, reason: 'sync_failed', error: message };
  }
  return { success: true };
}

async function ensureLeadIdentityAccount(ref, lead, mainAccount) {
  const name = clip(lead?.name, 50);
  const resolved = resolveCustomerAccountKey({
    idPassport: '',
    leadNumber: lead?.lead_number,
    leadId: ref.id,
    isLegacy: ref.isLegacy,
  });
  const key = resolved.key ? accountKeyFromId(resolved.key).key : '';
  if (!key || !name) {
    return { accountKey: null, created: false, reason: name ? 'missing_id' : 'missing_name' };
  }

  const imported = await importAccountRows([
    {
      AccountKey: key,
      FullName: name,
      MainAccount: normalizeWizcloudMainAccount(mainAccount),
      Details: clip(lead?.lead_number ? `Lead ${lead.lead_number}` : '', 50) || undefined,
    },
  ]);
  if (!imported.success) {
    return {
      accountKey: null,
      created: false,
      reason: imported.reason || 'sync_failed',
      error: imported.error || null,
    };
  }
  await saveLeadAccountKey(ref, key);
  return { accountKey: key, created: true };
}

/**
 * Create the WizCloud customer card if this lead does not already have an account key.
 * Passport is optional — AccountKey falls back to lead_number / legacy id.
 */
async function ensureLeadWizcloudAccount(options = {}) {
  const leadId = options.leadId;
  const isLegacy = Boolean(options.isLegacy);
  if (leadId == null || leadId === '') {
    return { accountKey: null, created: false, reason: 'missing_lead' };
  }

  const apiId =
    isLegacy && !String(leadId).startsWith('legacy_') ? `legacy_${leadId}` : leadId;
  const ref = parseLeadRef(apiId);
  if (!ref) return { accountKey: null, created: false, reason: 'missing_lead' };

  const { data: lead, error } = await supabase
    .from(ref.table)
    .select('id, name, lead_number, wizcloud_account_key')
    .eq('id', ref.id)
    .maybeSingle();
  if (error) return { accountKey: null, created: false, reason: error.message };
  if (!lead) return { accountKey: null, created: false, reason: 'missing_lead' };

  const existing = accountKeyFromId(lead.wizcloud_account_key);
  if (existing.key) {
    return { accountKey: existing.key, created: false };
  }

  let contacts;
  try {
    contacts = contactsFromLinks(await loadContacts(ref));
  } catch (loadError) {
    return { accountKey: null, created: false, reason: loadError?.message || 'missing_contacts' };
  }

  const contactIds = pickAutoSyncContactIds(contacts, options.preferredContactId);
  if (!contactIds.length) {
    return ensureLeadIdentityAccount(ref, lead, options.mainAccount);
  }

  const result = await syncLeadToWizcloud(apiId, {
    contactIds,
    mainAccount: options.mainAccount,
  });
  if (!result.success) {
    console.warn('[WizCloud] Contact account sync failed, falling back to lead identity', {
      leadId: ref.id,
      reason: result.reason || 'sync_failed',
      error: result.error || null,
    });
    return ensureLeadIdentityAccount(ref, lead, options.mainAccount);
  }

  const accounts = result.accounts || [];
  const main = accounts.find((item) => item.main) || accounts[0];
  return {
    accountKey: main?.accountKey || null,
    created: true,
  };
}

module.exports = { syncLeadToWizcloud, ensureLeadWizcloudAccount, pickAutoSyncContactIds };
