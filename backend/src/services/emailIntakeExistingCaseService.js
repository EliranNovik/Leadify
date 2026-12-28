const supabase = require('../config/supabase');
const {
  extractCaseRefsFromSubject,
  contactHasEmail,
  inboundLooksLinked,
} = require('../lib/emailIntakeExistingCase');
const { normalizeEmail } = require('../lib/emailIntakeRelevance');

async function contactLinkedToLead(contactId) {
  if (!contactId) return null;
  const { data: contact } = await supabase
    .from('leads_contact')
    .select('id, newlead_id')
    .eq('id', contactId)
    .maybeSingle();
  if (contact?.newlead_id) {
    return { leadId: contact.newlead_id, legacy: false, contactId: contact.id };
  }
  const { data: rels } = await supabase
    .from('lead_leadcontact')
    .select('lead_id, newlead_id')
    .eq('contact_id', contactId)
    .limit(5);
  const rel = (rels || []).find((row) => row.newlead_id || row.lead_id);
  if (!rel) return null;
  if (rel.newlead_id) return { leadId: rel.newlead_id, legacy: false, contactId };
  return { leadId: rel.lead_id, legacy: true, contactId };
}

async function lookupEmailOnCrm(email) {
  const sender = normalizeEmail(email);
  if (!sender) return null;

  const { data: rpcData, error: rpcError } = await supabase.rpc('sync_lookup_addresses', {
    p_emails: [sender],
  });
  if (!rpcError && rpcData) {
    const parsed = typeof rpcData === 'string' ? JSON.parse(rpcData) : rpcData;
    const lead = (parsed.leads || [])[0];
    if (lead?.id) return { found: true, leadId: lead.id, legacy: false, reason: 'lead_email' };
    const legacy = (parsed.legacy || [])[0];
    if (legacy?.id) return { found: true, leadId: legacy.id, legacy: true, reason: 'legacy_email' };
    for (const contact of parsed.contacts || []) {
      const linked = await contactLinkedToLead(contact.id);
      if (linked) return { found: true, ...linked, reason: 'contact_email' };
    }
  }

  const { data: extraContacts } = await supabase
    .from('leads_contact')
    .select('id, email, additional_emails, newlead_id')
    .ilike('additional_emails', `%${sender}%`)
    .limit(20);
  for (const contact of extraContacts || []) {
    if (!contactHasEmail(contact, sender)) continue;
    const linked = await contactLinkedToLead(contact.id);
    if (linked) return { found: true, ...linked, reason: 'contact_additional_email' };
  }
  return null;
}

async function lookupCaseRef(ref) {
  const value = String(ref || '').trim();
  if (!value) return null;
  const bare = value.replace(/^L/i, '');
  const base = bare.split('/')[0];

  const leadNumbers = [...new Set([value, bare, `L${bare}`, `L${base}`, base].filter(Boolean))];
  for (const leadNumber of leadNumbers) {
    const { data: lead } = await supabase
      .from('leads')
      .select('id, lead_number')
      .eq('lead_number', leadNumber)
      .limit(1)
      .maybeSingle();
    if (lead?.id) return { found: true, leadId: lead.id, legacy: false, reason: 'subject_lead_number' };
  }

  const fileIds = [...new Set([value, bare, base].filter(Boolean))];
  for (const fileId of fileIds) {
    const { data: legacy } = await supabase
      .from('leads_lead')
      .select('id, file_id')
      .eq('file_id', fileId)
      .limit(1)
      .maybeSingle();
    if (legacy?.id) return { found: true, leadId: legacy.id, legacy: true, reason: 'subject_file_id' };
  }
  return null;
}

async function findExistingCaseForInbound({
  senderEmail,
  inbound,
} = {}) {
  if (inboundLooksLinked(inbound)) {
    if (inbound.client_id) {
      return { found: true, leadId: inbound.client_id, legacy: false, reason: 'linked_email' };
    }
    if (inbound.legacy_id) {
      return { found: true, leadId: inbound.legacy_id, legacy: true, reason: 'linked_email' };
    }
    const linked = await contactLinkedToLead(inbound.contact_id);
    if (linked) return { found: true, ...linked, reason: 'linked_email' };
  }

  const bySender = await lookupEmailOnCrm(senderEmail || inbound?.sender_email);
  if (bySender) return bySender;

  for (const ref of extractCaseRefsFromSubject(inbound?.subject)) {
    const bySubject = await lookupCaseRef(ref);
    if (bySubject) return bySubject;
  }
  return { found: false };
}

module.exports = {
  findExistingCaseForInbound,
  lookupEmailOnCrm,
  lookupCaseRef,
};
