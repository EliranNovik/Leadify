const supabase = require('../config/supabase');
const {
  canonicalWhatsAppPhone,
  collectWhatsAppPhoneVariants,
  whatsAppPhoneLookupNeedle,
} = require('../lib/whatsappPhone');
const { phoneDigitsMatch } = require('../lib/whatsappIntakeCrmLink');
const { shouldAutoCreateLead, crmLinkHasLead, isProtectedStaffPhone } = require('../lib/whatsappCoexistenceAutoLead');
const {
  createLeadRow,
  languageFields,
} = require('./whatsappIntakeLeadService');
const { extractParenthesizedSourceCode } = require('../lib/whatsappInboundSourceCode');

const inFlight = new Map();
const recentLeadByPhone = new Map();
const RECENT_MS = 10 * 60 * 1000;
const COMPANY_WHATSAPP_DISPLAY_PHONE = '972552780162';
let protectedPhoneCache = { loadedAt: 0, phones: null, failed: false };

function addProtectedPhone(phones, value) {
  const canonical = canonicalWhatsAppPhone(value);
  if (canonical && canonical.length >= 10) phones.add(canonical);
}

async function loadProtectedStaffPhones() {
  if (Date.now() - protectedPhoneCache.loadedAt < 60 * 1000 && (protectedPhoneCache.phones || protectedPhoneCache.failed)) {
    return protectedPhoneCache;
  }
  const [wabaResult, employeeResult] = await Promise.all([
    supabase.from('whatsapp_coexistence_numbers').select('display_phone_number'),
    supabase.from('tenants_employee').select('phone, mobile'),
  ]);
  if (wabaResult.error || employeeResult.error) {
    console.warn(
      'WABA auto lead staff phone lookup failed:',
      wabaResult.error?.message || employeeResult.error?.message || 'unknown',
    );
    protectedPhoneCache = { loadedAt: Date.now(), phones: null, failed: true };
    return protectedPhoneCache;
  }
  const phones = new Set();
  addProtectedPhone(phones, COMPANY_WHATSAPP_DISPLAY_PHONE);
  for (const row of wabaResult.data || []) addProtectedPhone(phones, row.display_phone_number);
  for (const row of employeeResult.data || []) {
    addProtectedPhone(phones, row.phone);
    addProtectedPhone(phones, row.mobile);
  }
  protectedPhoneCache = { loadedAt: Date.now(), phones, failed: false };
  return protectedPhoneCache;
}

function cacheKey(phoneNumberId, phone) {
  return `${phoneNumberId}:${canonicalWhatsAppPhone(phone)}`;
}

function rememberLead(phoneNumberId, phone) {
  recentLeadByPhone.set(cacheKey(phoneNumberId, phone), Date.now());
}

function recentlyHasLead(phoneNumberId, phone) {
  const at = recentLeadByPhone.get(cacheKey(phoneNumberId, phone));
  return Boolean(at && Date.now() - at < RECENT_MS);
}

async function loadNumberSettings(phoneNumberId) {
  const id = String(phoneNumberId || '').trim();
  if (!id) return null;
  const { data, error } = await supabase
    .from('whatsapp_coexistence_numbers')
    .select('phone_number_id, display_phone_number, employee_id, auto_create_leads, status')
    .eq('phone_number_id', id)
    .maybeSingle();
  if (error) {
    if (/auto_create_leads|schema cache|does not exist/i.test(error.message || '')) return null;
    throw error;
  }
  return data || null;
}

async function lookupFailedOrLead(phone) {
  const canonical = canonicalWhatsAppPhone(phone);
  if (!canonical) return { lookupFailed: true, link: {} };

  const variants = collectWhatsAppPhoneVariants([canonical, phone]);
  const needle = whatsAppPhoneLookupNeedle(canonical);
  const leadSelect = 'id, phone, mobile';
  const contactSelect = 'id, phone, mobile, additional_phones, newlead_id, lead_leadcontact(lead_id, newlead_id)';

  const leadQueries = (table) => {
    const queries = [
      supabase.from(table).select(leadSelect).in('phone', variants),
      supabase.from(table).select(leadSelect).in('mobile', variants),
    ];
    if (needle) {
      queries.push(
        supabase.from(table).select(leadSelect).or(`phone.ilike.%${needle}%,mobile.ilike.%${needle}%`).limit(21),
      );
    }
    return queries;
  };

  const contactQueries = [
    supabase.from('leads_contact').select(contactSelect).in('phone', variants),
    supabase.from('leads_contact').select(contactSelect).in('mobile', variants),
  ];
  if (needle) {
    contactQueries.push(
      supabase.from('leads_contact').select(contactSelect).or(`phone.ilike.%${needle}%,mobile.ilike.%${needle}%`).limit(21),
    );
  }

  const [newLeadResults, legacyLeadResults, contactResults, messageResult] = await Promise.all([
    Promise.all(leadQueries('leads')),
    Promise.all(leadQueries('leads_lead')),
    Promise.all(contactQueries),
    supabase
      .from('whatsapp_messages')
      .select('lead_id, legacy_id, contact_id, phone_number')
      .in('phone_number', variants)
      .or('lead_id.not.is.null,legacy_id.not.is.null')
      .limit(5),
  ]);

  const allResults = [...newLeadResults, ...legacyLeadResults, ...contactResults, messageResult];
  if (allResults.some((result) => result.error)) {
    return { lookupFailed: true, link: {} };
  }
  if ([...newLeadResults, ...legacyLeadResults, ...contactResults].some((result) => (result.data || []).length >= 21)) {
    return { lookupFailed: true, link: {} };
  }

  const link = { leadId: null, legacyId: null, contactId: null };
  for (const row of newLeadResults.flatMap((result) => result.data || [])) {
    if (![row.phone, row.mobile].some((value) => phoneDigitsMatch(value, canonical))) continue;
    link.leadId = row.id;
    break;
  }
  for (const row of legacyLeadResults.flatMap((result) => result.data || [])) {
    if (![row.phone, row.mobile].some((value) => phoneDigitsMatch(value, canonical))) continue;
    link.legacyId = Number(row.id);
    break;
  }
  for (const contact of contactResults.flatMap((result) => result.data || [])) {
    const extra = [];
    const raw = contact.additional_phones;
    if (Array.isArray(raw)) extra.push(...raw);
    else if (raw) extra.push(...String(raw).split(/[,;|/]/));
    const phones = [contact.phone, contact.mobile, ...extra];
    if (!phones.some((value) => phoneDigitsMatch(value, canonical))) continue;
    link.contactId = Number(contact.id);
    const links = Array.isArray(contact.lead_leadcontact) ? contact.lead_leadcontact : [];
    const main = links.find((item) => item?.newlead_id || item?.lead_id != null) || null;
    if (!link.leadId && (main?.newlead_id || contact.newlead_id)) {
      link.leadId = main?.newlead_id || contact.newlead_id;
    }
    if (link.legacyId == null && main?.lead_id != null) link.legacyId = Number(main.lead_id);
  }
  for (const row of messageResult.data || []) {
    if (row.lead_id) link.leadId = link.leadId || row.lead_id;
    if (row.legacy_id != null) link.legacyId = link.legacyId ?? Number(row.legacy_id);
    if (row.contact_id != null && link.contactId == null) link.contactId = Number(row.contact_id);
  }

  return { lookupFailed: false, link };
}

async function loadRecentMessages(phone) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  if (!variants.length) return [];
  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('direction, message, caption, sender_name, sent_at, contact_id')
    .in('phone_number', variants)
    .order('sent_at', { ascending: false })
    .limit(40);
  if (error) throw error;
  return data || [];
}

async function resolveSource(messages) {
  const inbound = [...(messages || [])].reverse().find((row) => String(row?.direction || '') === 'in')
    || (messages || [])[0];
  const text = [inbound?.message, inbound?.caption].filter(Boolean).join('\n');
  const sourceCode = extractParenthesizedSourceCode(text);
  if (sourceCode == null) return { source: 'WhatsApp', sourceCode: null, sourceId: null };
  const { data, error } = await supabase
    .from('misc_leadsource')
    .select('id, name, active')
    .eq('code', sourceCode)
    .maybeSingle();
  if (error || !data || data.active === false) return { source: 'WhatsApp', sourceCode: null, sourceId: null };
  return { source: data.name || 'WhatsApp', sourceCode, sourceId: data.id };
}

async function employeeCreatedBy(employeeId) {
  if (!employeeId) return 'whatsapp-coexistence@system';
  const { data } = await supabase
    .from('users')
    .select('email')
    .eq('employee_id', employeeId)
    .limit(1)
    .maybeSingle();
  return String(data?.email || '').trim() || 'whatsapp-coexistence@system';
}

async function linkMessagesAndContact(phone, leadId, contactId) {
  const variants = collectWhatsAppPhoneVariants([phone]);
  if (variants.length) {
    const { error } = await supabase
      .from('whatsapp_messages')
      .update({ lead_id: leadId })
      .in('phone_number', variants)
      .is('lead_id', null)
      .is('legacy_id', null);
    if (error) throw error;
  }
  if (!contactId) return;
  await supabase.from('leads_contact').update({ newlead_id: leadId }).eq('id', contactId).is('newlead_id', null);
  const { data: existing } = await supabase
    .from('lead_leadcontact')
    .select('contact_id')
    .eq('contact_id', contactId)
    .eq('newlead_id', leadId)
    .limit(1);
  if (!(existing || []).length) {
    await supabase.from('lead_leadcontact').insert({
      contact_id: contactId,
      newlead_id: leadId,
      main: true,
    });
  }
}

async function createLeadForPhone({ phoneNumberId, phone, senderName }) {
  const settings = await loadNumberSettings(phoneNumberId);
  if (!settings || settings.status === 'pending' || !settings.auto_create_leads) {
    return { created: false, skipped: 'disabled' };
  }
  if (recentlyHasLead(phoneNumberId, phone)) {
    return { created: false, skipped: 'recent' };
  }

  const protectedPhones = await loadProtectedStaffPhones();
  if (protectedPhones.failed || !protectedPhones.phones) {
    return { created: false, skipped: 'staff_lookup_failed' };
  }
  if (isProtectedStaffPhone(phone, protectedPhones.phones)) {
    return { created: false, skipped: 'staff_phone' };
  }

  const { lookupFailed, link } = await lookupFailedOrLead(phone);
  if (!shouldAutoCreateLead({
    enabled: true,
    phone,
    ownPhone: settings.display_phone_number,
    link,
    lookupFailed,
    protectedPhones: protectedPhones.phones,
  })) {
    if (crmLinkHasLead(link)) rememberLead(phoneNumberId, phone);
    return { created: false, skipped: lookupFailed ? 'lookup_failed' : 'existing_lead' };
  }

  const again = await lookupFailedOrLead(phone);
  if (!shouldAutoCreateLead({
    enabled: true,
    phone,
    ownPhone: settings.display_phone_number,
    link: again.link,
    lookupFailed: again.lookupFailed,
    protectedPhones: protectedPhones.phones,
  })) {
    if (crmLinkHasLead(again.link)) rememberLead(phoneNumberId, phone);
    return { created: false, skipped: again.lookupFailed ? 'lookup_failed' : 'existing_lead' };
  }

  const messages = await loadRecentMessages(phone);
  const langs = languageFields(null, messages);
  const source = await resolveSource(messages);
  const inbound = messages.find((row) => String(row.direction || '') === 'in') || messages[0];
  const name = String(senderName || inbound?.sender_name || '').trim()
    || canonicalWhatsAppPhone(phone)
    || 'WhatsApp Lead';
  const createdBy = await employeeCreatedBy(settings.employee_id);
  const created = await createLeadRow({
    name,
    email: null,
    phone: canonicalWhatsAppPhone(phone),
    topic: 'WhatsApp Inquiry',
    language: langs.language,
    source: source.source,
    sourceCode: source.sourceCode,
    createdBy,
  });

  const patch = {
    language_id: langs.language_id,
    utm_params: {
      arrived_via_whatsapp: true,
      whatsapp_source_code: source.sourceCode,
      created_by_waba_auto_lead: true,
      waba_phone_number_id: phoneNumberId,
    },
  };
  if (source.sourceId) patch.source_id = source.sourceId;
  const { error: updateError } = await supabase.from('leads').update(patch).eq('id', created.id);
  if (updateError) console.warn('WABA auto lead enrich failed:', updateError.message);

  const contactId = again.link.contactId
    || messages.find((row) => row.contact_id != null)?.contact_id
    || null;
  await linkMessagesAndContact(phone, created.id, contactId);
  rememberLead(phoneNumberId, phone);
  console.log(`🆕 WABA auto-created lead ${created.lead_number || created.id} for ${phone}`);
  return { created: true, leadId: created.id, leadNumber: created.lead_number || null };
}

async function maybeAutoCreateLeadForCoexistenceChat(opts = {}) {
  const phoneNumberId = String(opts.phoneNumberId || '').trim();
  const phone = String(opts.phone || '').trim();
  if (!phoneNumberId || !phone) return { created: false, skipped: 'missing' };
  const key = cacheKey(phoneNumberId, phone);
  if (inFlight.has(key)) return inFlight.get(key);
  const job = createLeadForPhone({
    phoneNumberId,
    phone,
    senderName: opts.senderName,
  }).catch((error) => {
    console.warn('WABA auto lead failed:', error.message || error);
    return { created: false, skipped: 'error' };
  }).finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, job);
  return job;
}

async function scanNumberForAutoLeads(phoneNumberId) {
  const settings = await loadNumberSettings(phoneNumberId);
  if (!settings?.auto_create_leads) return { scanned: 0, created: 0 };

  const phones = new Map();
  let from = 0;
  const page = 1000;
  while (true) {
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select('phone_number, sender_name, direction')
      .eq('business_phone_number_id', phoneNumberId)
      .order('sent_at', { ascending: false })
      .range(from, from + page - 1);
    if (error) throw error;
    for (const row of data || []) {
      const phone = String(row.phone_number || '').trim();
      if (!phone || phones.has(phone)) continue;
      phones.set(phone, row.direction === 'in' ? row.sender_name : '');
    }
    if (!data || data.length < page) break;
    from += page;
  }

  const protectedPhones = await loadProtectedStaffPhones();
  if (protectedPhones.failed || !protectedPhones.phones) return { scanned: phones.size, created: 0 };

  let created = 0;
  for (const [phone, senderName] of phones) {
    if (isProtectedStaffPhone(phone, protectedPhones.phones)) continue;
    const result = await maybeAutoCreateLeadForCoexistenceChat({
      phoneNumberId,
      phone,
      senderName,
    });
    if (result?.created) created += 1;
  }
  return { scanned: phones.size, created };
}

module.exports = {
  maybeAutoCreateLeadForCoexistenceChat,
  scanNumberForAutoLeads,
  loadNumberSettings,
};
