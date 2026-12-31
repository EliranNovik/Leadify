import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  compareChartAccounts,
  isPriorityIncomeAccountKey,
  normalizeWizcloudIncomeAccountKey,
  type WizcloudChartAccount,
  visibleWizcloudIncomeAccountKey,
} from '../lib/wizcloudAccountTypes';

type WizcloudAccountTypePickerProps = {
  accounts: WizcloudChartAccount[];
  value: string;
  disabled?: boolean;
  loading?: boolean;
  onChange: (key: string) => void;
};

const MENU_WIDTH = 288;

function matchesQuery(row: WizcloudChartAccount, query: string) {
  if (!query) return true;
  const haystack = `${row.key} ${row.nameHe || ''}`.toLowerCase();
  return haystack.includes(query);
}

const WizcloudAccountTypePicker: React.FC<WizcloudAccountTypePickerProps> = ({
  accounts,
  value,
  disabled,
  loading,
  onChange,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });
  const storedKey = normalizeWizcloudIncomeAccountKey(value, { allowDefault: false });
  const selectedKey =
    disabled && storedKey ? storedKey : visibleWizcloudIncomeAccountKey(value, accounts);
  const selectedRow = accounts.find((row) => row.key === selectedKey);

  const updateMenuPosition = () => {
    const anchor = wrapRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(MENU_WIDTH, window.innerWidth - 16);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const preferBelow = spaceBelow >= 220 || spaceBelow >= spaceAbove;
    const maxHeight = Math.max(160, Math.min(280, preferBelow ? spaceBelow : spaceAbove));
    let left = rect.right - width;
    left = Math.min(Math.max(8, left), window.innerWidth - width - 8);
    const style: React.CSSProperties = {
      position: 'fixed',
      left,
      width,
      maxHeight,
      zIndex: 80,
      visibility: 'visible',
    };
    if (preferBelow) {
      style.top = rect.bottom + 4;
    } else {
      style.bottom = window.innerHeight - rect.top + 4;
    }
    setMenuStyle(style);
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('scroll', updateMenuPosition, true);
    window.addEventListener('resize', updateMenuPosition);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', updateMenuPosition, true);
      window.removeEventListener('resize', updateMenuPosition);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const id = window.setTimeout(() => searchRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return accounts.filter((row) => matchesQuery(row, needle)).sort(compareChartAccounts).slice(0, 120);
  }, [query, accounts]);

  const toggleOpen = () => {
    if (disabled || loading) return;
    setOpen((current) => !current);
  };

  const menu =
    open && !disabled && !loading && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-200/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 border-b border-slate-100 p-1.5">
              <input
                ref={searchRef}
                type="search"
                className="input input-bordered h-8 min-h-0 w-full rounded-lg border-slate-200 bg-slate-50 px-2.5 text-xs focus:border-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-100"
                placeholder="Search number or name"
                value={query}
                autoComplete="off"
                aria-label="Search WizCloud account"
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto py-1" dir="rtl" role="listbox">
              {matches.length ? (
                matches.map((row, index) => {
                  const selected = row.key === selectedKey;
                  const priority = isPriorityIncomeAccountKey(row.key);
                  const prevPriority = index > 0 && isPriorityIncomeAccountKey(matches[index - 1].key);
                  const showPriorityHeader = index === 0 && priority;
                  const showOtherHeader = (index === 0 && !priority) || (index > 0 && prevPriority && !priority);
                  return (
                    <li key={row.key}>
                      {showPriorityHeader ? (
                        <div className="px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700">
                          8000 income
                        </div>
                      ) : null}
                      {showOtherHeader ? (
                        <div className="mt-0.5 border-t border-slate-100 px-2.5 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Demo / other
                        </div>
                      ) : null}
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-right text-xs transition-colors hover:bg-emerald-50 ${
                          selected ? 'bg-emerald-50/80 font-semibold text-emerald-900' : 'text-slate-800'
                        }`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onChange(row.key);
                          setQuery('');
                          setOpen(false);
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">{row.nameHe || '—'}</span>
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                            selected
                              ? 'bg-emerald-600 text-white'
                              : priority
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {row.key}
                        </span>
                      </button>
                    </li>
                  );
                })
              ) : (
                <li className="px-2.5 py-2 text-xs text-slate-400">No matching account</li>
              )}
            </ul>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={wrapRef} className="relative inline-flex max-w-[11.5rem]" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`inline-flex h-8 max-w-[11.5rem] items-center gap-1 rounded-lg border px-2 text-left transition-colors ${
          selectedKey
            ? 'border-slate-200 bg-white text-slate-800 hover:border-emerald-300'
            : 'border-dashed border-slate-200 bg-slate-50/80 text-slate-400 hover:border-slate-300 hover:bg-white'
        } ${disabled ? 'cursor-default opacity-70' : 'cursor-pointer'} ${open ? 'border-emerald-400 ring-2 ring-emerald-100' : ''}`}
        disabled={disabled || loading}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selectedKey ? `Account ${selectedKey}` : 'Select account type'}
        onClick={toggleOpen}
      >
        {loading ? (
          <span className="text-[11px] text-slate-400">…</span>
        ) : selectedKey ? (
          <>
            <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-emerald-800">
              {selectedKey}
            </span>
            {selectedRow?.nameHe ? (
              <span className="min-w-0 truncate text-[11px] text-slate-500" dir="rtl">
                {selectedRow.nameHe}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-[11px] font-medium">Select</span>
        )}
        {!disabled && !loading ? (
          <svg
            viewBox="0 0 20 20"
            fill="none"
            className={`ml-auto h-3 w-3 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          >
            <path d="M5 7.5 10 12.5 15 7.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </button>
      {menu}
    </div>
  );
};

export default WizcloudAccountTypePicker;
