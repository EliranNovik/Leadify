import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildBackendApiUrl } from '../lib/backendApiBase';
import { resolveCustomerAccountKey } from '../lib/wizcloudCustomerAccountKey';
import MobileBottomSheet from './MobileBottomSheet';

type FieldKey = 'phone' | 'email' | 'address' | 'country';

type WizcloudContactChoice = {
  id: number;
  name: string;
  idPassport: string;
  phone: string;
  email: string;
  address: string;
  country: string;
  isMain: boolean;
};

type FieldFlags = Record<FieldKey, boolean>;

const FIELD_LABELS: Array<{ key: FieldKey; label: string }> = [
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Address' },
  { key: 'country', label: 'Country' },
];

function allFieldsOn(): FieldFlags {
  return { phone: true, email: true, address: true, country: true };
}

function textValue(value: unknown) {
  const text = String(value ?? '').trim();
  return text && text !== '---' ? text : '';
}

function addressValue(address: unknown) {
  if (!address) return '';
  if (typeof address === 'string') return textValue(address);
  if (typeof address === 'object') {
    const row = address as Record<string, unknown>;
    return [row.street, row.line1, row.address, row.city, row.zip]
      .map(textValue)
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function isMainFlag(value: unknown) {
  return value === true || value === 'true' || value === 't' || value === 1;
}

interface WizcloudContactSendModalProps {
  open: boolean;
  onClose: () => void;
  leadId?: string | number | null;
  leadType?: string | null;
}

const WizcloudContactSendModal: React.FC<WizcloudContactSendModalProps> = ({
  open,
  onClose,
  leadId,
  leadType,
}) => {
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [contacts, setContacts] = useState<WizcloudContactChoice[]>([]);
  const [sendIds, setSendIds] = useState<Set<number>>(new Set());
  const [fieldsById, setFieldsById] = useState<Record<number, FieldFlags>>({});
  const [leadContext, setLeadContext] = useState<{
    leadNumber: string;
    leadId: string | number;
    isLegacy: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open || leadId == null || leadId === '') return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const rawId = String(leadId);
        const isLegacy = leadType === 'legacy' || rawId.startsWith('legacy_');
        const column = isLegacy ? 'lead_id' : 'newlead_id';
        const id = isLegacy ? Number(rawId.replace(/^legacy_/, '')) : rawId;
        const leadTable = isLegacy ? 'leads_lead' : 'leads';
        const { data: leadRow } = await supabase
          .from(leadTable)
          .select('id, lead_number')
          .eq('id', id)
          .maybeSingle();
        if (!cancelled) {
          setLeadContext({
            leadNumber: textValue(leadRow?.lead_number),
            leadId: leadRow?.id ?? id,
            isLegacy,
          });
        }
        const { data, error } = await supabase
          .from('lead_leadcontact')
          .select(`
            main,
            leads_contact (
              id,
              name,
              mobile,
              phone,
              email,
              address,
              country_id,
              id_passport
            )
          `)
          .eq(column, id);
        if (error) throw error;

        const rows = (data || [])
          .map((link: { main?: unknown; leads_contact?: unknown }) => {
            const raw = link.leads_contact;
            const contact = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null;
            if (!contact?.id) return null;
            return {
              id: Number(contact.id),
              name: textValue(contact.name),
              idPassport: textValue(contact.id_passport),
              phone: textValue(contact.mobile) || textValue(contact.phone),
              email: textValue(contact.email),
              address: addressValue(contact.address),
              countryId: contact.country_id,
              isMain: isMainFlag(link.main),
            };
          })
          .filter(Boolean) as Array<WizcloudContactChoice & { countryId: unknown }>;

        const countryIds = [...new Set(rows.map((row) => row.countryId).filter((id) => id != null))];
        const countryNameById = new Map<string, string>();
        if (countryIds.length) {
          const { data: countries } = await supabase
            .from('misc_country')
            .select('id, name')
            .in('id', countryIds as Array<string | number>);
          for (const country of countries || []) {
            countryNameById.set(String(country.id), textValue(country.name));
          }
        }

        const choices: WizcloudContactChoice[] = rows.map((row) => ({
          id: row.id,
          name: row.name,
          idPassport: row.idPassport,
          phone: row.phone,
          email: row.email,
          address: row.address,
          country: countryNameById.get(String(row.countryId)) || '',
          isMain: row.isMain,
        }));

        if (cancelled) return;
        setContacts(choices);
        const nextSend = new Set<number>();
        const nextFields: Record<number, FieldFlags> = {};
        const preferred =
          choices.find((contact) => contact.isMain && contact.name) ||
          choices.find((contact) => contact.name);
        for (const contact of choices) {
          nextFields[contact.id] = allFieldsOn();
          if (preferred && contact.id === preferred.id) nextSend.add(contact.id);
        }
        setSendIds(nextSend);
        setFieldsById(nextFields);
      } catch (error) {
        console.error('Wizcloud contact load', error);
        if (!cancelled) {
          setContacts([]);
          toast.error('Could not load contacts for this lead');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, leadId, leadType]);

  const toggleSend = (id: number) => {
    setSendIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleField = (id: number, key: FieldKey) => {
    setFieldsById((current) => ({
      ...current,
      [id]: { ...(current[id] || allFieldsOn()), [key]: !(current[id]?.[key] ?? true) },
    }));
  };

  const fieldValue = (contact: WizcloudContactChoice, key: FieldKey) => contact[key];

  const handleSend = async () => {
    const chosen = contacts.filter((contact) => sendIds.has(contact.id) && contact.name);
    if (!chosen.length || sending) return;
    setSending(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        toast.error('Sign in to send this lead to WizCloud');
        return;
      }
      const fields: Record<string, FieldFlags> = {};
      for (const contact of chosen) {
        fields[String(contact.id)] = fieldsById[contact.id] || allFieldsOn();
      }
      const response = await fetch(buildBackendApiUrl('/api/wizcloud/accounts'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          leadId,
          leadType: leadType || null,
          contactIds: chosen.map((contact) => contact.id),
          fields,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        toast.error(result.error || 'Could not send the selected contacts to WizCloud');
        return;
      }
      const accounts = (result.accounts || []) as Array<{ accountKey?: string; name?: string }>;
      const saved = accounts.filter((account) => account.accountKey);
      if (saved.length === 1) {
        const name = String(saved[0].name || '').trim();
        const key = saved[0].accountKey;
        toast.success(
          name
            ? `${name} was saved in WizCloud. Account key ${key}.`
            : `Contact was saved in WizCloud. Account key ${key}.`,
        );
      } else if (saved.length > 1) {
        toast.success(`${saved.length} contacts were saved in WizCloud.`);
      } else {
        toast.success('Contact was saved in WizCloud.');
      }
      onClose();
    } catch (error) {
      console.error('Wizcloud contact send', error);
      toast.error('Could not send the selected contacts to WizCloud');
    } finally {
      setSending(false);
    }
  };

  const canSend = contacts.some((contact) => sendIds.has(contact.id) && contact.name);

  const accountKeyFor = (contact: WizcloudContactChoice) =>
    resolveCustomerAccountKey({
      idPassport: contact.idPassport,
      leadNumber: leadContext?.leadNumber,
      leadId: leadContext?.leadId,
      isLegacy: leadContext?.isLegacy,
    });

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      title="Send to WizCloud"
      subtitle="Choose the contacts and the details to create a file for. Passport is optional — without it we use the lead number."
      desktopLayout="drawer-right"
      zIndex={340}
      sheetClassName="md:max-w-[min(100%,28rem)]"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={sending}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void handleSend()} disabled={!canSend || sending || loading}>
            {sending ? 'Sending…' : 'Send selected'}
          </button>
        </div>
      }
    >
      {loading ? (
        <p className="py-8 text-center text-sm text-gray-500">Loading contacts…</p>
      ) : contacts.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">This lead has no contacts to send.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {contacts.map((contact) => {
            const ready = Boolean(contact.name);
            const selected = sendIds.has(contact.id);
            const flags = fieldsById[contact.id] || allFieldsOn();
            const account = accountKeyFor(contact);
            return (
              <section key={contact.id} className="rounded-xl border border-base-300 bg-base-100 p-3">
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm mt-0.5"
                    checked={selected}
                    disabled={!ready}
                    onChange={() => toggleSend(contact.id)}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-gray-900">
                      {contact.name || 'Unnamed contact'}
                      {contact.isMain ? <span className="ml-2 text-xs font-medium text-primary">Main</span> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-gray-500">
                      {account.source === 'passport'
                        ? `ID ${account.key}`
                        : account.key
                          ? `Lead account ${account.key}`
                          : ready
                            ? 'This lead needs a lead number before it can be sent'
                            : 'Add a name before this contact can be sent'}
                    </span>
                  </span>
                </label>
                {ready ? (
                  <div className="mt-3 grid gap-2 pl-8">
                    {FIELD_LABELS.map((field) => {
                      const value = fieldValue(contact, field.key);
                      return (
                        <label key={field.key} className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="checkbox checkbox-xs mt-0.5"
                            checked={Boolean(value) && flags[field.key]}
                            disabled={!selected || !value}
                            onChange={() => toggleField(contact.id, field.key)}
                          />
                          <span className="min-w-0">
                            <span className="block text-[11px] font-medium uppercase tracking-wide text-gray-400">{field.label}</span>
                            <span className="block break-words text-sm text-gray-800">{value || 'Not on this contact'}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </MobileBottomSheet>
  );
};

export default WizcloudContactSendModal;
