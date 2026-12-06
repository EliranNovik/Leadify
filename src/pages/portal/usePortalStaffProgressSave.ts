import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { useAuthContext } from '../../contexts/AuthContext';
import type { PortalLeadSummary } from '../../lib/portalApi';
import {
  portalStaffSaveAustrianProgress,
  portalStaffSaveGermanProgress,
} from '../../lib/portalStaffApi';
import { isAustrianPortalStageSlug } from '../../lib/austrianPortalProgress';
import { isGermanPortalStageSlug } from '../../lib/germanPortalProgress';

function leadArgs(lead: PortalLeadSummary | null): { leadId: string; leadType: 'legacy' | 'new' } | null {
  if (!lead) return null;
  if (lead.is_legacy && lead.legacy_lead_id != null) {
    return { leadId: String(lead.legacy_lead_id), leadType: 'legacy' };
  }
  if (lead.new_lead_id) {
    return { leadId: String(lead.new_lead_id), leadType: 'new' };
  }
  return null;
}

export function usePortalStaffProgressSave(args: {
  kind: 'german' | 'austrian';
  leadSummary: PortalLeadSummary | null;
  criminalApplicable: boolean;
  onSaved?: (slug: string) => void;
}) {
  const { t } = useTranslation();
  const { user, userFullName } = useAuthContext();
  const [saving, setSaving] = useState(false);

  const save = async (slug: string) => {
    const ids = leadArgs(args.leadSummary);
    if (!ids) {
      toast.error(t('staffEdit.progressFailed'));
      throw new Error('Missing lead');
    }
    if (args.kind === 'german' && !isGermanPortalStageSlug(slug)) {
      toast.error(t('staffEdit.progressFailed'));
      throw new Error('Invalid stage');
    }
    if (args.kind === 'austrian' && !isAustrianPortalStageSlug(slug)) {
      toast.error(t('staffEdit.progressFailed'));
      throw new Error('Invalid stage');
    }

    setSaving(true);
    try {
      const updatedBy = userFullName || user?.email || null;
      if (args.kind === 'german' && isGermanPortalStageSlug(slug)) {
        await portalStaffSaveGermanProgress({
          leadId: ids.leadId,
          leadType: ids.leadType,
          currentStageSlug: slug,
          criminalRecordApplicable: args.criminalApplicable,
          updatedBy,
        });
      } else if (args.kind === 'austrian' && isAustrianPortalStageSlug(slug)) {
        await portalStaffSaveAustrianProgress({
          leadId: ids.leadId,
          leadType: ids.leadType,
          currentStageSlug: slug,
          criminalRecordApplicable: args.criminalApplicable,
          updatedBy,
        });
      }
      toast.success(t('staffEdit.progressSaved'));
      args.onSaved?.(slug);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('staffEdit.progressFailed'));
      throw e;
    } finally {
      setSaving(false);
    }
  };

  return { save, saving };
}
