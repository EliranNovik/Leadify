import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FunnelIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { useExternalLeadHeaderSearch } from '../../hooks/useExternalLeadHeaderSearch';
import { externalLeadPath } from '../../lib/externalLeadPath';

export default function ExternalUserHeaderSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { results, loading } = useExternalLeadHeaderSearch(query);
  const trimmed = query.trim();
  const showPanel = open && trimmed.length >= 2;

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const goToLead = (id: string, leadType: 'new' | 'legacy') => {
    setOpen(false);
    setQuery('');
    navigate(externalLeadPath({ id, lead_type: leadType }));
  };

  const openLeadSearch = () => {
    setOpen(false);
    if (location.pathname === '/external-home') {
      document.getElementById('external-lead-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    navigate('/external-home#external-lead-search');
  };

  return (
    <div ref={wrapRef} className="relative mx-auto w-full max-w-xl">
      <label className="sr-only" htmlFor="external-header-lead-search">
        Search leads
      </label>
      <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
      <input
        id="external-header-lead-search"
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && results[0]) {
            event.preventDefault();
            goToLead(results[0].id, results[0].lead_type);
          }
          if (event.key === 'Escape') {
            setOpen(false);
            (event.target as HTMLInputElement).blur();
          }
        }}
        placeholder="Search by lead number, name, email, phone, or Google click ID"
        className={`h-9 w-full rounded-full border-0 bg-gray-100 py-0 pl-9 text-sm font-medium text-gray-800 placeholder:text-gray-400 outline-none ring-0 focus:bg-gray-50 focus:ring-2 focus:ring-primary/25 dark:bg-base-200 dark:text-base-content ${query ? 'pr-16' : 'pr-10'}`}
      />
      <button
        type="button"
        className={`absolute top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-gray-500 hover:bg-gray-200 hover:text-gray-800 ${query ? 'right-9' : 'right-1.5'}`}
        aria-label="Open lead search"
        title="Lead search"
        onClick={openLeadSearch}
      >
        <FunnelIcon className="h-4 w-4" />
      </button>
      {query ? (
        <button
          type="button"
          className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-gray-400 hover:bg-gray-200 hover:text-gray-700"
          aria-label="Clear search"
          onClick={() => {
            setQuery('');
            setOpen(false);
          }}
        >
          <XMarkIcon className="h-4 w-4" />
        </button>
      ) : null}

      {showPanel ? (
        <div className="absolute left-0 right-0 top-[calc(100%+0.4rem)] z-[80] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-base-300 dark:bg-base-100">
          {loading && results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-gray-500">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-gray-500">No matching leads in your sources.</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto py-1">
              {results.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col gap-0.5 px-4 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-base-200"
                    onClick={() => goToLead(hit.id, hit.lead_type)}
                  >
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-900 dark:text-base-content">
                        {hit.name || 'Unnamed lead'}
                      </span>
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-gray-500">
                        {hit.lead_number}
                      </span>
                    </span>
                    <span className="truncate text-xs text-gray-500">
                      {[
                        hit.email,
                        hit.phone || hit.mobile,
                        hit.gclid ? `gclid ${hit.gclid.length > 22 ? `${hit.gclid.slice(0, 12)}…${hit.gclid.slice(-6)}` : hit.gclid}` : '',
                        hit.source,
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
