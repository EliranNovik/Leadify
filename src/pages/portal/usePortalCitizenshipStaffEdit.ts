import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { portalStaffUpdateCitizenshipFields } from '../../lib/portalApi';
import { usePortalStaffCanEdit } from './usePortalStaffCanEdit';

function parseApplicantCount(raw: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return Math.max(1, fallback);
  return n;
}

export function usePortalCitizenshipStaffEdit(args: {
  applicantCount: number;
  aktenzeichen: string;
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const canEdit = usePortalStaffCanEdit();
  const onSavedRef = useRef(args.onSaved);
  onSavedRef.current = args.onSaved;
  const [applicants, setApplicants] = useState(args.applicantCount);
  const [aktenzeichen, setAktenzeichen] = useState(args.aktenzeichen);

  useEffect(() => {
    setApplicants(args.applicantCount);
  }, [args.applicantCount]);

  useEffect(() => {
    setAktenzeichen(args.aktenzeichen);
  }, [args.aktenzeichen]);

  const persist = async (nextApplicants: number, nextAktenzeichen: string) => {
    const result = await portalStaffUpdateCitizenshipFields({
      applicantCount: nextApplicants,
      aktenzeichen: nextAktenzeichen.trim() || null,
    });
    if (!result.ok) {
      toast.error(result.error || t('staffEdit.saveFailed'));
      throw new Error(result.error || 'save failed');
    }
    setApplicants(result.applicant_count ?? nextApplicants);
    setAktenzeichen((result.aktenzeichen ?? nextAktenzeichen).trim());
    toast.success(t('staffEdit.saved'));
    onSavedRef.current?.();
  };

  return {
    canEdit,
    applicantCount: applicants,
    aktenzeichen,
    saveApplicants: (raw: string) => persist(parseApplicantCount(raw, applicants), aktenzeichen),
    saveAktenzeichen: (raw: string) => persist(applicants, raw),
  };
}
