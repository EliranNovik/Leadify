import { supabase } from './supabase';

export interface ContactInfo {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  country_id: number | null;
  isMain: boolean;
}

export type ContactEmailSearchHit = {
  id: number;
  name: string;
  email: string;
  leadNumber?: string | null;
};

/** Escape text for PostgREST `.or()` / `.ilike` filter values. */
function escapeIlikePattern(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[%_,.()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatLeadNumberLabel(raw: string | null | undefined): string | null {
  const value = String(raw || '').trim();
  return value || null;
}

/**
 * Search all CRM contacts (leads_contact) by name or email for compose To / Cc.
 * Only returns rows that have a usable email address.
 */
export async function searchContactsWithEmail(
  query: string,
  opts?: { limit?: number; excludeEmails?: string[] },
): Promise<ContactEmailSearchHit[]> {
  const cleaned = escapeIlikePattern(query);
  if (cleaned.length < 1) return [];

  const limit = Math.max(1, Math.min(opts?.limit ?? 10, 25));
  const exclude = new Set(
    (opts?.excludeEmails || []).map((email) => String(email || '').trim().toLowerCase()).filter(Boolean),
  );
  const pattern = `%${cleaned}%`;

  const { data, error } = await supabase
    .from('leads_contact')
    .select(
      'id, name, email, newlead_id, lead_leadcontact(contact_id, newlead_id, lead_id, main)',
    )
    .not('email', 'is', null)
    .neq('email', '')
    .or(`name.ilike.${pattern},email.ilike.${pattern}`)
    .order('name', { ascending: true })
    .limit(Math.min(60, limit * 4));

  if (error) {
    console.error('Error searching contacts by email/name:', error);
    return [];
  }

  type LinkRow = {
    contactId: number;
    newLeadId: string | null;
    legacyLeadId: string | null;
    email: string;
    name: string;
  };

  const candidates: LinkRow[] = [];
  const seenEmail = new Set<string>();
  const newLeadIds = new Set<string>();
  const legacyLeadIds = new Set<string>();

  for (const row of data || []) {
    const email = String(row?.email || '').trim();
    if (!email || !email.includes('@')) continue;
    const key = email.toLowerCase();
    if (exclude.has(key) || seenEmail.has(key)) continue;
    seenEmail.add(key);

    const links = Array.isArray(row.lead_leadcontact)
      ? row.lead_leadcontact
      : row.lead_leadcontact
        ? [row.lead_leadcontact]
        : [];
    const preferred =
      links.find((link: any) => link?.main === true || link?.main === 'true' || link?.main === 't') ||
      links[0] ||
      null;

    const newLeadId = String(
      preferred?.newlead_id || row?.newlead_id || '',
    ).trim() || null;
    const legacyLeadId = String(preferred?.lead_id || '').trim() || null;
    if (newLeadId) newLeadIds.add(newLeadId);
    if (legacyLeadId) legacyLeadIds.add(legacyLeadId);

    candidates.push({
      contactId: Number(row.id),
      newLeadId,
      legacyLeadId,
      email,
      name: String(row?.name || '').trim() || email,
    });
    if (candidates.length >= limit) break;
  }

  const leadNumberByNewId = new Map<string, string>();
  const leadNumberByLegacyId = new Map<string, string>();

  await Promise.all([
    newLeadIds.size
      ? supabase
          .from('leads')
          .select('id, lead_number')
          .in('id', [...newLeadIds])
          .then(({ data: leads }) => {
            for (const lead of leads || []) {
              const id = String(lead?.id || '').trim();
              const number = formatLeadNumberLabel(lead?.lead_number);
              if (id && number) leadNumberByNewId.set(id, number);
            }
          })
      : Promise.resolve(),
    legacyLeadIds.size
      ? supabase
          .from('leads_lead')
          .select('id, lead_number')
          .in('id', [...legacyLeadIds])
          .then(({ data: leads }) => {
            for (const lead of leads || []) {
              const id = String(lead?.id || '').trim();
              const number = formatLeadNumberLabel(lead?.lead_number);
              if (id && number) leadNumberByLegacyId.set(id, number);
            }
          })
      : Promise.resolve(),
  ]);

  return candidates.map((row) => {
    const leadNumber =
      (row.newLeadId && leadNumberByNewId.get(row.newLeadId)) ||
      (row.legacyLeadId && leadNumberByLegacyId.get(row.legacyLeadId)) ||
      null;
    return {
      id: row.contactId,
      name: row.name,
      email: row.email,
      leadNumber,
    };
  });
}

/**
 * Fetches all contacts for a lead from leads_contact and lead_leadcontact tables
 * @param leadId - The lead ID (UUID for new leads, numeric string for legacy)
 * @param isLegacyLead - Whether this is a legacy lead
 * @returns Array of contact information
 */
export async function fetchLeadContacts(
  leadId: string | number,
  isLegacyLead: boolean
): Promise<ContactInfo[]> {
  try {
    const contacts: ContactInfo[] = [];

    if (isLegacyLead) {
      // For legacy leads, use lead_id in lead_leadcontact
      const legacyId = typeof leadId === 'string' ? leadId.replace('legacy_', '') : String(leadId);
      
      // Get contact relationships
      const { data: leadContacts, error: leadContactsError } = await supabase
        .from('lead_leadcontact')
        .select('id, main, contact_id, lead_id')
        .eq('lead_id', legacyId);

      if (leadContactsError) {
        console.error('Error fetching legacy lead contacts:', leadContactsError);
        return [];
      }

      if (leadContacts && leadContacts.length > 0) {
        const contactIds = leadContacts.map((lc: any) => lc.contact_id).filter(Boolean);
        
        if (contactIds.length > 0) {
          // Fetch contact details
          const { data: contactsData, error: contactsError } = await supabase
            .from('leads_contact')
            .select('id, name, mobile, phone, email, country_id')
            .in('id', contactIds);

          if (contactsError) {
            console.error('Error fetching legacy contact details:', contactsError);
            return [];
          }

          if (contactsData) {
            // Map contacts with their main status
            leadContacts.forEach((leadContact: any) => {
              const contact = contactsData.find((c: any) => c.id === leadContact.contact_id);
              if (contact) {
                const isMain = leadContact.main === 'true' || leadContact.main === true || leadContact.main === 't';
                contacts.push({
                  id: contact.id,
                  name: contact.name || '---',
                  email: contact.email || null,
                  phone: contact.phone || null,
                  mobile: contact.mobile || null,
                  country_id: contact.country_id || null,
                  isMain: isMain,
                });
              }
            });
          }
        }
      }
    } else {
      // For new leads, use newlead_id in lead_leadcontact
      const newLeadId = typeof leadId === 'string' ? leadId : String(leadId);
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(newLeadId)) {
        return [];
      }

      // Get contact relationships
      const { data: leadContacts, error: leadContactsError } = await supabase
        .from('lead_leadcontact')
        .select('id, main, contact_id, newlead_id')
        .eq('newlead_id', newLeadId);

      if (leadContactsError) {
        console.error('Error fetching new lead contacts:', leadContactsError);
        return [];
      }

      if (leadContacts && leadContacts.length > 0) {
        const contactIds = leadContacts.map((lc: any) => lc.contact_id).filter(Boolean);
        
        if (contactIds.length > 0) {
          // Fetch contact details
          const { data: contactsData, error: contactsError } = await supabase
            .from('leads_contact')
            .select('id, name, mobile, phone, email, country_id')
            .in('id', contactIds);

          if (contactsError) {
            console.error('Error fetching new lead contact details:', contactsError);
            return [];
          }

          if (contactsData) {
            // Map contacts with their main status
            leadContacts.forEach((leadContact: any) => {
              const contact = contactsData.find((c: any) => c.id === leadContact.contact_id);
              if (contact) {
                const isMain = leadContact.main === 'true' || leadContact.main === true || leadContact.main === 't';
                contacts.push({
                  id: contact.id,
                  name: contact.name || '---',
                  email: contact.email || null,
                  phone: contact.phone || null,
                  mobile: contact.mobile || null,
                  country_id: contact.country_id || null,
                  isMain: isMain,
                });
              }
            });
          }
        }
      }
    }

    // Sort: main contact first, then others by name
    contacts.sort((a, b) => {
      if (a.isMain && !b.isMain) return -1;
      if (!a.isMain && b.isMain) return 1;
      return (a.name || '').localeCompare(b.name || '');
    });

    return contacts;
  } catch (error) {
    console.error('Error fetching lead contacts:', error);
    return [];
  }
}

