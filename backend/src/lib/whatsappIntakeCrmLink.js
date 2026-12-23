const supabase = require('../config/supabase');
const {
  canonicalWhatsAppPhone,
  collectWhatsAppPhoneVariants,
  whatsAppPhoneLookupNeedle,
  digitsOnlyPhone,
} = require('./whatsappPhone');

function emptyLink() {
  return {
    linked: false,
    leadId: null,
    legacyId: null,
    contactId: null,
    leadStage: null,
  };
}

function mergeLink(current, patch = {}) {
  const next = {
    leadId: current.leadId || patch.leadId || null,
    legacyId: current.legacyId ?? patch.legacyId ?? null,
    contactId: current.contactId ?? patch.contactId ?? null,
    leadStage: current.leadStage ?? patch.leadStage ?? null,
  };
  next.linked = Boolean(next.leadId || next.legacyId != null || next.contactId != null);
  return next;
}

function linkFromMessageRows(rows) {
  let link = emptyLink();
  for (const row of rows || []) {
    link = mergeLink(link, {
      leadId: row?.lead_id || row?.leadId || null,
      legacyId: row?.legacy_id != null ? Number(row.legacy_id) : (row?.legacyId != null ? Number(row.legacyId) : null),
      contactId: row?.contact_id != null ? Number(row.contact_id) : (row?.contactId != null ? Number(row.contactId) : null),
    });
  }
  return link;
}

function phoneDigitsMatch(stored, canonical) {
  const storedCanonical = canonicalWhatsAppPhone(stored);
  if (storedCanonical && canonical && storedCanonical === canonical) return true;
  const storedDigits = digitsOnlyPhone(stored);
  const needle = whatsAppPhoneLookupNeedle(canonical);
  return Boolean(needle && storedDigits && storedDigits.endsWith(needle));
}

function leadPhones(row) {
  return [row?.phone, row?.mobile].filter(Boolean);
}

function contactPhones(row) {
  const extra = [];
  const raw = row?.additional_phones;
  if (Array.isArray(raw)) extra.push(...raw);
  else if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) extra.push(...parsed);
      else extra.push(String(raw));
    } catch {
      extra.push(...String(raw).split(/[,;|/]/));
    }
  }
  return [row?.phone, row?.mobile, ...extra].filter(Boolean);
}

function rowMatchesPhone(phones, canonical) {
  return (phones || []).some((phone) => phoneDigitsMatch(phone, canonical));
}

async function lookupLeadRows(table, variants, needle) {
  const select = table === 'leads' ? 'id, phone, mobile, stage' : 'id, phone, mobile, stage';
  const queries = [
    supabase.from(table).select(select).in('phone', variants),
    supabase.from(table).select(select).in('mobile', variants),
  ];
  if (needle) {
    queries.push(
      supabase.from(table).select(select).or(`phone.ilike.%${needle}%,mobile.ilike.%${needle}%`).limit(20),
    );
  }
  const results = await Promise.all(queries);
  const rows = [];
  const seen = new Set();
  for (const result of results) {
    for (const row of result.data || []) {
      if (!row?.id || seen.has(String(row.id))) continue;
      seen.add(String(row.id));
      rows.push(row);
    }
  }
  return rows;
}

async function lookupContactRows(variants, needle) {
  const select = 'id, phone, mobile, additional_phones, newlead_id, lead_leadcontact(lead_id, newlead_id, main)';
  const queries = [
    supabase.from('leads_contact').select(select).in('phone', variants),
    supabase.from('leads_contact').select(select).in('mobile', variants),
  ];
  if (needle) {
    queries.push(
      supabase.from('leads_contact').select(select).or(`phone.ilike.%${needle}%,mobile.ilike.%${needle}%`).limit(20),
    );
  }
  const results = await Promise.all(queries);
  const rows = [];
  const seen = new Set();
  for (const result of results) {
    for (const row of result.data || []) {
      if (!row?.id || seen.has(String(row.id))) continue;
      seen.add(String(row.id));
      rows.push(row);
    }
  }
  return rows;
}

function contactLeadPatch(contact) {
  const links = Array.isArray(contact?.lead_leadcontact) ? contact.lead_leadcontact : [];
  const main = links.find((link) => link?.main) || links[0] || null;
  return {
    contactId: contact?.id != null ? Number(contact.id) : null,
    leadId: main?.newlead_id || contact?.newlead_id || null,
    legacyId: main?.lead_id != null ? Number(main.lead_id) : null,
  };
}

async function resolveIntakeCrmLink(phone, messages = []) {
  const canonical = canonicalWhatsAppPhone(phone);
  let link = linkFromMessageRows(messages);
  if (!canonical) return link;

  const variants = collectWhatsAppPhoneVariants([canonical, phone]);
  if (!link.linked && variants.length) {
    const { data } = await supabase
      .from('whatsapp_messages')
      .select('lead_id, legacy_id, contact_id')
      .in('phone_number', variants)
      .or('lead_id.not.is.null,legacy_id.not.is.null,contact_id.not.is.null')
      .limit(20);
    link = mergeLink(link, linkFromMessageRows(data || []));
  }

  const needle = whatsAppPhoneLookupNeedle(canonical);
  const [newLeads, legacyLeads, contacts] = await Promise.all([
    lookupLeadRows('leads', variants, needle),
    lookupLeadRows('leads_lead', variants, needle),
    lookupContactRows(variants, needle),
  ]);

  for (const lead of newLeads) {
    if (!rowMatchesPhone(leadPhones(lead), canonical)) continue;
    link = mergeLink(link, {
      leadId: lead.id,
      leadStage: lead.stage != null ? Number(lead.stage) : null,
    });
  }
  for (const lead of legacyLeads) {
    if (!rowMatchesPhone(leadPhones(lead), canonical)) continue;
    link = mergeLink(link, {
      legacyId: Number(lead.id),
      leadStage: lead.stage != null ? Number(lead.stage) : link.leadStage,
    });
  }
  for (const contact of contacts) {
    if (!rowMatchesPhone(contactPhones(contact), canonical)) continue;
    link = mergeLink(link, contactLeadPatch(contact));
  }

  return link;
}

module.exports = {
  emptyLink,
  mergeLink,
  linkFromMessageRows,
  phoneDigitsMatch,
  resolveIntakeCrmLink,
};
