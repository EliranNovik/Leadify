import { XMarkIcon } from '@heroicons/react/24/outline';
import { createPortal } from 'react-dom';
import { findingPage } from '../../lib/leadIntelligence/findingPage';
import { nextStepsFromText } from '../../lib/leadIntelligence/nextSteps';
import { expectationForStage } from '../../lib/leadIntelligence/stageExpectations';
import type { StaleAgreement } from '../../lib/leadIntelligence/staleAgreement';
import type { LeadIntelligenceInsight } from '../../lib/leadIntelligence/types';
import StaleAgreementBanner from './StaleAgreementBanner';
import SummaryBrief from './SummaryBrief';

type Props = {
  insight: LeadIntelligenceInsight;
  staleAgreement?: StaleAgreement | null;
  onClose: () => void;
  onRefresh: () => void;
  onDeep: () => void;
  refreshing: boolean;
  onDismiss: (id: string) => void;
  onDraft: () => void;
  onTask: () => void;
  onOpenPage: (tabId: string) => void;
};

function formatWhen(iso: string | null): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hr ago`;
  return new Date(then).toLocaleDateString();
}

export default function LeadIntelligenceModal({
  insight,
  staleAgreement,
  onClose,
  onRefresh,
  onDeep,
  refreshing,
  onDismiss,
  onDraft,
  onTask,
  onOpenPage,
}: Props) {
  const analyzedWhen = formatWhen(insight.analyzedAt);
  const expectation = expectationForStage(insight.stageId, insight.stageName);
  const missed = insight.missed.filter((row) => !insight.dismissedIds.includes(row.id));
  const outstanding = insight.outstanding.filter((row) => !insight.dismissedIds.includes(row.id));

  return createPortal(
    <div className="fixed inset-0 z-[1200] flex items-stretch justify-center bg-slate-950/45 p-0 sm:p-6" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl sm:h-auto sm:max-h-[92vh] sm:rounded-3xl dark:bg-base-100"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-intelligence-title"
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/40 bg-white/45 px-5 py-4 backdrop-blur-md sm:px-8 dark:border-white/10 dark:bg-[#121316]/45">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-700">Lead Intelligence</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="lead-intelligence-title" className="text-2xl font-semibold text-slate-900 dark:text-base-content">
                Full analysis
              </h2>
              {analyzedWhen ? <p className="text-sm text-slate-500">{analyzedWhen}</p> : null}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm btn-circle" onClick={onClose} aria-label="Close">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-6 px-5 py-6 sm:px-8">
          {staleAgreement ? <StaleAgreementBanner days={staleAgreement.days} /> : null}
          <section className="rounded-2xl bg-slate-50 p-5 dark:bg-base-200">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Current stage</p>
            <p className="mt-1 text-lg font-semibold">{insight.stageName || 'Unknown stage'}</p>
            <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-base-content/80">{expectation.investigate}</p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-base-content/70">
              {expectation.expected.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
          <SummaryBrief summary={insight.summary} surface="page" />
          <section>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Missed interactions</h3>
            {missed.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">None listed.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {missed.map((row) => (
                  <li key={row.id} className="rounded-2xl border border-slate-200 p-4 dark:border-base-300">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{row.title}</p>
                        <p className="mt-1 text-sm text-slate-600 dark:text-base-content/70">{row.detail}</p>
                        {row.when ? <p className="mt-1 text-xs text-slate-400">{row.when}</p> : null}
                      </div>
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => onDismiss(row.id)}>Dismiss</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Missing and outstanding</h3>
            {outstanding.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">None listed.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {outstanding.map((row) => {
                  const page = findingPage(row);
                  return (
                    <li key={row.id} className="rounded-2xl border border-slate-200 p-4 dark:border-base-300">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">{row.title}</p>
                          <p className="mt-1 text-sm text-slate-600 dark:text-base-content/70">{row.detail}</p>
                        </div>
                        <button type="button" className="btn btn-ghost btn-xs shrink-0" onClick={() => onDismiss(row.id)}>Dismiss</button>
                      </div>
                      {page ? (
                        <div className="mt-3 flex justify-end">
                          <button
                            type="button"
                            className="inline-flex h-7 items-center rounded-full border border-[#6366f1] bg-white px-3 text-xs font-semibold text-[#4338ca] transition hover:bg-[#eef2ff]"
                            onClick={() => onOpenPage(page.id)}
                          >
                            {page.label}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="rounded-2xl border border-violet-200 bg-violet-50 p-5 dark:border-violet-900/40 dark:bg-violet-950/30">
            <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">Recommended next action</p>
            {nextStepsFromText(insight.nextAction, insight.nextSteps).length === 0 ? (
              <p className="mt-3 text-sm text-slate-600">Check lead again. The next step will be what to write or change.</p>
            ) : (
            <ol className="mt-3 space-y-3">
              {nextStepsFromText(insight.nextAction, insight.nextSteps).map((step, index) => (
                <li key={`${step.title}-${index}`} className="flex gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-[#4338ca]">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-base-content">{step.title}</p>
                    {step.detail ? <p className="text-sm text-slate-600 dark:text-base-content/70">{step.detail}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
                style={{ background: 'linear-gradient(90deg, #6366f1 0%, #38bdf8 100%)' }}
                onClick={onDraft}
              >
                Draft response
              </button>
              <button
                type="button"
                className="inline-flex h-9 items-center rounded-full bg-gray-100 px-4 text-sm font-semibold text-gray-600 transition hover:bg-gray-200"
                onClick={onTask}
              >
                Create task
              </button>
            </div>
          </section>
        </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4 sm:px-8 dark:border-base-300">
          <p className="text-xs text-slate-500">This agent recommends. It does not change the stage or send a message.</p>
          <div className="flex gap-2">
            <button
              type="button"
              className="inline-flex h-9 items-center rounded-full bg-gray-100 px-4 text-sm font-semibold text-gray-600 transition hover:bg-gray-200 disabled:opacity-50"
              disabled={refreshing}
              onClick={onDeep}
            >
              Deep analysis
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center rounded-full border border-[#6366f1] bg-white px-4 text-sm font-semibold text-[#4338ca] transition hover:bg-[#eef2ff] disabled:opacity-60"
              disabled={refreshing}
              onClick={onRefresh}
            >
              {refreshing ? 'Checking…' : 'Check lead'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
