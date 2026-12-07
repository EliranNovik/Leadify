import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortalGermanDashboard as PortalGermanDashboardPayload } from '../../../lib/portalApi';
import type { PortalLeadSummary } from '../../../lib/portalApi';
import {
  GERMAN_PORTAL_STAGES,
  germanPortalProgressPercent,
  germanPortalStageIndex,
  germanPortalStagesForDisplay,
  formatGermanCitizenshipSection,
  isGermanPortalStageSlug,
  type GermanPortalStageDef,
} from '../../../lib/germanPortalProgress';
import { PORTAL_DASHBOARD_CONTAINER, PortalLoading } from '../components/portalTheme';
import PortalTitleFlagWatermark from '../components/PortalTitleFlagWatermark';
import PortalStaffEditableTile from '../components/PortalStaffEditableTile';
import PortalApplicantsStatusTile from '../components/PortalApplicantsStatusTile';
import PortalStaffProgressStages from '../components/PortalStaffProgressStages';
import { usePortalCitizenshipStaffEdit } from '../usePortalCitizenshipStaffEdit';
import { usePortalStaffProgressSave } from '../usePortalStaffProgressSave';

type Props = {
  payload: PortalGermanDashboardPayload | null;
  leadSummary: PortalLeadSummary | null;
  applicantFallback?: number | null;
  loading?: boolean;
  onCitizenshipFieldsSaved?: () => void;
  onOpenApplicants?: () => void;
};

function stageLabel(stage: GermanPortalStageDef, locale: string): string {
  return locale.toLowerCase().startsWith('he') ? stage.labelHe : stage.labelEn;
}

function familyLastName(fullName: string): string {
  const parts = fullName.replace(/^—$/, '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

const PortalGermanDashboard: React.FC<Props> = ({
  payload,
  leadSummary,
  applicantFallback,
  loading = false,
  onCitizenshipFieldsSaved,
  onOpenApplicants,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';

  const familyName = payload?.family_name?.trim() || leadSummary?.display_name?.trim() || '—';
  const familyTag = familyLastName(familyName);
  const fileNumber = payload?.file_number?.trim() || leadSummary?.lead_number?.trim() || '—';
  const {
    canEdit,
    applicantCount,
    aktenzeichen,
    saveApplicants,
    saveAktenzeichen,
  } = usePortalCitizenshipStaffEdit({
    applicantCount: payload?.applicant_count ?? applicantFallback ?? 1,
    aktenzeichen: payload?.aktenzeichen?.trim() || '',
    onSaved: onCitizenshipFieldsSaved,
  });
  const sectionLabel = formatGermanCitizenshipSection(payload?.section);
  const criminalApplicable = Boolean(payload?.criminal_record_applicable);
  const payloadSlug = isGermanPortalStageSlug(payload?.current_stage_slug)
    ? payload!.current_stage_slug
    : 'file_preparation';
  const [overrideSlug, setOverrideSlug] = useState<string | null>(null);
  useEffect(() => {
    if (overrideSlug && payloadSlug === overrideSlug) setOverrideSlug(null);
  }, [payloadSlug, overrideSlug]);
  const currentSlug = isGermanPortalStageSlug(overrideSlug) ? overrideSlug : payloadSlug;
  const { save: saveProgress, saving: progressSaving } = usePortalStaffProgressSave({
    kind: 'german',
    leadSummary,
    criminalApplicable,
    onSaved: (slug) => {
      setOverrideSlug(slug);
      onCitizenshipFieldsSaved?.();
    },
  });

  const stages = useMemo(
    () => germanPortalStagesForDisplay(criminalApplicable),
    [criminalApplicable],
  );
  const currentIndex = germanPortalStageIndex(currentSlug, criminalApplicable);
  const percent = germanPortalProgressPercent(currentSlug, criminalApplicable);
  const currentStage = stages[currentIndex] ?? GERMAN_PORTAL_STAGES[0];

  if (loading) return <PortalLoading />;

  return (
    <div className={`${PORTAL_DASHBOARD_CONTAINER} space-y-8 pt-2 md:space-y-10 md:pt-4`}>
      <header className="relative">
        <div className="relative z-[1] grid grid-cols-1 items-center gap-2 md:grid-cols-3">
          <div className="min-w-0">
            <h1 className="text-3xl font-semibold tracking-tight text-[#16161d] md:text-4xl">
              {familyName}
            </h1>
            {familyTag ? (
              <p className="mt-1 text-sm font-medium text-[#747684]">#{familyTag}</p>
            ) : null}
          </div>
          <p className="portal-citizenship-title text-center text-base font-bold uppercase tracking-[0.18em] text-[#16161d] md:text-lg">
            {t('germanDashboard.caseType')}
            {sectionLabel ? (
              <span className="ms-2 tracking-normal text-[#16161d]">{sectionLabel}</span>
            ) : null}
          </p>
          <div className="hidden items-center justify-end md:flex">
            <PortalTitleFlagWatermark kind="german" />
          </div>
        </div>
      </header>

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <InfoTile
          label={t('germanDashboard.fileNumber')}
          value={fileNumber}
        />
        <PortalApplicantsStatusTile
          label={t('germanDashboard.applicants')}
          applicantCount={applicantCount}
          canEdit={canEdit}
          onSaveApplicants={saveApplicants}
          onOpen={onOpenApplicants}
        />
        <PortalStaffEditableTile
          label={t('germanDashboard.aktenzeichen')}
          value={aktenzeichen || t('germanDashboard.aktenzeichenPending')}
          muted={!aktenzeichen}
          canEdit={canEdit}
          editValue={aktenzeichen}
          onSave={saveAktenzeichen}
        />
      </section>

      <section className="relative overflow-hidden rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-6 shadow-[0_18px_45px_rgba(15,23,42,0.06)] md:px-8 md:py-8">
        <div className="relative z-[1] flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm font-medium uppercase tracking-[0.16em] text-[#747684]">
              {t('germanDashboard.progressTitle')}
            </p>
            <h2 className="mt-1 text-xl font-semibold text-[#16161d] md:text-2xl">
              {stageLabel(currentStage, locale)}
            </h2>
          </div>
          <p className="text-sm font-medium text-[#747684]">
            {t('germanDashboard.progressCount', {
              current: currentIndex + 1,
              total: stages.length,
            })}
          </p>
        </div>

        <div
          className="relative z-[1] mt-5 h-2.5 overflow-hidden rounded-full bg-[#eef0f4]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${percent}%`, backgroundColor: currentStage.color }}
          />
        </div>

        <img
          src="/portal-german-progress-corner.jpg"
          alt=""
          className="portal-german-progress-art pointer-events-none absolute inset-0 z-0 h-full w-full max-w-none object-cover opacity-[0.28] md:inset-auto md:bottom-0 md:end-0 md:h-[min(150%,1020px)] md:w-auto md:max-w-[94%] md:object-contain md:object-bottom md:opacity-90"
        />

        <PortalStaffProgressStages
          stages={stages}
          currentIndex={currentIndex}
          locale={locale}
          youAreHere={t('germanDashboard.youAreHere')}
          canEdit={canEdit}
          saving={progressSaving}
          onConfirmStage={saveProgress}
        />

        <div className="relative z-[1] mt-8 max-w-[40rem] border-t border-[rgba(20,20,30,0.06)] pt-6">
          <div className="flex items-center gap-3">
            <img
              src="/portal-german-passport.png"
              alt=""
              aria-hidden
              className="h-20 w-auto shrink-0 drop-shadow-sm sm:h-24"
            />
            <div className="min-w-0">
              <p className="text-base font-semibold tracking-tight text-[#16161d] md:text-lg">
                {t('germanDashboard.closingTitle')}
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-[#5c5c66] md:text-[15px]">
                {t('germanDashboard.closingLine')}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

function InfoTile({
  label,
  value,
  muted = false,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-4 shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-[#747684]">{label}</p>
      <p className={`mt-2 text-lg font-semibold md:text-xl ${muted ? 'text-[#9ca3af]' : 'text-[#16161d]'}`}>
        {value}
      </p>
    </div>
  );
}

export default PortalGermanDashboard;
