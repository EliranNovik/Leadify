import { supabase } from '../supabase';
import type { LeadIntelligenceInsight } from './types';

const memory = new Map<string, LeadIntelligenceInsight>();

function storageKey(leadKey: string) {
  return `leadIntelligence:v1:${leadKey}`;
}

export function readLocalInsight(leadKey: string): LeadIntelligenceInsight | null {
  const cached = memory.get(leadKey);
  if (cached) return cached;
  try {
    const raw = window.localStorage.getItem(storageKey(leadKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LeadIntelligenceInsight;
    if (!parsed || typeof parsed !== 'object' || !parsed.status) return null;
    memory.set(leadKey, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function writeLocalInsight(leadKey: string, insight: LeadIntelligenceInsight) {
  memory.set(leadKey, insight);
  try {
    window.localStorage.setItem(storageKey(leadKey), JSON.stringify(insight));
  } catch {
    // The panel still holds the result in memory for this visit.
  }
}

export async function readSavedInsight(leadKey: string): Promise<LeadIntelligenceInsight | null> {
  const local = readLocalInsight(leadKey);
  const { data, error } = await supabase
    .from('ai_lead_insights')
    .select('insight')
    .eq('lead_key', leadKey)
    .maybeSingle();
  if (error || !data?.insight) return local;
  const remote = data.insight as LeadIntelligenceInsight;
  if (!remote?.status) return local;
  if (!local?.analyzedAt) {
    writeLocalInsight(leadKey, remote);
    return remote;
  }
  const remoteAt = Date.parse(remote.analyzedAt || '') || 0;
  const localAt = Date.parse(local.analyzedAt || '') || 0;
  const winner = remoteAt >= localAt ? remote : local;
  writeLocalInsight(leadKey, winner);
  return winner;
}

export async function writeSavedInsight(leadKey: string, insight: LeadIntelligenceInsight) {
  writeLocalInsight(leadKey, insight);
  const { error } = await supabase.from('ai_lead_insights').upsert(
    {
      lead_key: leadKey,
      insight,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'lead_key' },
  );
  if (error) {
    console.warn('[lead-intelligence] saved locally; database snapshot was not written', error.message);
  }
}
