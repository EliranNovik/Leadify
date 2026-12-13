import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { buildLeadSourcesOrFilter } from '../components/ExternalUserLeadsGraph';
import {
  fetchCurrentUserExternSourceIds,
  fetchMiscLeadsourcesByIds,
} from '../lib/externalUserSources';
import { phoneDigitsOnly } from '../lib/phoneSearchUtils';

export type ExternalHeaderLeadHit = {
  id: string;
  lead_number: string;
  name: string;
  email: string;
  phone: string;
  mobile: string;
  source: string;
  lead_type: 'new' | 'legacy';
  gclid?: string;
};

function escapeIlike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function quoteOr(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function buildMatchOr(query: string): string | null {
  const q = query.trim();
  if (!q) return null;
  const pattern = `%${escapeIlike(q)}%`;
  const quoted = quoteOr(pattern);
  const parts = [
    `name.ilike.${quoted}`,
    `email.ilike.${quoted}`,
    `lead_number.ilike.${quoted}`,
    `phone.ilike.${quoted}`,
    `mobile.ilike.${quoted}`,
  ];
  const digits = phoneDigitsOnly(q);
  if (digits.length >= 4 && digits !== q.replace(/\s/g, '')) {
    const digitPattern = quoteOr(`%${escapeIlike(digits)}%`);
    parts.push(`phone.ilike.${digitPattern}`, `mobile.ilike.${digitPattern}`);
  }
  return parts.join(',');
}

/** Match a Google click ID on utm_params, or inside the landing-page URL. */
function buildClickIdOr(query: string): string | null {
  const q = query.trim();
  if (q.length < 8) return null;
  const quoted = quoteOr(`%${q.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}%`);
  return [
    `utm_params->>gclid.ilike.${quoted}`,
    `utm_params->>lpurl.ilike.${quoted}`,
  ].join(',');
}

function gclidFromText(value: string): string {
  try {
    const found = new URL(value).searchParams.get('gclid');
    if (found) return found;
  } catch {
    const match = value.match(/[?&]gclid=([^&#]+)/i);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
  }
  return '';
}

function gclidFromRow(row: Record<string, unknown>): string {
  const utm = row.utm_params;
  if (!utm || typeof utm !== 'object' || Array.isArray(utm)) return '';
  const record = utm as Record<string, unknown>;
  if (typeof record.gclid === 'string' && record.gclid.trim()) return record.gclid.trim();
  for (const key of ['lpurl', 'url', 'source_url']) {
    const raw = record[key];
    if (typeof raw !== 'string') continue;
    const found = gclidFromText(raw);
    if (found) return found;
  }
  return '';
}

function mapNewRow(row: Record<string, unknown>): ExternalHeaderLeadHit {
  const gclid = gclidFromRow(row);
  return {
    id: String(row.id ?? ''),
    lead_number: String(row.lead_number ?? row.id ?? ''),
    name: String(row.name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    mobile: String(row.mobile ?? ''),
    source: String(row.source ?? ''),
    lead_type: 'new',
    ...(gclid ? { gclid } : {}),
  };
}

function mapLegacyRow(row: Record<string, unknown>): ExternalHeaderLeadHit {
  const id = String(row.id ?? '');
  return {
    id: id ? `legacy_${id}` : '',
    lead_number: String(row.id ?? ''),
    name: String(row.name ?? ''),
    email: String(row.email ?? ''),
    phone: String(row.phone ?? ''),
    mobile: String(row.mobile ?? ''),
    source: String(row.source ?? ''),
    lead_type: 'legacy',
  };
}

export function useExternalLeadHeaderSearch(query: string) {
  const [results, setResults] = useState<ExternalHeaderLeadHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    const digits = phoneDigitsOnly(trimmed);
    const minOk = /^\d+$/.test(trimmed) ? digits.length >= 4 : trimmed.length >= 2;
    if (!minOk) {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const handle = window.setTimeout(() => {
      void (async () => {
        setLoading(true);
        try {
          const sourceIds = await fetchCurrentUserExternSourceIds();
          if (cancelled) return;
          if (sourceIds.length === 0) {
            setResults([]);
            return;
          }
          const sources = await fetchMiscLeadsourcesByIds(sourceIds);
          if (cancelled) return;
          const sourceNames = sources.map((s) => s.name).filter(Boolean);
          const sourceOr = buildLeadSourcesOrFilter(sourceIds, sourceNames);
          const matchOr = buildMatchOr(trimmed);
          if (!sourceOr || !matchOr) {
            setResults([]);
            return;
          }

          const newQuery = supabase
            .from('leads')
            .select('id, lead_number, name, email, phone, mobile, source, utm_params')
            .or(sourceOr)
            .or(matchOr)
            .order('created_at', { ascending: false })
            .limit(12);

          const clickIdOr = buildClickIdOr(trimmed);
          const clickQuery = clickIdOr
            ? supabase
                .from('leads')
                .select('id, lead_number, name, email, phone, mobile, source, utm_params')
                .or(sourceOr)
                .or(clickIdOr)
                .order('created_at', { ascending: false })
                .limit(12)
            : null;

          const legacyMatch = /^\d+$/.test(trimmed) ? `${matchOr},id.eq.${trimmed}` : matchOr;
          const legacyQuery = supabase
            .from('leads_lead')
            .select('id, name, email, phone, mobile, source')
            .or(sourceOr)
            .or(legacyMatch)
            .order('cdate', { ascending: false })
            .limit(12);

          const [newRes, legacyRes, clickRes] = await Promise.all([
            newQuery,
            legacyQuery,
            clickQuery ?? Promise.resolve({ data: [] as unknown[] }),
          ]);
          if (cancelled) return;
          if (clickRes && 'error' in clickRes && clickRes.error) {
            console.error('External header click-id search failed:', clickRes.error);
          }
          const hits: ExternalHeaderLeadHit[] = [];
          for (const row of newRes.data || []) hits.push(mapNewRow(row as Record<string, unknown>));
          for (const row of ('data' in clickRes ? clickRes.data : []) || []) {
            hits.push(mapNewRow(row as Record<string, unknown>));
          }
          for (const row of legacyRes.data || []) hits.push(mapLegacyRow(row as Record<string, unknown>));
          const seen = new Map<string, ExternalHeaderLeadHit>();
          for (const hit of hits) {
            if (!hit.id) continue;
            const prev = seen.get(hit.id);
            if (!prev) seen.set(hit.id, hit);
            else if (!prev.gclid && hit.gclid) prev.gclid = hit.gclid;
          }
          setResults(Array.from(seen.values()));
        } catch (error) {
          console.error('External header lead search failed:', error);
          if (!cancelled) setResults([]);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query]);

  return { results, loading };
}
