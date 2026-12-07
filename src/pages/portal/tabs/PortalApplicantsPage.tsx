import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftIcon,
  EyeIcon,
  EyeSlashIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import {
  portalGetCaseHandlingSheets,
  portalStaffSetCaseHandlingApplicantHidden,
} from '../../../lib/portalApi';
import {
  applicantDisplayName,
  applicantDocumentByColumn,
  applicantDocumentColumnKey,
  applicantDocumentLabel,
  applicantKey,
  collectApplicantDocumentColumns,
  extractCaseHandlingApplicants,
  type CaseHandlingApplicant,
  type CaseHandlingApplicantDocument,
} from '../../../lib/caseHandlingApplicants';
import {
  caseHandlingStatusLabelLocalized,
  localizeCaseHandlingDetail,
  type CaseHandlingChatLocale,
} from '../../../lib/caseHandlingChatLocale';
import type { CaseHandlingCellStatus } from '../../../lib/caseSheetApi';
import { PORTAL_DASHBOARD_CONTAINER, PortalLoading } from '../components/portalTheme';
import { usePortalStaffCanEdit } from '../usePortalStaffCanEdit';
import {
  AUSTRIAN_PORTAL_STAGES,
  type AustrianPortalStageDef,
} from '../../../lib/austrianPortalProgress';
import {
  GERMAN_PORTAL_STAGES,
  citizenshipPortalDispatchedOrLater,
  type GermanPortalStageDef,
} from '../../../lib/germanPortalProgress';

type Props = {
  onBack: () => void;
  kind?: 'german' | 'austrian';
  currentStageSlug?: string | null;
  stageLoaded?: boolean;
};

function portalLocale(language: string): CaseHandlingChatLocale {
  return language.toLowerCase().startsWith('he') ? 'he' : 'en';
}

function badgeClass(status: CaseHandlingCellStatus): string {
  if (status === 'received') return 'bg-[#e8f6ee] text-[#166534]';
  if (status === 'outstanding') return 'bg-[#fff6e5] text-[#9a6700]';
  if (status === 'in_progress') return 'bg-[#eef4ff] text-[#1d4ed8]';
  return 'bg-[#f3f4f6] text-[#6b7280]';
}

function relevantDocuments(applicant: CaseHandlingApplicant): CaseHandlingApplicantDocument[] {
  return applicant.documents.filter((doc) => doc.status !== 'not_relevant');
}

function statusCounts(applicant: CaseHandlingApplicant) {
  const docs = relevantDocuments(applicant);
  return {
    received: docs.filter((doc) => doc.status === 'received').length,
    outstanding: docs.filter((doc) => doc.status === 'outstanding').length,
    inProgress: docs.filter((doc) => doc.status === 'in_progress').length,
    total: docs.length,
  };
}

function cellNote(doc: CaseHandlingApplicantDocument | undefined, locale: CaseHandlingChatLocale): string {
  const detail = String(doc?.detail || '').trim();
  if (!detail || /^(v|✓|✔|וי)$/i.test(detail)) return '';
  return localizeCaseHandlingDetail(detail, locale);
}

function hasHebrew(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function ApplicantNameBlock({
  name,
  birthDate,
  birthdateLabel,
}: {
  name: string;
  birthDate?: string;
  birthdateLabel: string;
}) {
  const dob = String(birthDate || '').trim();
  return (
    <div className="min-w-0">
      <p className="font-semibold text-[#16161d]">{name}</p>
      {dob ? (
        <p className="mt-0.5 text-[11px] font-medium text-[#9ca3af]">
          {birthdateLabel}: {dob}
        </p>
      ) : null}
    </div>
  );
}

function ReferenceBox({ value }: { value?: string }) {
  const text = String(value || '').trim();
  if (!text) {
    return <span className="text-[#c4c4cc]">—</span>;
  }
  return (
    <span className="inline-flex max-w-full items-center rounded-2xl border border-[rgba(20,20,30,0.10)] bg-[#f7f7f9] px-3 py-2 text-start text-sm font-semibold leading-5 text-[#16161d]">
      {text}
    </span>
  );
}

function stageDef(
  kind: 'german' | 'austrian',
  slug: string | null | undefined,
): GermanPortalStageDef | AustrianPortalStageDef | undefined {
  const stages = kind === 'austrian' ? AUSTRIAN_PORTAL_STAGES : GERMAN_PORTAL_STAGES;
  return stages.find((stage) => stage.slug === slug);
}

const PortalApplicantsPage: React.FC<Props> = ({
  onBack,
  kind = 'german',
  currentStageSlug = null,
  stageLoaded = true,
}) => {
  const { t, i18n } = useTranslation();
  const locale = portalLocale(i18n.language || 'en');
  const tableDir = locale === 'he' ? 'rtl' : 'ltr';
  const canEdit = usePortalStaffCanEdit();
  const showProgressInsteadOfDocs = !canEdit && citizenshipPortalDispatchedOrLater(currentStageSlug);
  const currentStage = stageDef(kind, currentStageSlug);
  const progressLabel =
    currentStageSlug === 'applications_dispatched' || !currentStage
      ? t('applicantsPanel.submittedToAuthorities')
      : locale === 'he'
        ? currentStage.labelHe
        : currentStage.labelEn;
  const progressColor = currentStage?.color || '#0ea5e9';
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [applicants, setApplicants] = useState<CaseHandlingApplicant[]>([]);
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(new Set());
  const [hidingKey, setHidingKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    portalGetCaseHandlingSheets()
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setLoadError('unavailable');
          setApplicants([]);
          setHiddenKeys(new Set());
          return;
        }
        try {
          setApplicants(extractCaseHandlingApplicants(result.sheets));
          setHiddenKeys(new Set(result.hiddenKeys ?? []));
        } catch (error) {
          console.error('Failed to read Case Handling applicants', error);
          setLoadError('unavailable');
          setApplicants([]);
          setHiddenKeys(new Set());
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError('unavailable');
        setApplicants([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleApplicants = useMemo(() => {
    if (canEdit) return applicants;
    return applicants.filter((row) => !hiddenKeys.has(applicantKey(row)));
  }, [applicants, canEdit, hiddenKeys]);

  const documentColumns = useMemo(
    () => collectApplicantDocumentColumns(visibleApplicants, locale),
    [locale, visibleApplicants],
  );
  const showReferenceColumn = visibleApplicants.some((row) => Boolean(row.referenceNumber));

  const toggleHidden = async (row: CaseHandlingApplicant, hidden: boolean) => {
    const key = applicantKey(row);
    if (!key || hidingKey) return;
    setHidingKey(key);
    try {
      const result = await portalStaffSetCaseHandlingApplicantHidden({
        applicantKey: key,
        hidden,
      });
      if (!result.ok) {
        toast.error(result.error || t('staffEdit.saveFailed'));
        return;
      }
      setHiddenKeys((current) => {
        const next = new Set(current);
        if (hidden) next.add(key);
        else next.delete(key);
        return next;
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('staffEdit.saveFailed'));
    } finally {
      setHidingKey(null);
    }
  };

  return (
    <div
      dir={tableDir}
      className={`${PORTAL_DASHBOARD_CONTAINER} space-y-6 pt-2 md:space-y-8 md:pt-4`}
    >
      <header className="space-y-4">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#5c5c66] hover:text-[#16161d]"
          onClick={onBack}
        >
          <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" />
          {t('applicantsPanel.back')}
        </button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#16161d] md:text-3xl">
            {t('applicantsPanel.title')}
          </h1>
          <p className="mt-1 text-sm text-[#747684] md:text-[15px]">
            {t(showProgressInsteadOfDocs ? 'applicantsPanel.subtitleProgress' : 'applicantsPanel.subtitle')}
          </p>
        </div>
        {!loading && visibleApplicants.length && !showProgressInsteadOfDocs ? (
          <div className="flex flex-wrap gap-2 text-xs font-medium">
            <span className={`rounded-full px-2.5 py-1 ${badgeClass('received')}`}>
              {t('applicantsPanel.legendReceived')}
            </span>
            <span className={`rounded-full px-2.5 py-1 ${badgeClass('outstanding')}`}>
              {t('applicantsPanel.legendOutstanding')}
            </span>
            <span className={`rounded-full px-2.5 py-1 ${badgeClass('in_progress')}`}>
              {t('applicantsPanel.legendInProgress')}
            </span>
          </div>
        ) : null}
      </header>

      {loading || (!canEdit && !stageLoaded) ? (
        <PortalLoading />
      ) : loadError === 'unavailable' ? (
        <p className="rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-8 text-sm text-[#747684] shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
          {t('applicantsPanel.unavailable')}
        </p>
      ) : !visibleApplicants.length ? (
        <p className="rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white px-5 py-8 text-sm text-[#747684] shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
          {t('applicantsPanel.empty')}
        </p>
      ) : showProgressInsteadOfDocs ? (
        <section className="overflow-hidden rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
          <div className="overflow-x-auto" dir={tableDir}>
            <table dir={tableDir} className="min-w-full border-collapse text-start text-sm">
              <thead>
                <tr className="border-b border-[rgba(20,20,30,0.08)] bg-[#fafafb] text-start">
                  <th className="px-5 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                    {t('applicantsPanel.applicant')}
                  </th>
                  {showReferenceColumn ? (
                    <th className="px-5 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                      {t('applicantsPanel.officialReference')}
                    </th>
                  ) : null}
                  <th className="px-5 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                    {t('applicantsPanel.status')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleApplicants.map((applicant, index) => {
                  const name = applicantDisplayName(applicant, locale);
                  const key = applicantKey(applicant);
                  return (
                    <tr
                      key={`${key || name}-progress-${index}`}
                      className="border-b border-[rgba(20,20,30,0.06)] last:border-b-0"
                    >
                      <th className="px-5 py-4 text-start align-middle">
                        <ApplicantNameBlock
                          name={name || t('applicantsPanel.title')}
                          birthDate={applicant.birthDate}
                          birthdateLabel={t('applicantsPanel.birthdate')}
                        />
                      </th>
                      {showReferenceColumn ? (
                        <td className="px-5 py-4">
                          <ReferenceBox value={applicant.referenceNumber} />
                        </td>
                      ) : null}
                      <td className="px-5 py-4">
                        <span
                          className="inline-flex max-w-full items-center rounded-2xl border px-3.5 py-2.5 text-start text-sm font-semibold leading-5"
                          style={{
                            backgroundColor: `${progressColor}18`,
                            borderColor: `${progressColor}55`,
                            color: progressColor,
                          }}
                        >
                          {progressLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <>
          {documentColumns.length || showReferenceColumn ? (
            <section className="overflow-hidden rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white shadow-[0_12px_32px_rgba(15,23,42,0.05)]">
              <div className="overflow-x-auto" dir={tableDir}>
                <table dir={tableDir} className="min-w-full border-collapse text-start text-sm">
                  <thead>
                    <tr className="border-b border-[rgba(20,20,30,0.08)] bg-[#fafafb] text-start">
                      <th className="sticky start-0 z-[1] min-w-[12rem] bg-[#fafafb] px-4 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                        {t('applicantsPanel.applicant')}
                      </th>
                      {showReferenceColumn ? (
                        <th className="min-w-[11rem] px-3 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                          {t('applicantsPanel.officialReference')}
                        </th>
                      ) : null}
                      {documentColumns.map((column) => (
                        <th
                          key={column.key}
                          className="min-w-[7.5rem] px-3 py-3 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]"
                        >
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleApplicants.map((applicant, index) => {
                      const name = applicantDisplayName(applicant, locale);
                      const key = applicantKey(applicant);
                      const hidden = hiddenKeys.has(key);
                      return (
                        <tr
                          key={`${key || name}-${index}`}
                          className={`border-b border-[rgba(20,20,30,0.06)] last:border-b-0 ${hidden ? 'opacity-55' : ''}`}
                        >
                          <th className="sticky start-0 bg-white px-4 py-3 text-start">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <ApplicantNameBlock
                                  name={name || t('applicantsPanel.title')}
                                  birthDate={applicant.birthDate}
                                  birthdateLabel={t('applicantsPanel.birthdate')}
                                />
                                {canEdit && hidden ? (
                                  <p className="mt-0.5 text-[11px] font-medium text-[#9ca3af]">
                                    {t('applicantsPanel.hiddenFromClients')}
                                  </p>
                                ) : null}
                              </div>
                              {canEdit && key ? (
                                <HideButton
                                  name={name}
                                  hidden={hidden}
                                  disabled={hidingKey === key}
                                  onClick={() => void toggleHidden(applicant, !hidden)}
                                />
                              ) : null}
                            </div>
                          </th>
                          {showReferenceColumn ? (
                            <td className="px-3 py-3 text-start">
                              <ReferenceBox value={applicant.referenceNumber} />
                            </td>
                          ) : null}
                          {documentColumns.map((column) => {
                            const doc = applicantDocumentByColumn(applicant, column.key);
                            if (!doc || doc.status === 'not_relevant') {
                              return (
                                <td key={column.key} className="px-3 py-3 text-start text-[#c4c4cc]">
                                  —
                                </td>
                              );
                            }
                            const note = cellNote(doc, locale);
                            return (
                              <td key={column.key} className="px-3 py-3 text-start">
                                <span
                                  title={note || undefined}
                                  className={`inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${badgeClass(doc.status)}`}
                                >
                                  {caseHandlingStatusLabelLocalized(doc.status, locale)}
                                </span>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[#747684]">
              {t('applicantsPanel.perApplicant')}
            </h2>
            {visibleApplicants.map((applicant, index) => {
              const name = applicantDisplayName(applicant, locale);
              const key = applicantKey(applicant);
              const hidden = hiddenKeys.has(key);
              const docs = relevantDocuments(applicant);
              const counts = statusCounts(applicant);
              return (
                <article
                  key={`${key || name}-detail-${index}`}
                  className={`overflow-hidden rounded-3xl border border-[rgba(20,20,30,0.06)] bg-white shadow-[0_12px_32px_rgba(15,23,42,0.05)] ${hidden ? 'opacity-55' : ''}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[rgba(20,20,30,0.06)] px-5 py-4">
                    <div className="min-w-0">
                      <h3 className="text-lg font-semibold text-[#16161d]">
                        {name || t('applicantsPanel.title')}
                      </h3>
                      {applicant.birthDate ? (
                        <p className="mt-0.5 text-xs font-medium text-[#9ca3af]">
                          {t('applicantsPanel.birthdate')}: {applicant.birthDate}
                        </p>
                      ) : null}
                      {canEdit && hidden ? (
                        <p className="mt-0.5 text-[11px] font-medium text-[#9ca3af]">
                          {t('applicantsPanel.hiddenFromClients')}
                        </p>
                      ) : null}
                      {applicant.referenceNumber ? (
                        <div className="mt-2">
                          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#747684]">
                            {t('applicantsPanel.officialReference')}
                          </p>
                          <div className="mt-1">
                            <ReferenceBox value={applicant.referenceNumber} />
                          </div>
                        </div>
                      ) : null}
                      {counts.total ? (
                        <p className="mt-1 text-xs text-[#747684]">
                          {t('applicantsPanel.summaryCounts', {
                            received: counts.received,
                            outstanding: counts.outstanding,
                            inProgress: counts.inProgress,
                          })}
                        </p>
                      ) : null}
                    </div>
                    {canEdit && key ? (
                      <HideButton
                        name={name}
                        hidden={hidden}
                        disabled={hidingKey === key}
                        onClick={() => void toggleHidden(applicant, !hidden)}
                      />
                    ) : null}
                  </div>
                  {docs.length ? (
                    <div className="overflow-x-auto" dir={tableDir}>
                      <table dir={tableDir} className="min-w-full border-collapse text-start text-sm">
                        <thead>
                          <tr className="bg-[#fafafb] text-start">
                            <th className="px-5 py-2.5 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                              {t('applicantsPanel.document')}
                            </th>
                            <th className="px-5 py-2.5 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                              {t('applicantsPanel.status')}
                            </th>
                            <th className="px-5 py-2.5 text-start text-xs font-semibold tracking-[0.04em] text-[#747684]">
                              {t('applicantsPanel.detail')}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {docs.map((doc) => {
                            const note = cellNote(doc, locale);
                            return (
                              <tr
                                key={`${applicantDocumentColumnKey(doc.column)}-${doc.status}`}
                                className="border-t border-[rgba(20,20,30,0.06)]"
                              >
                                <td className="px-5 py-3 text-start font-medium text-[#16161d]">
                                  {applicantDocumentLabel(doc, locale) || doc.column}
                                </td>
                                <td className="px-5 py-3 text-start">
                                  <span
                                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 ${badgeClass(doc.status)}`}
                                  >
                                    {caseHandlingStatusLabelLocalized(doc.status, locale)}
                                  </span>
                                </td>
                                <td
                                  dir={note && hasHebrew(note) ? 'rtl' : 'ltr'}
                                  lang={note && hasHebrew(note) ? 'he' : undefined}
                                  className="px-5 py-3 text-start text-[#5c5c66]"
                                >
                                  {note || '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="px-5 py-6 text-sm text-[#9ca3af]">{t('applicantsPanel.noDocuments')}</p>
                  )}
                </article>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
};

function HideButton({
  name,
  hidden,
  disabled,
  onClick,
}: {
  name: string;
  hidden: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-xs min-h-8 shrink-0 gap-1 px-2 font-medium text-[#6b7280]"
      disabled={disabled}
      onClick={onClick}
      aria-label={
        hidden
          ? t('applicantsPanel.unhideAria', { name })
          : t('applicantsPanel.hideAria', { name })
      }
    >
      {hidden ? <EyeIcon className="h-4 w-4" /> : <EyeSlashIcon className="h-4 w-4" />}
      {hidden ? t('applicantsPanel.unhide') : t('applicantsPanel.hide')}
    </button>
  );
}

export default PortalApplicantsPage;
