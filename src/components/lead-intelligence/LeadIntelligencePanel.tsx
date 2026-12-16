import { ChevronDownIcon, SparklesIcon } from '@heroicons/react/24/outline';
import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  analyzeLeadIntelligence,
  leadIntelligenceKey,
  loadLeadIntelligence,
  stageInsight,
} from '../../lib/leadIntelligence/runLeadIntelligence';
import type { LeadStageSnapshot } from '../../lib/leadIntelligence/stageExpectations';
import { writeSavedInsight } from '../../lib/leadIntelligence/storage';
import { findingPage } from '../../lib/leadIntelligence/findingPage';
import { draftRequestFromInsight, queueLeadIntelligenceDraft } from '../../lib/leadIntelligence/draftRequest';
import { nextStepsFromText } from '../../lib/leadIntelligence/nextSteps';
import { hideSettledHandlerWork } from '../../lib/leadIntelligence/settledRoles';
import { loadStaleAgreement, type StaleAgreement } from '../../lib/leadIntelligence/staleAgreement';
import type { LeadIntelligenceInsight } from '../../lib/leadIntelligence/types';
import LeadIntelligenceModal from './LeadIntelligenceModal';
import StaleAgreementBanner from './StaleAgreementBanner';
import SummaryBrief from './SummaryBrief';

type Props = {
  client: LeadStageSnapshot & { name?: string | null };
  stageName: string;
  onOpenInteractions: () => void;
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

const DOCK_KEY = 'leadIntelligenceDock';

export default function LeadIntelligencePanel({ client, stageName, onOpenInteractions, onOpenPage }: Props) {
  const [insight, setInsight] = useState<LeadIntelligenceInsight>(() => stageInsight(client, stageName));
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dock, setDock] = useState<'open' | 'icon'>(() => {
    try {
      return sessionStorage.getItem(DOCK_KEY) === 'open' ? 'open' : 'icon';
    } catch {
      return 'icon';
    }
  });
  const [hovering, setHovering] = useState(false);
  const [staleAgreement, setStaleAgreement] = useState<StaleAgreement | null>(null);
  const expanded = dock === 'open' || hovering;

  const setDockMode = (next: 'open' | 'icon') => {
    setDock(next);
    if (next === 'icon') setHovering(false);
    try {
      sessionStorage.setItem(DOCK_KEY, next);
    } catch {
      // The button still collapses for this visit.
    }
  };

  useEffect(() => {
    let cancelled = false;
    setInsight(stageInsight(client, stageName));
    loadLeadIntelligence(client, stageName).then((saved) => {
      if (!cancelled) setInsight(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [client.id, client.stage, stageName]);

  useEffect(() => {
    let cancelled = false;
    setStaleAgreement(null);
    loadStaleAgreement(client, stageName).then((row) => {
      if (!cancelled) setStaleAgreement(row);
    });
    return () => {
      cancelled = true;
    };
  }, [client.id, client.stage, stageName]);

  const view = hideSettledHandlerWork(insight, client);
  const visibleMissed = view.missed.filter((row) => !view.dismissedIds.includes(row.id));
  const visibleOutstanding = view.outstanding.filter((row) => !view.dismissedIds.includes(row.id));
  const onTrack = insight.status === 'on_track' && visibleMissed.length === 0 && visibleOutstanding.length === 0;
  const attention = !onTrack && insight.status !== 'uncertain';

  const draftResponse = () => {
    const remarks = draftRequestFromInsight(view);
    queueLeadIntelligenceDraft(remarks);
    setOpen(false);
    setDockMode('icon');
    toast('Writing the email draft…');
    onOpenInteractions();
  };

  const run = async (deep: boolean) => {
    setRefreshing(true);
    try {
      const next = await analyzeLeadIntelligence({
        lead: client,
        stageName,
        deep,
        dismissedIds: insight.dismissedIds,
      });
      setInsight(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not analyze this lead');
    } finally {
      setRefreshing(false);
    }
  };

  const dismiss = (id: string) => {
    const next = { ...insight, dismissedIds: Array.from(new Set([...insight.dismissedIds, id])) };
    setInsight(next);
    void writeSavedInsight(leadIntelligenceKey(client), next);
  };

  const attentionCount = visibleMissed.length + visibleOutstanding.length;

  return (
    <>
      <div
        className="fixed bottom-24 right-4 z-[46] md:bottom-6 md:right-6"
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
      >
        {expanded ? (
      <section className="flex max-h-[min(70vh,36rem)] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl bg-[#f9fafb] text-gray-900 shadow-[0_24px_70px_rgba(15,23,42,0.22)] dark:bg-[#121316] dark:text-[#f0f0f2]">
        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/40 bg-white/45 px-4 py-3 backdrop-blur-md dark:border-white/10 dark:bg-[#121316]/45">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
              style={{ background: 'linear-gradient(90deg, #6366f1 0%, #38bdf8 100%)' }}
            >
              <SparklesIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0 leading-tight">
              <h2 className="text-sm font-bold tracking-tight">Lead Intelligence</h2>
              <p className="truncate text-[11px] text-gray-500 dark:text-[#9a9da6]">{stageName || 'No stage'}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-flex h-5 items-center rounded-full px-2 text-[10px] font-bold uppercase tracking-wide ${
                onTrack
                  ? 'bg-emerald-50 text-emerald-700'
                  : insight.status === 'uncertain'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-gray-100 text-[#3b28c7] dark:bg-[#3a3d45] dark:text-[#c4b5fd]'
              }`}
            >
              {onTrack ? 'On track' : insight.status === 'uncertain' ? 'Check' : 'Attention'}
            </span>
            <button
              type="button"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-gray-600 transition hover:bg-gray-200 dark:bg-[#2a2c32] dark:text-[#c5c7ce] dark:hover:bg-[#32343a]"
              title="Hide"
              aria-label="Hide lead intelligence"
              onClick={() => setDockMode('icon')}
            >
              <ChevronDownIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="space-y-3 px-3.5 py-3">
          {staleAgreement ? <StaleAgreementBanner days={staleAgreement.days} /> : null}
          <SummaryBrief summary={view.summary} />

          {onTrack ? (
            <p className="rounded-2xl bg-white px-4 py-3 text-sm font-medium text-emerald-700 dark:bg-[#1c1e22]">
              On track. Nothing outstanding in the latest check.
            </p>
          ) : (
            <div className="grid gap-3">
              <div className="rounded-2xl bg-white p-3.5 dark:bg-[#1c1e22]">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Missed interactions</p>
                  <span className="text-xs font-semibold text-gray-700 dark:text-[#e6e7eb]">{visibleMissed.length}</span>
                </div>
                <ul className="mt-3 space-y-3">
                  {visibleMissed.length === 0 ? (
                    <li className="text-sm text-gray-500">None in this check.</li>
                  ) : (
                    visibleMissed.slice(0, 3).map((row) => (
                      <li key={row.id}>
                        <p className="text-sm font-medium text-gray-900 dark:text-[#f0f0f2]">{row.title}</p>
                        <p className="text-xs leading-5 text-gray-500 dark:text-[#9a9da6]">{row.detail}</p>
                        {row.when ? <p className="text-[11px] text-gray-400">{row.when}</p> : null}
                      </li>
                    ))
                  )}
                </ul>
              </div>
              <div className="rounded-2xl bg-white p-3.5 dark:bg-[#1c1e22]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Missing and outstanding</p>
                <ul className="mt-3 space-y-3">
                  {visibleOutstanding.length === 0 ? (
                    <li className="text-sm text-gray-500">None in this check.</li>
                  ) : (
                    visibleOutstanding.slice(0, 3).map((row) => {
                      const page = findingPage(row);
                      return (
                        <li key={row.id}>
                          <p className="text-sm font-medium text-gray-900 dark:text-[#f0f0f2]">{row.title}</p>
                          <p className="text-xs leading-5 text-gray-500 dark:text-[#9a9da6]">{row.detail}</p>
                          {page ? (
                            <button
                              type="button"
                              className="mt-1.5 inline-flex h-6 items-center rounded-full border border-[#6366f1]/40 bg-white px-2.5 text-[11px] font-semibold text-[#4338ca] transition hover:bg-[#eef2ff] dark:bg-transparent dark:text-[#c7d2fe]"
                              onClick={() => onOpenPage(page.id)}
                            >
                              {page.label}
                            </button>
                          ) : null}
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-white px-3.5 py-3 dark:bg-[#1c1e22]">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Next action</p>
            {nextStepsFromText(view.nextAction, view.nextSteps).length === 0 ? (
              <p className="mt-2 text-sm leading-5 text-gray-500 dark:text-[#9a9da6]">
                Check lead again. The next step will be what to write or change.
              </p>
            ) : (
            <ol className="mt-2 space-y-2.5">
              {nextStepsFromText(view.nextAction, view.nextSteps).map((step, index) => (
                <li key={`${step.title}-${index}`} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#eef2ff] text-[11px] font-bold text-[#4338ca] dark:bg-[#312e81]/50 dark:text-[#c7d2fe]">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-5 text-gray-900 dark:text-[#f0f0f2]">{step.title}</p>
                    {step.detail ? <p className="text-xs leading-5 text-gray-500 dark:text-[#9a9da6]">{step.detail}</p> : null}
                  </div>
                </li>
              ))}
            </ol>
            )}
            {attention ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="inline-flex h-8 items-center rounded-full px-3.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
                  style={{ background: 'linear-gradient(90deg, #6366f1 0%, #38bdf8 100%)' }}
                  onClick={draftResponse}
                >
                  Draft response
                </button>
                <button
                  type="button"
                  className="inline-flex h-8 items-center rounded-full bg-gray-100 px-3.5 text-xs font-semibold text-gray-600 transition hover:bg-gray-200 dark:bg-[#2a2c32] dark:text-[#e6e7eb] dark:hover:bg-[#32343a]"
                  onClick={onOpenInteractions}
                >
                  Create task
                </button>
              </div>
            ) : null}
          </div>
        </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-gray-200/80 bg-white px-3 py-2.5 dark:border-[#2a2c32] dark:bg-[#1c1e22]">
          <p className="shrink-0 text-[11px] leading-none text-gray-400">{formatWhen(insight.analyzedAt)}</p>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              className="inline-flex h-8 items-center rounded-full bg-gray-100 px-3 text-xs font-semibold text-gray-600 transition hover:bg-gray-200 disabled:opacity-50 dark:bg-[#2a2c32] dark:text-[#e6e7eb] dark:hover:bg-[#32343a]"
              disabled={refreshing}
              onClick={() => void run(true)}
            >
              Deep
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center rounded-full bg-gray-100 px-3 text-xs font-semibold text-gray-600 transition hover:bg-gray-200 dark:bg-[#2a2c32] dark:text-[#e6e7eb] dark:hover:bg-[#32343a]"
              onClick={() => setOpen(true)}
            >
              Full view
            </button>
            <button
              type="button"
              className="inline-flex h-8 items-center rounded-full border border-[#6366f1] bg-white px-3.5 text-xs font-semibold text-[#4338ca] transition hover:bg-[#eef2ff] disabled:opacity-60 dark:border-[#818cf8] dark:bg-transparent dark:text-[#c7d2fe] dark:hover:bg-[#312e81]/40"
              disabled={refreshing}
              onClick={() => void run(false)}
            >
              {refreshing ? 'Checking…' : 'Check lead'}
            </button>
          </div>
        </div>
      </section>
        ) : (
          <button
            type="button"
            className={`relative flex h-14 w-14 items-center justify-center rounded-full text-white shadow-[0_12px_30px_rgba(99,102,241,0.35)] transition hover:brightness-110 ${
              staleAgreement ? 'ring-4 ring-red-600' : ''
            }`}
            aria-label="Open lead intelligence"
            title="Lead Intelligence"
            style={{ background: 'linear-gradient(90deg, #6366f1 0%, #38bdf8 100%)' }}
            onClick={() => setDockMode('open')}
          >
            <SparklesIcon className="h-7 w-7" />
            {attentionCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold text-white">
                {attentionCount > 9 ? '9+' : attentionCount}
              </span>
            ) : null}
          </button>
        )}
      </div>
      {open ? (
        <LeadIntelligenceModal
          insight={view}
          staleAgreement={staleAgreement}
          refreshing={refreshing}
          onClose={() => setOpen(false)}
          onRefresh={() => void run(false)}
          onDeep={() => void run(true)}
          onDismiss={dismiss}
          onDraft={draftResponse}
          onTask={() => {
            setOpen(false);
            onOpenInteractions();
          }}
          onOpenPage={(tabId) => {
            setOpen(false);
            onOpenPage(tabId);
          }}
        />
      ) : null}
    </>
  );
}
