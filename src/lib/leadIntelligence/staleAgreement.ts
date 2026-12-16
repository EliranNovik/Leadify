import { fetchLeadPriceOffers } from '../leadPriceOfferVersions';
import { areStagesEquivalent, getStageName, hasPassedSignedAgreementStage } from '../stageUtils';
import { supabase } from '../supabase';
import type { LeadStageSnapshot } from './stageExpectations';

/** An unsigned offer and agreement that have been out at least this long. */
const LONG_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export type StaleAgreement = {
  days: number;
};

type LeadRow = LeadStageSnapshot & {
  stage_changed_at?: string | null;
  proposal_total?: number | null;
  proposal?: number | null;
};

function declined(stage: unknown, stageName: string): boolean {
  if (Number(stage) === 51 || Number(stage) === 91) return true;
  const name = stageName || getStageName(String(stage ?? ''));
  return areStagesEquivalent(name, 'Client declined') || areStagesEquivalent(name, 'client_declined');
}

function agreementSentStage(stage: unknown, stageName: string): boolean {
  const id = Number(stage);
  if (id === 50 || id === 55) return true;
  const name = stageName || getStageName(String(stage ?? ''));
  return (
    areStagesEquivalent(name, 'Mtng sum+Agreement sent') ||
    areStagesEquivalent(name, 'offer_sent') ||
    areStagesEquivalent(name, 'Offer sent')
  );
}

function isSigned(row: { signed_at?: unknown; status?: unknown }): boolean {
  return Boolean(row.signed_at) || String(row.status || '').toLowerCase() === 'signed';
}

function times(values: Array<string | null | undefined>): number[] {
  return values
    .map((value) => Date.parse(String(value || '')))
    .filter((value) => Number.isFinite(value) && value <= Date.now());
}

/**
 * Before Client signed, once an offer and an agreement link are out, a wait of two weeks
 * or more is called out on its own. A signed contract or a later stage clears it.
 */
export async function loadStaleAgreement(lead: LeadRow, stageName: string): Promise<StaleAgreement | null> {
  if (hasPassedSignedAgreementStage(lead.stage) || declined(lead.stage, stageName)) return null;
  const rawId = String(lead.id ?? '').replace(/^legacy_/i, '').trim();
  if (!rawId) return null;
  const legacy = lead.lead_type === 'legacy' || String(lead.id ?? '').startsWith('legacy_');
  const stageSaysSent = agreementSentStage(lead.stage, stageName);

  const contractQuery = legacy
    ? supabase
        .from('contracts')
        .select('status, signed_at, public_token, created_at')
        .eq('legacy_id', rawId)
        .is('archived_at', null)
        .order('created_at', { ascending: true })
        .limit(8)
    : supabase
        .from('contracts')
        .select('status, signed_at, public_token, created_at')
        .eq('client_id', rawId)
        .is('archived_at', null)
        .order('created_at', { ascending: true })
        .limit(8);

  const [contractsRes, offers] = await Promise.all([
    contractQuery,
    fetchLeadPriceOffers(lead).catch(() => []),
  ]);

  const contracts = contractsRes.data || [];
  if (contracts.some((row) => isSigned(row))) return null;
  const unsigned = contracts.filter((row) => !isSigned(row));
  const linkSent = unsigned.some((row) => String(row.public_token || '').trim()) || stageSaysSent;
  if (!linkSent) return null;

  const proposal = Number(lead.proposal_total ?? lead.proposal);
  const offerSent = offers.length > 0 || (Number.isFinite(proposal) && proposal > 0) || stageSaysSent;
  if (!offerSent) return null;

  const agreementTimes = times(unsigned.map((row) => (row.created_at ? String(row.created_at) : '')));
  const offerTimes = times(offers.map((row) => row.sentAt));
  let started: number | null = null;
  if (agreementTimes.length && offerTimes.length) started = Math.max(Math.min(...agreementTimes), Math.min(...offerTimes));
  else if (agreementTimes.length) started = Math.min(...agreementTimes);
  else if (offerTimes.length) started = Math.min(...offerTimes);
  else {
    const stageChanged = times([lead.stage_changed_at]);
    started = stageChanged.length ? Math.min(...stageChanged) : null;
  }
  if (started == null) return null;
  const days = Math.floor((Date.now() - started) / DAY_MS);
  if (days < LONG_DAYS) return null;
  return { days };
}
