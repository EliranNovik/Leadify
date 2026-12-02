import React, { useEffect, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import FirmFirmTypesField from '../admin/FirmFirmTypesField';
import FinanceOutlinedField, {
  FINANCE_OUTLINED_CONTROL,
  FINANCE_OUTLINED_TEXTAREA,
} from './FinanceOutlinedField';

export type FirmQuickSetupTarget = {
  id: string;
  name: string;
};

type Props = {
  open: boolean;
  firm: FirmQuickSetupTarget | null;
  onClose: () => void;
  onSaved?: (firm: { id: string; name: string; legalName: string }) => void;
};

const FIRM_TYPE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function syncFirmTypes(firmId: string, typeIds: string[]) {
  const { error: deleteError } = await supabase.from('firm_firm_type').delete().eq('firm_id', firmId);
  if (deleteError) throw deleteError;
  const clean = typeIds.map((id) => String(id).trim()).filter((id) => FIRM_TYPE_UUID_RE.test(id));
  if (!clean.length) return;
  const { error: insertError } = await supabase
    .from('firm_firm_type')
    .insert(clean.map((firm_type_id) => ({ firm_id: firmId, firm_type_id })));
  if (insertError) throw insertError;
}

/**
 * Companion panel for AddExpenseDrawer — sits attached to the left of the expense drawer
 * after “Add firm”. Collects optional details, or Not now skips.
 */
const FirmQuickSetupDrawer: React.FC<Props> = ({ open, firm, onClose, onSaved }) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [vatNumber, setVatNumber] = useState('');
  const [website, setWebsite] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [firmTypeIds, setFirmTypeIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open || !firm?.id) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setName(firm.name);
      setLegalName('');
      setVatNumber('');
      setWebsite('');
      setAddress('');
      setNotes('');
      setIsActive(true);
      setFirmTypeIds([]);
      try {
        const [{ data, error }, { data: typeLinks, error: typeErr }] = await Promise.all([
          supabase
            .from('firms')
            .select('name, legal_name, vat_number, website, address, notes, is_active')
            .eq('id', firm.id)
            .maybeSingle(),
          supabase.from('firm_firm_type').select('firm_type_id').eq('firm_id', firm.id),
        ]);
        if (cancelled) return;
        if (error) throw error;
        if (typeErr) throw typeErr;
        if (data) {
          setName(String(data.name || firm.name));
          setLegalName(String(data.legal_name || ''));
          setVatNumber(String(data.vat_number || ''));
          setWebsite(String(data.website || ''));
          setAddress(String(data.address || ''));
          setNotes(String(data.notes || ''));
          setIsActive(data.is_active !== false && data.is_active !== 'f');
        }
        setFirmTypeIds(
          (typeLinks || [])
            .map((r: { firm_type_id: string }) => String(r.firm_type_id))
            .filter((id) => FIRM_TYPE_UUID_RE.test(id)),
        );
      } catch (err: any) {
        console.error('[FirmQuickSetupDrawer] load:', err);
        toast.error(err?.message || 'Could not load firm details');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, firm?.id, firm?.name]);

  if (!open || !firm) return null;

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      toast.error('Enter at least 2 characters for the firm name');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from('firms')
        .update({
          name: trimmedName,
          legal_name: legalName.trim() || null,
          vat_number: vatNumber.trim() || null,
          website: website.trim() || null,
          address: address.trim() || null,
          notes: notes.trim() || null,
          is_active: isActive,
        })
        .eq('id', firm.id);
      if (error) throw error;
      try {
        await syncFirmTypes(firm.id, firmTypeIds);
      } catch (typeErr: any) {
        console.error('[FirmQuickSetupDrawer] firm types:', typeErr);
        toast.error('Firm saved, but linking firm types failed');
      }
      onSaved?.({
        id: firm.id,
        name: trimmedName,
        legalName: legalName.trim(),
      });
      toast.success('Firm details saved');
      onClose();
    } catch (err: any) {
      console.error('[FirmQuickSetupDrawer] save:', err);
      toast.error(err?.message || 'Could not save firm details');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="flex h-full w-full max-w-md shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-white shadow-2xl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="firm-quick-setup-title"
    >
      <div className="flex items-start justify-between gap-3 px-6 py-5">
        <div>
          <h2 id="firm-quick-setup-title" className="text-xl font-bold text-slate-900">
            Firm details
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Optional info for {firm.name}. You can skip and fill this later.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm btn-circle"
          onClick={onClose}
          disabled={saving}
          aria-label="Close"
        >
          <XMarkIcon className="h-5 w-5" />
        </button>
      </div>

      <div className="relative flex-1 space-y-3 overflow-y-auto px-6 py-4">
        {loading ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70">
            <span className="loading loading-spinner loading-md text-blue-600" />
          </div>
        ) : null}

        <FinanceOutlinedField label="Firm name">
          <input
            className={FINANCE_OUTLINED_CONTROL}
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <FinanceOutlinedField label="Firm types">
          <div className="px-0.5 pt-0.5">
            <FirmFirmTypesField value={firmTypeIds} onChange={setFirmTypeIds} readOnly={saving} />
          </div>
        </FinanceOutlinedField>

        <FinanceOutlinedField label="Legal name">
          <input
            className={FINANCE_OUTLINED_CONTROL}
            placeholder="Registered legal entity name"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <FinanceOutlinedField label="VAT number">
          <input
            className={FINANCE_OUTLINED_CONTROL}
            value={vatNumber}
            onChange={(e) => setVatNumber(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <FinanceOutlinedField label="Website">
          <input
            className={FINANCE_OUTLINED_CONTROL}
            placeholder="https://…"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <FinanceOutlinedField label="Address">
          <textarea
            className={FINANCE_OUTLINED_TEXTAREA}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <FinanceOutlinedField label="Notes">
          <textarea
            className={FINANCE_OUTLINED_TEXTAREA}
            placeholder="Internal notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={saving}
          />
        </FinanceOutlinedField>

        <label className="flex items-center gap-2 px-1 text-sm text-slate-700">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            disabled={saving}
          />
          Active
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 px-6 pb-5 pt-2">
        <button
          type="button"
          className="rounded-full px-4 py-2.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
          onClick={onClose}
          disabled={saving}
        >
          Not now
        </button>
        <button
          type="button"
          className="btn btn-primary h-11 min-h-11 rounded-full px-6"
          onClick={() => void handleSave()}
          disabled={saving || loading}
        >
          {saving ? <span className="loading loading-spinner loading-sm" /> : null}
          Save details
        </button>
      </div>
    </div>
  );
};

export default FirmQuickSetupDrawer;
