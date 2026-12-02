import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Link } from 'react-router-dom';
import {
  AdjustmentsHorizontalIcon,
  BanknotesIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CalendarDaysIcon,
  DocumentTextIcon,
  EllipsisVerticalIcon,
  ExclamationTriangleIcon,
  FlagIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { FlagIcon as FlagIconSolid } from '@heroicons/react/24/solid';
import toast from 'react-hot-toast';
import AddExpenseDrawer from './AddExpenseDrawer';
import CashBoxPage from './CashBoxPage';
import ExpenseDocumentsDrawer from './ExpenseDocumentsDrawer';
import FuturePaymentsPage from './FuturePaymentsPage';
import FinanceOutlinedField, {
  FINANCE_OUTLINED_CONTROL,
  FINANCE_OUTLINED_SELECT,
} from './FinanceOutlinedField';
import DocumentViewerModal, { type DocumentViewerItem } from '../DocumentViewerModal';
import {
  deleteFinanceExpense,
  fetchFinanceExpenseEntries,
  fetchOverdueUnpaidFinanceExpenses,
  FINANCE_EXPENSE_DATE_BASIS_LABEL,
  FINANCE_EXPENSE_KIND_ICON,
  FINANCE_EXPENSE_KIND_LABEL,
  FINANCE_EXPENSE_PAYMENT_METHODS,
  FINANCE_EXPENSE_PAYMENT_METHOD_LABEL,
  FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL,
  canEditFinanceExpenseKind,
  canViewFinanceExpenseKind,
  countRecurrenceOccurrencesInRange,
  fetchRecurringFinanceExpenseTemplates,
  financeExpenseAmountInclVat,
  financeExpenseKindPaidIsReadOnly,
  financeExpenseKindShowsPaid,
  financeExpenseKindSupportsPaid,
  financeExpenseVatAmount,
  formatFinanceExpenseAmount,
  nextCalendarMonthRange,
  normalizeFinanceExpensePaymentMethod,
  updateFinanceExpenseImportant,
  updateFinanceExpensePaid,
  type FinanceExpenseDateBasis,
  type FinanceExpenseEntryRow,
  type FinanceExpenseKind,
  type FinanceExpensePaymentMethod,
} from '../../lib/financeExpenseCreate';
import {
  FINANCE_EXPENSE_DOCUMENTS_BUCKET,
  FINANCE_EXPENSE_DOCUMENT_TYPES,
  FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL,
  type FinanceExpenseDocumentType,
} from '../../lib/financeExpenseDocuments';
import { buildClientFinancesTabPath } from '../../lib/proformaClientNavigation';
import { useAdminRole } from '../../hooks/useAdminRole';
import {
  fetchCashBoxTransactions,
  formatCashBoxNis,
  type CashBoxTransaction,
} from '../../lib/financeCashBox';
import {
  convertToNIS,
  createBoiDateRateConverter,
} from '../../lib/boiCurrencyConversion';

const TABLE_COLGROUP = (
  <colgroup>
    <col className="w-10" />
    <col className="w-10" />
    <col className="w-[10%]" />
    <col className="w-[7%]" />
    <col className="w-[8%]" />
    <col className="w-[13%]" />
    <col className="w-[11%]" />
    <col className="w-[7%]" />
    <col className="w-[7%]" />
    <col className="w-[7%]" />
    <col className="w-20" />
    <col className="w-16" />
    <col className="w-36" />
    <col className="w-12" />
  </colgroup>
);

const PAID_TOGGLE_CLASS =
  'toggle toggle-success toggle-sm border-0 bg-slate-200 [--tglbg:theme(colors.slate.200)] checked:bg-emerald-500 checked:[--tglbg:theme(colors.emerald.500)] disabled:opacity-40';

const PAID_BY_SELECT_CLASS =
  'h-8 w-full max-w-[10rem] cursor-pointer appearance-none rounded-full border bg-[length:0.9rem] bg-[position:right_0.65rem_center] bg-no-repeat py-0 pl-3 pr-8 text-xs font-medium shadow-sm outline-none transition focus:ring-2';

const PAID_BY_SELECT_EMPTY_CLASS = `${PAID_BY_SELECT_CLASS} border-slate-200 bg-slate-50 text-slate-400 hover:border-slate-300 hover:bg-white focus:border-slate-300 focus:ring-slate-100`;

const PAID_BY_SELECT_FILLED_CLASS = `${PAID_BY_SELECT_CLASS} border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-300 hover:bg-emerald-50/80 focus:border-emerald-400 focus:ring-emerald-100`;

const PAID_BY_CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2394a3b8' stroke-width='2'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='M19.5 8.25l-7.5 7.5-7.5-7.5'/%3E%3C/svg%3E\")";

// The order the cards appear in; their labels and icons are shared with the drawer that adds them.
const KIND_TOTALS: Array<{
  id: FinanceExpenseKind;
  label: string;
  icon: React.ElementType;
}> = (
  [
    'lead',
    'subcontractor',
    'other_firm',
    'office',
    'marketing',
    'rent',
    'partner_draws',
    'loan',
    'paid_by_office',
  ] as FinanceExpenseKind[]
).map((id) => ({
  id,
  label: FINANCE_EXPENSE_KIND_LABEL[id],
  icon: FINANCE_EXPENSE_KIND_ICON[id],
}));

/** Same gradient card language as PipelineSummaryCards. */
const EXPENSE_SUMMARY_GRADIENTS: Record<'total' | 'future' | 'due_today' | 'debt' | FinanceExpenseKind, string> = {
  total: 'bg-gradient-to-tr from-purple-600 via-indigo-600 to-blue-500',
  future: 'bg-gradient-to-tr from-teal-600 via-emerald-500 to-green-500',
  due_today: 'bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500',
  debt: 'bg-gradient-to-tr from-rose-600 via-red-500 to-orange-500',
  lead: 'bg-gradient-to-tr from-teal-600 via-emerald-500 to-green-500',
  subcontractor: 'bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500',
  other_firm: 'bg-gradient-to-tr from-sky-600 via-cyan-500 to-blue-500',
  office: 'bg-gradient-to-tr from-slate-600 via-slate-500 to-zinc-500',
  marketing: 'bg-gradient-to-tr from-purple-600 via-indigo-600 to-blue-500',
  rent: 'bg-gradient-to-tr from-sky-600 via-cyan-500 to-blue-500',
  partner_draws: 'bg-gradient-to-tr from-teal-600 via-emerald-500 to-green-500',
  loan: 'bg-gradient-to-tr from-pink-500 via-rose-500 to-orange-500',
  paid_by_office: 'bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500',
};

function ExpenseSummaryCard({
  label,
  value,
  hint,
  icon: Icon,
  gradient,
  loading = false,
  active = false,
  onClick,
  className = '',
  title,
  ariaExpanded,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: React.ElementType;
  gradient: string;
  loading?: boolean;
  active?: boolean;
  onClick: () => void;
  className?: string;
  title?: string;
  ariaExpanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-expanded={ariaExpanded}
      title={title || `${label}: ${value}`}
      className={`${gradient} flex h-full min-h-[7.5rem] min-w-0 items-center justify-between gap-3 rounded-2xl p-5 text-left text-white shadow-xl transition-all duration-300 hover:shadow-2xl ${
        active ? 'ring-4 ring-white/70 scale-[1.02]' : 'hover:scale-105'
      } ${className}`}
    >
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <p className="truncate text-sm font-medium text-white/90">{label}</p>
        {loading ? (
          <span className="loading loading-spinner loading-md mt-2 text-white" />
        ) : (
          <p className="truncate text-lg font-bold tabular-nums sm:text-xl">{value}</p>
        )}
        <p
          className={`mt-1 truncate text-xs ${hint ? 'text-white/80' : 'invisible text-white/80'}`}
          title={hint || undefined}
        >
          {hint || '\u00a0'}
        </p>
      </div>
      <div className="shrink-0 rounded-full bg-white/20 p-3">
        <Icon className="h-7 w-7" aria-hidden />
      </div>
    </button>
  );
}

type FilterSearchOption = {
  value: string;
  label: string;
  imageUrl?: string | null;
};

function FilterOptionAvatar({
  url,
  name,
  className = 'h-6 w-6',
}: {
  url?: string | null;
  name: string;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState('');
  const src = String(url || '').trim();
  if (src && failedUrl !== src) {
    return (
      <img
        src={src}
        alt=""
        className={`${className} shrink-0 rounded-full border border-slate-200 bg-white object-cover`}
        onError={() => setFailedUrl(src)}
      />
    );
  }
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  return (
    <span
      className={`${className} flex shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-600`}
    >
      {initials}
    </span>
  );
}

const FILTER_INPUT_SHELL =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 transition-colors focus-within:border-blue-500';

/** Searchable multi-select filter. */
function FilterSearchSelect({
  label,
  values,
  options,
  allLabel,
  className = '',
  dropdownClassName = '',
  showImages = false,
  onChange,
}: {
  label: string;
  values: string[];
  options: FilterSearchOption[];
  allLabel: string;
  className?: string;
  dropdownClassName?: string;
  showImages?: boolean;
  onChange: (values: string[]) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = useMemo(
    () => options.filter((opt) => values.includes(opt.value)),
    [options, values],
  );
  const summary =
    selected.length === 0
      ? ''
      : selected.length === 1
        ? selected[0].label
        : `${selected.length} selected`;
  const display = open ? query : summary;
  const showSelectedImage = Boolean(showImages && selected.length === 1 && !open);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const clearAll = () => {
    onChange([]);
    setQuery('');
  };

  const toggle = (next: string) => {
    if (values.includes(next)) {
      onChange(values.filter((value) => value !== next));
    } else {
      onChange([...values, next]);
    }
    setQuery('');
  };

  return (
    <div className={`${FILTER_INPUT_SHELL} ${className}`}>
      <div ref={boxRef} className="relative">
        <div className="relative flex items-center gap-2">
          {showSelectedImage ? (
            <FilterOptionAvatar url={selected[0].imageUrl} name={selected[0].label} />
          ) : null}
          <input
            className={`${FINANCE_OUTLINED_CONTROL} min-w-0 flex-1 pr-14`}
            placeholder={label}
            aria-label={label}
            value={display}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => {
              setOpen(true);
              setQuery('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(false);
                setQuery('');
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (filtered[0]) toggle(filtered[0].value);
              }
              if (e.key === 'Backspace' && !query && values.length) {
                onChange(values.slice(0, -1));
              }
            }}
            autoComplete="off"
          />
          <div className="absolute inset-y-0 right-0 flex items-center gap-0.5">
            {values.length ? (
              <button
                type="button"
                className="btn btn-ghost btn-xs btn-circle"
                aria-label={`Clear ${label}`}
                onClick={clearAll}
              >
                <XMarkIcon className="h-4 w-4 text-slate-400" />
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-circle"
              aria-label={`Open ${label} options`}
              onClick={() => setOpen((prev) => !prev)}
            >
              <ChevronDownIcon className="h-4 w-4 text-slate-400" />
            </button>
          </div>
        </div>
        {open ? (
          <ul
            className={`absolute left-0 top-full z-30 mt-1 min-w-full overflow-visible rounded-lg border border-slate-200 bg-white py-1 shadow-lg ${dropdownClassName}`}
          >
            <li>
              <button
                type="button"
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                  values.length === 0 ? 'font-semibold text-slate-900' : 'text-slate-600'
                }`}
                onClick={clearAll}
              >
                {allLabel}
              </button>
            </li>
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-sm text-slate-400">No matches</li>
            ) : (
              filtered.map((opt) => {
                const checked = values.includes(opt.value);
                return (
                  <li key={opt.value}>
                    <button
                      type="button"
                      className={`flex w-full items-center gap-2 whitespace-nowrap px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                        checked ? 'font-semibold text-slate-900' : 'text-slate-700'
                      }`}
                      onClick={() => toggle(opt.value)}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? 'border-slate-800 bg-slate-800 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                        aria-hidden
                      >
                        {checked ? (
                          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none">
                            <path
                              d="M2.5 6.2 4.8 8.5 9.5 3.5"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </span>
                      {showImages ? (
                        <FilterOptionAvatar url={opt.imageUrl} name={opt.label} />
                      ) : null}
                      <span>{opt.label}</span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const iso = value.slice(0, 10);
  const today = localDateIso();
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = localDateIso(y);
  if (iso === today) return 'Today';
  if (iso === yesterday) return 'Yesterday';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Compact due date for badges, e.g. "03 Dec". */
function formatShortDueDate(value: string | null): string {
  if (!value) return '';
  const iso = value.slice(0, 10);
  const today = localDateIso();
  if (iso === today) return 'Today';
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

const RECURRENCE_SHORT_LABEL: Record<string, string> = {
  weekly: 'Wk',
  monthly: 'Mo',
  yearly: 'Yr',
};

function localDateIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function DueDateBadge({
  dueDate,
  frequency,
}: {
  dueDate: string | null;
  frequency: string | null;
}) {
  if (!dueDate && !frequency) return null;
  const today = localDateIso();
  const dueIso = dueDate ? dueDate.slice(0, 10) : '';
  const isDueToday = Boolean(dueIso && dueIso === today);
  const shortDue = dueDate ? formatShortDueDate(dueDate) : '';
  const shortFreq = frequency ? RECURRENCE_SHORT_LABEL[frequency] || frequency : '';
  const label = [shortDue, shortFreq].filter(Boolean).join(' · ');
  if (!label) return null;
  return (
    <span
      className={`mt-1 inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
        isDueToday
          ? 'bg-amber-100 text-amber-800'
          : 'bg-slate-100 text-slate-600'
      }`}
      title={[
        dueDate ? `Due ${formatDate(dueDate)}` : null,
        frequency ? FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL[frequency as keyof typeof FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL] : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    >
      {label}
    </span>
  );
}

type FinanceExpensesViewCache = {
  rows: FinanceExpenseEntryRow[];
  cashBoxRows: CashBoxTransaction[];
  nisAmountByRow: Map<string, number>;
  cachedAt: number;
};

const FINANCE_EXPENSES_CACHE_TTL_MS = 5 * 60 * 1000;
const financeExpensesViewCache = new Map<string, FinanceExpensesViewCache>();

function financeExpensesCacheKey(
  search: string,
  dateFrom: string,
  dateTo: string,
  dateBasis: FinanceExpenseDateBasis,
  canManageRestrictedKinds: boolean,
): string {
  return `${canManageRestrictedKinds ? 'restricted' : 'standard'}|${dateBasis}|${dateFrom}|${dateTo}|${search.trim().toLowerCase()}`;
}

function markOpenFinancesExpensesSubTab() {
  try {
    sessionStorage.setItem('financesSubTab', 'expenses-fees');
  } catch {
    /* ignore */
  }
}

function buildExpenseLeadPath(row: FinanceExpenseEntryRow): string | null {
  const leadNumber = (row.lead_number || '').trim() || null;
  const isLegacy = row.legacy_lead_id != null;
  return buildClientFinancesTabPath({
    isLegacy,
    leadId: isLegacy ? row.legacy_lead_id : row.new_lead_id,
    leadNumber,
    manualId: isLegacy ? String(row.legacy_lead_id) : null,
  });
}

function buildExpenseFirmPath(firmId: string | null): string | null {
  if (!firmId) return null;
  return `/reports/external-firms?firmId=${encodeURIComponent(firmId)}`;
}

function VendorFirmImage({ url, name }: { url: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  const src = (url || '').trim();
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        title={name}
        className="h-7 w-7 shrink-0 rounded-full border border-slate-200 bg-white object-cover"
        onError={() => setFailed(true)}
      />
    );
  }
  const initials =
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  return (
    <span
      title={name}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-[10px] font-bold text-slate-600"
    >
      {initials}
    </span>
  );
}

function VendorRelatedCell({ row }: { row: FinanceExpenseEntryRow }) {
  const leadPath = buildExpenseLeadPath(row);
  const firmPath = buildExpenseFirmPath(row.firm_id);
  const name = (row.vendor_label || '').trim();
  const leadNumber = (row.lead_number || '').trim();
  const firmImageUrl = row.firm_image_url;
  const linkClass = 'font-medium text-blue-700 hover:underline';

  const leadLink = (text: string) =>
    leadPath ? (
      <Link to={leadPath} className={linkClass} onClick={markOpenFinancesExpensesSubTab}>
        {text}
      </Link>
    ) : (
      <span>{text}</span>
    );

  const firmLink = (text: string) =>
    firmPath ? (
      <Link to={firmPath} className={linkClass}>
        {text}
      </Link>
    ) : (
      <span>{text}</span>
    );

  if (row.kind === 'lead') {
    if (name && leadNumber && name !== leadNumber) {
      return (
        <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
          {leadLink(name)}
          {leadLink(leadNumber)}
        </span>
      );
    }
    return leadLink(name || leadNumber || '—');
  }

  if (row.kind === 'subcontractor') {
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        <VendorFirmImage url={firmImageUrl} name={name || 'Firm'} />
        <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          {name ? firmLink(name) : <span>—</span>}
          {leadNumber ? leadLink(leadNumber) : null}
        </span>
      </span>
    );
  }

  if (row.kind === 'other_firm' || row.kind === 'office' || (row.kind === 'marketing' && row.firm_id)) {
    if (!name) return <span>—</span>;
    return (
      <span className="inline-flex min-w-0 items-center gap-2">
        <VendorFirmImage url={firmImageUrl} name={name} />
        {firmLink(name)}
      </span>
    );
  }

  // Taken over from a client, so the case it belongs to is what this names.
  if (row.kind === 'paid_by_office') {
    return leadLink(name || leadNumber || '—');
  }

  return <span>{name || '—'}</span>;
}

function initialsFromName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === '—') return '?';
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

function CreatedByCell({ name, photoUrl }: { name: string | null; photoUrl: string | null }) {
  const label = (name || '').trim() || '—';
  const url = (photoUrl || '').trim();
  return (
    <div className="flex min-w-0 items-center gap-2">
      {url ? (
        <img
          src={url}
          alt=""
          className="h-7 w-7 shrink-0 rounded-full object-cover"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
            const fallback = e.currentTarget.nextElementSibling;
            if (fallback instanceof HTMLElement) fallback.classList.remove('hidden');
          }}
        />
      ) : null}
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-[11px] font-semibold text-slate-600 ${url ? 'hidden' : ''}`}
        aria-hidden
      >
        {initialsFromName(label)}
      </span>
      {/* Who entered a row is a footnote beside the amount and the client, so it is said quietly. */}
      <span className="truncate text-gray-500">{label}</span>
    </div>
  );
}

function RowActionsMenu({
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  canEdit: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  if (!canEdit && !canDelete) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="btn btn-ghost btn-sm btn-circle text-gray-500 hover:bg-gray-100 hover:text-gray-800"
        aria-label="Row actions"
        onClick={() => {
          const r = btnRef.current?.getBoundingClientRect();
          if (r) setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
          setOpen((v) => !v);
        }}
      >
        <EllipsisVerticalIcon className="h-5 w-5" />
      </button>
      {open
        ? ReactDOM.createPortal(
            <ul
              ref={menuRef}
              className="menu fixed z-[120] w-40 rounded-box border border-gray-200 bg-base-100 p-2 shadow-lg"
              style={{ top: pos.top, right: pos.right }}
            >
              {canEdit ? (
                <li>
                  <button
                    type="button"
                    className="flex items-center gap-2"
                    onClick={() => {
                      setOpen(false);
                      onEdit();
                    }}
                  >
                    <PencilSquareIcon className="h-4 w-4" />
                    Edit
                  </button>
                </li>
              ) : null}
              {canDelete ? (
                <li>
                  <button
                    type="button"
                    className="flex items-center gap-2 text-error"
                    onClick={() => {
                      setOpen(false);
                      onDelete();
                    }}
                  >
                    <TrashIcon className="h-4 w-4" />
                    Delete
                  </button>
                </li>
              ) : null}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}

const FinanceExpensesTab: React.FC<{ canManageRestrictedKinds?: boolean }> = ({
  canManageRestrictedKinds = false,
}) => {
  const { isSuperUser } = useAdminRole();
  const initialDate = localDateIso();
  const initialCache = financeExpensesViewCache.get(
    financeExpensesCacheKey('', initialDate, initialDate, 'record', canManageRestrictedKinds),
  );
  const [rows, setRows] = useState<FinanceExpenseEntryRow[]>(() => initialCache?.rows || []);
  const [loading, setLoading] = useState(() => !initialCache);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editRow, setEditRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [docsRow, setDocsRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [viewerDocs, setViewerDocs] = useState<DocumentViewerItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [paidMethodModal, setPaidMethodModal] = useState<{
    rows: FinanceExpenseEntryRow[];
    method: FinanceExpensePaymentMethod | '';
    /** When true, rows are already paid — only update payment method. */
    methodOnly?: boolean;
  } | null>(null);
  const [paidMethodSaving, setPaidMethodSaving] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [filterKinds, setFilterKinds] = useState<FinanceExpenseKind[]>([]);
  const [filterCategories, setFilterCategories] = useState<string[]>([]);
  const [filterVendors, setFilterVendors] = useState<string[]>([]);
  const [filterPaid, setFilterPaid] = useState<'' | 'paid' | 'unpaid'>('');
  const [filterImportant, setFilterImportant] = useState<'' | 'important' | 'normal'>('');
  const [filterRecurring, setFilterRecurring] = useState<'' | 'recurring' | 'one_time'>('');
  const [filterDocumentType, setFilterDocumentType] = useState<FinanceExpenseDocumentType | ''>('');
  const [dateFrom, setDateFrom] = useState(localDateIso);
  const [dateTo, setDateTo] = useState(localDateIso);
  const [dateBasis, setDateBasis] = useState<FinanceExpenseDateBasis>('record');
  const [cashBoxRows, setCashBoxRows] = useState<CashBoxTransaction[]>(() => initialCache?.cashBoxRows || []);
  const [cashBoxOpen, setCashBoxOpen] = useState(false);
  const [futurePaymentsOpen, setFuturePaymentsOpen] = useState(false);
  const [dueTodayOpen, setDueTodayOpen] = useState(false);
  const [debtOpen, setDebtOpen] = useState(false);
  const [dateBasisOpen, setDateBasisOpen] = useState(false);
  const dueTodayBoxRef = useRef<HTMLDivElement>(null);
  const debtBoxRef = useRef<HTMLDivElement>(null);
  const dateBasisRef = useRef<HTMLDivElement>(null);
  const [openCashTransactionOnEntry, setOpenCashTransactionOnEntry] = useState(false);
  const [cashTransactionDirection, setCashTransactionDirection] = useState<'add' | 'remove'>('add');
  const [nisAmountByRow, setNisAmountByRow] = useState<Map<string, number>>(
    () => initialCache?.nisAmountByRow || new Map(),
  );
  const [showKindTotals, setShowKindTotals] = useState(false);
  const [futurePaymentsNis, setFuturePaymentsNis] = useState(0);
  const [futurePaymentsLoading, setFuturePaymentsLoading] = useState(false);
  const [debtRows, setDebtRows] = useState<FinanceExpenseEntryRow[]>([]);
  const [debtNisByRow, setDebtNisByRow] = useState<Map<string, number>>(new Map());
  const [debtLoading, setDebtLoading] = useState(false);
  const nextMonth = useMemo(() => nextCalendarMonthRange(), []);
  const todayIso = useMemo(() => localDateIso(), []);

  const dueTodayRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          canViewFinanceExpenseKind(row.kind, canManageRestrictedKinds) &&
          row.due_date != null &&
          String(row.due_date).slice(0, 10) === todayIso,
      ),
    [rows, canManageRestrictedKinds, todayIso],
  );

  const dueTodayNis = useMemo(
    () =>
      Math.round(
        dueTodayRows.reduce((sum, row) => sum + (nisAmountByRow.get(row.listKey) || 0), 0) * 100,
      ) / 100,
    [dueTodayRows, nisAmountByRow],
  );

  const visibleDebtRows = useMemo(
    () =>
      debtRows.filter((row) => canViewFinanceExpenseKind(row.kind, canManageRestrictedKinds)),
    [debtRows, canManageRestrictedKinds],
  );

  const debtNis = useMemo(
    () =>
      Math.round(
        visibleDebtRows.reduce((sum, row) => sum + (debtNisByRow.get(row.listKey) || 0), 0) * 100,
      ) / 100,
    [visibleDebtRows, debtNisByRow],
  );

  useEffect(() => {
    if (!dueTodayOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!dueTodayBoxRef.current?.contains(e.target as Node)) setDueTodayOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [dueTodayOpen]);

  useEffect(() => {
    if (!debtOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!debtBoxRef.current?.contains(e.target as Node)) setDebtOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [debtOpen]);

  useEffect(() => {
    if (!dateBasisOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!dateBasisRef.current?.contains(e.target as Node)) setDateBasisOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [dateBasisOpen]);

  const visibleKindTotals = useMemo(
    () => KIND_TOTALS.filter((k) => canViewFinanceExpenseKind(k.id, canManageRestrictedKinds)),
    [canManageRestrictedKinds],
  );

  const [reloadToken, setReloadToken] = useState(0);
  const hasRowsRef = useRef(false);
  hasRowsRef.current = rows.length > 0;

  const loadFuturePayments = useCallback(async () => {
    setFuturePaymentsLoading(true);
    try {
      const recurringTemplates = await fetchRecurringFinanceExpenseTemplates();
      const monthRange = nextCalendarMonthRange();
      const visibleTemplates = recurringTemplates.filter((t) =>
        canViewFinanceExpenseKind(t.kind, canManageRestrictedKinds),
      );
      try {
        const converter = await createBoiDateRateConverter({
          dateWindow: { from: monthRange.start, to: monthRange.end },
        });
        let futureTotal = 0;
        for (const template of visibleTemplates) {
          const occurrences = countRecurrenceOccurrencesInRange(
            template.anchorDueDate,
            template.frequency,
            monthRange.start,
            monthRange.end,
            template.endDate,
          );
          if (occurrences <= 0 || template.amount <= 0) continue;
          const nisEach = await converter.toNis(
            template.amount,
            template.currencyCode || 'ILS',
            monthRange.start,
          );
          futureTotal += nisEach * occurrences;
        }
        setFuturePaymentsNis(Math.round(futureTotal * 100) / 100);
      } catch (futureError) {
        console.warn('[FinanceExpensesTab] future payments:', futureError);
        let futureTotal = 0;
        visibleTemplates.forEach((template) => {
          const occurrences = countRecurrenceOccurrencesInRange(
            template.anchorDueDate,
            template.frequency,
            monthRange.start,
            monthRange.end,
            template.endDate,
          );
          if (occurrences <= 0) return;
          futureTotal +=
            convertToNIS(template.amount, template.currencyCode || 'ILS') * occurrences;
        });
        setFuturePaymentsNis(Math.round(futureTotal * 100) / 100);
      }
    } catch (error) {
      console.warn('[FinanceExpensesTab] recurring templates:', error);
      setFuturePaymentsNis(0);
    } finally {
      setFuturePaymentsLoading(false);
    }
  }, [canManageRestrictedKinds]);

  const loadDebt = useCallback(async () => {
    setDebtLoading(true);
    try {
      const overdue = await fetchOverdueUnpaidFinanceExpenses({
        hidePartnerDraws: !canManageRestrictedKinds,
      });
      const visible = overdue.filter((row) =>
        canViewFinanceExpenseKind(row.kind, canManageRestrictedKinds),
      );
      setDebtRows(visible);
      if (!visible.length) {
        setDebtNisByRow(new Map());
        return;
      }
      const dues = visible
        .map((row) => String(row.due_date || '').slice(0, 10))
        .filter(Boolean)
        .sort();
      try {
        const converter = await createBoiDateRateConverter({
          dateWindow: { from: dues[0], to: dues[dues.length - 1] || todayIso },
        });
        const converted = await Promise.all(
          visible.map(async (row) => [
            row.listKey,
            await converter.toNis(
              financeExpenseAmountInclVat(row),
              row.currency_code || 'ILS',
              row.due_date || row.expense_date,
            ),
          ] as const),
        );
        setDebtNisByRow(new Map(converted));
      } catch (conversionError) {
        console.warn('[FinanceExpensesTab] debt conversion:', conversionError);
        setDebtNisByRow(
          new Map(
            visible.map((row) => [
              row.listKey,
              convertToNIS(financeExpenseAmountInclVat(row), row.currency_code || 'ILS'),
            ]),
          ),
        );
      }
    } catch (error) {
      console.warn('[FinanceExpensesTab] debt load:', error);
      setDebtRows([]);
      setDebtNisByRow(new Map());
    } finally {
      setDebtLoading(false);
    }
  }, [canManageRestrictedKinds, todayIso]);

  const load = useCallback(async (force = false) => {
    const cacheKey = financeExpensesCacheKey(
      search,
      dateFrom,
      dateTo,
      dateBasis,
      canManageRestrictedKinds,
    );
    void loadFuturePayments();
    void loadDebt();
    if (force) {
      financeExpensesViewCache.delete(cacheKey);
    } else {
      const cached = financeExpensesViewCache.get(cacheKey);
      if (cached && Date.now() - cached.cachedAt < FINANCE_EXPENSES_CACHE_TTL_MS) {
        setRows(cached.rows);
        setCashBoxRows(cached.cashBoxRows);
        setNisAmountByRow(new Map(cached.nisAmountByRow));
        setLoading(false);
        return;
      }
    }
    setLoading(!hasRowsRef.current);
    try {
      const [data, cashRows] = await Promise.all([
        fetchFinanceExpenseEntries({
          search,
          dateFrom,
          dateTo,
          dateBasis,
          hidePartnerDraws: !canManageRestrictedKinds,
        }),
        fetchCashBoxTransactions().catch((error) => {
          console.error('[FinanceExpensesTab] cash box load:', error);
          return [];
        }),
      ]);
      setRows(data);
      setCashBoxRows(cashRows);
      try {
        const converter = await createBoiDateRateConverter({
          dateWindow: { from: dateFrom, to: dateTo },
        });
        const converted = await Promise.all(
          data.map(async (row) => [
            row.listKey,
            await converter.toNis(
              financeExpenseAmountInclVat(row),
              row.currency_code || 'ILS',
              row.expense_date,
            ),
          ] as const),
        );
        const nisMap = new Map(converted);
        setNisAmountByRow(nisMap);
        financeExpensesViewCache.set(cacheKey, {
          rows: data,
          cashBoxRows: cashRows,
          nisAmountByRow: nisMap,
          cachedAt: Date.now(),
        });
      } catch (conversionError) {
        console.warn('[FinanceExpensesTab] BOI conversion fallback:', conversionError);
        const nisMap = new Map(
          data.map((row) => [
            row.listKey,
            convertToNIS(financeExpenseAmountInclVat(row), row.currency_code || 'ILS'),
          ]),
        );
        setNisAmountByRow(nisMap);
        financeExpensesViewCache.set(cacheKey, {
          rows: data,
          cashBoxRows: cashRows,
          nisAmountByRow: nisMap,
          cachedAt: Date.now(),
        });
      }
      setDocsRow((prev) => {
        if (!prev) return prev;
        return data.find((r) => r.listKey === prev.listKey) ?? prev;
      });
    } catch (err: any) {
      console.error('[FinanceExpensesTab] load:', err);
      toast.error(err?.message || 'Failed to load expenses');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [canManageRestrictedKinds, dateBasis, dateFrom, dateTo, loadDebt, loadFuturePayments, search]);

  const refreshExpenses = useCallback(() => {
    financeExpensesViewCache.clear();
    setReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load(reloadToken > 0);
    }, search && reloadToken === 0 ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [load, search, reloadToken]);

  const openCreate = () => {
    setEditRow(null);
    setDrawerOpen(true);
  };

  const openEdit = (row: FinanceExpenseEntryRow) => {
    if (!canEditFinanceExpenseKind(row.kind, canManageRestrictedKinds)) return;
    setEditRow(row);
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setEditRow(null);
  };

  const handleDelete = async (row: FinanceExpenseEntryRow) => {
    if (!isSuperUser) return;
    const kindLabel = FINANCE_EXPENSE_KIND_LABEL[row.kind] || 'expense';
    const ok = window.confirm(`Delete this ${kindLabel.toLowerCase()} expense? This cannot be undone.`);
    if (!ok) return;
    try {
      await deleteFinanceExpense(row);
      toast.success('Expense deleted');
      if (docsRow?.listKey === row.listKey) setDocsRow(null);
      refreshExpenses();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] delete:', err);
      toast.error(err?.message || 'Failed to delete expense');
    }
  };

  const closePaidMethodModal = () => {
    if (paidMethodSaving) return;
    setPaidMethodModal(null);
  };

  const handlePaidToggle = async (row: FinanceExpenseEntryRow, paid: boolean) => {
    if (!financeExpenseKindSupportsPaid(row.kind)) return;
    if (paid) {
      setPaidMethodModal({
        rows: [row],
        method: row.payment_method || '',
      });
      return;
    }
    const previousPaid = row.paid;
    const previousMethod = row.payment_method;
    const previousPaidAt = row.paid_at;
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey
          ? { ...r, paid: false, paid_at: null, payment_method: null }
          : r,
      ),
    );
    try {
      await updateFinanceExpensePaid(row, { paid: false, paymentMethod: null });
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] paid toggle:', err);
      setRows((prev) =>
        prev.map((r) =>
          r.listKey === row.listKey
            ? {
                ...r,
                paid: previousPaid,
                paid_at: previousPaidAt,
                payment_method: previousMethod,
              }
            : r,
        ),
      );
      toast.error(err?.message || 'Failed to update paid status');
    }
  };

  const savePaidMethodModal = async () => {
    if (!paidMethodModal) return;
    const method = normalizeFinanceExpensePaymentMethod(paidMethodModal.method);
    if (!method) {
      toast.error('Choose a payment method');
      return;
    }
    const targets = paidMethodModal.rows.filter((row) =>
      financeExpenseKindSupportsPaid(row.kind),
    );
    if (!targets.length) {
      toast.error('No editable expenses selected');
      return;
    }
    const previousByKey = new Map(
      targets.map((row) => [
        row.listKey,
        { paid: row.paid, payment_method: row.payment_method, paid_at: row.paid_at },
      ]),
    );
    const paidAt = localDateIso();
    const methodOnly = Boolean(paidMethodModal.methodOnly);
    const targetKeys = new Set(targets.map((row) => row.listKey));
    setPaidMethodSaving(true);
    setRows((prev) =>
      prev.map((r) =>
        targetKeys.has(r.listKey)
          ? {
              ...r,
              paid: true,
              paid_at: methodOnly && r.paid_at ? r.paid_at : paidAt,
              payment_method: method,
            }
          : r,
      ),
    );
    try {
      const results = await Promise.allSettled(
        targets.map((row) =>
          updateFinanceExpensePaid(row, { paid: true, paymentMethod: method }),
        ),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) {
        const failedKeys = new Set(
          results
            .map((result, index) =>
              result.status === 'rejected' ? targets[index].listKey : null,
            )
            .filter(Boolean) as string[],
        );
        setRows((prev) =>
          prev.map((r) => {
            if (!failedKeys.has(r.listKey)) return r;
            const prevState = previousByKey.get(r.listKey);
            if (!prevState) return r;
            return {
              ...r,
              paid: prevState.paid,
              paid_at: prevState.paid_at,
              payment_method: prevState.payment_method,
            };
          }),
        );
        toast.error(
          failed.length === targets.length
            ? 'Failed to update paid status'
            : `Updated ${targets.length - failed.length}; ${failed.length} failed`,
        );
      } else {
        toast.success(
          targets.length === 1
            ? methodOnly
              ? 'Payment method updated'
              : 'Marked as paid'
            : methodOnly
              ? `Updated paid by on ${targets.length} expenses`
              : `Marked ${targets.length} expenses as paid`,
        );
        setPaidMethodModal(null);
        setSelected(new Set());
      }
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] paid method modal:', err);
      setRows((prev) =>
        prev.map((r) => {
          const prevState = previousByKey.get(r.listKey);
          if (!prevState) return r;
          return {
            ...r,
            paid: prevState.paid,
            paid_at: prevState.paid_at,
            payment_method: prevState.payment_method,
          };
        }),
      );
      toast.error(err?.message || 'Failed to mark as paid');
    } finally {
      setPaidMethodSaving(false);
    }
  };

  const handlePaymentMethodChange = async (
    row: FinanceExpenseEntryRow,
    paymentMethod: FinanceExpensePaymentMethod | null,
  ) => {
    if (!financeExpenseKindSupportsPaid(row.kind) || !row.paid || !paymentMethod) return;
    const previousMethod = row.payment_method;
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey ? { ...r, payment_method: paymentMethod } : r,
      ),
    );
    try {
      await updateFinanceExpensePaid(row, { paid: true, paymentMethod });
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] payment method:', err);
      setRows((prev) =>
        prev.map((r) =>
          r.listKey === row.listKey ? { ...r, payment_method: previousMethod } : r,
        ),
      );
      toast.error(err?.message || 'Failed to update payment method');
    }
  };

  const handleImportantToggle = async (row: FinanceExpenseEntryRow, important: boolean) => {
    const previous = row.important;
    setRows((prev) =>
      [...prev]
        .map((r) => (r.listKey === row.listKey ? { ...r, important } : r))
        .sort((a, b) => {
          if (a.important !== b.important) return a.important ? -1 : 1;
          return 0;
        }),
    );
    try {
      const { entryId } = await updateFinanceExpenseImportant(row, important);
      setRows((prev) =>
        prev.map((r) =>
          r.listKey === row.listKey
            ? { ...r, id: entryId > 0 ? entryId : r.id, important }
            : r,
        ),
      );
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] important toggle:', err);
      setRows((prev) =>
        prev.map((r) => (r.listKey === row.listKey ? { ...r, important: previous } : r)),
      );
      toast.error(err?.message || 'Failed to update important flag');
    }
  };

  const runBulkImportant = async (important: boolean) => {
    if (!selectedRows.length) {
      toast.error('Select expenses first');
      return;
    }
    const targets = selectedRows.filter((row) => row.important !== important);
    if (!targets.length) {
      toast.success(important ? 'Already marked important' : 'None are marked important');
      return;
    }
    const previousByKey = new Map(targets.map((row) => [row.listKey, row.important]));
    const targetKeys = new Set(targets.map((row) => row.listKey));
    setBulkBusy(true);
    setRows((prev) =>
      prev.map((r) => (targetKeys.has(r.listKey) ? { ...r, important } : r)),
    );
    try {
      const results = await Promise.allSettled(
        targets.map((row) => updateFinanceExpenseImportant(row, important)),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      const entryIdByKey = new Map<string, number>();
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          entryIdByKey.set(targets[index].listKey, result.value.entryId);
        }
      });
      setRows((prev) =>
        prev.map((r) => {
          if (entryIdByKey.has(r.listKey)) {
            const entryId = entryIdByKey.get(r.listKey)!;
            return { ...r, id: entryId > 0 ? entryId : r.id, important };
          }
          if (failed.length && previousByKey.has(r.listKey)) {
            const idx = targets.findIndex((t) => t.listKey === r.listKey);
            if (idx >= 0 && results[idx]?.status === 'rejected') {
              return { ...r, important: previousByKey.get(r.listKey) || false };
            }
          }
          return r;
        }),
      );
      if (failed.length) {
        toast.error(
          failed.length === targets.length
            ? 'Failed to update important'
            : `Updated ${targets.length - failed.length}; ${failed.length} failed`,
        );
      } else {
        toast.success(
          important
            ? targets.length === 1
              ? 'Marked important'
              : `Marked ${targets.length} important`
            : targets.length === 1
              ? 'Removed important'
              : `Cleared important on ${targets.length}`,
        );
        setSelected(new Set());
      }
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] bulk important:', err);
      setRows((prev) =>
        prev.map((r) =>
          previousByKey.has(r.listKey)
            ? { ...r, important: previousByKey.get(r.listKey) || false }
            : r,
        ),
      );
      toast.error(err?.message || 'Failed to update important');
    } finally {
      setBulkBusy(false);
    }
  };

  const visibleRows = useMemo(
    () => rows.filter((row) => canViewFinanceExpenseKind(row.kind, canManageRestrictedKinds)),
    [canManageRestrictedKinds, rows],
  );

  const totalNis = useMemo(
    () => visibleRows.reduce((sum, row) => sum + (nisAmountByRow.get(row.listKey) || 0), 0),
    [nisAmountByRow, visibleRows],
  );

  const totalsByKind = useMemo(() => {
    const byKind = new Map<FinanceExpenseKind, number>();
    visibleKindTotals.forEach((k) => byKind.set(k.id, 0));
    visibleRows.forEach((row) => {
      byKind.set(
        row.kind,
        (byKind.get(row.kind) || 0) + (nisAmountByRow.get(row.listKey) || 0),
      );
    });
    return byKind;
  }, [nisAmountByRow, visibleKindTotals, visibleRows]);

  const categoryOptions = useMemo(() => {
    const labels = new Set<string>();
    visibleRows.forEach((row) => {
      if (filterKinds.length && !filterKinds.includes(row.kind)) return;
      const label = String(row.category_label || '').trim();
      if (label) labels.add(label);
    });
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [visibleRows, filterKinds]);

  const vendorOptions = useMemo(() => {
    const byKey = new Map<string, { label: string; imageUrl: string | null }>();
    visibleRows.forEach((row) => {
      if (filterKinds.length && !filterKinds.includes(row.kind)) return;
      const label = String(row.vendor_label || '').trim();
      if (!label) return;
      const key = row.firm_id ? `firm:${row.firm_id}` : `vendor:${label.toLowerCase()}`;
      const imageUrl = String(row.firm_image_url || '').trim() || null;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { label, imageUrl });
        return;
      }
      if (!existing.imageUrl && imageUrl) {
        byKey.set(key, { label: existing.label, imageUrl });
      }
    });
    return [...byKey.entries()]
      .map(([value, meta]) => ({ value, label: meta.label, imageUrl: meta.imageUrl }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [visibleRows, filterKinds]);

  useEffect(() => {
    setFilterCategories((prev) => {
      const next = prev.filter((value) => categoryOptions.includes(value));
      return next.length === prev.length ? prev : next;
    });
  }, [categoryOptions]);

  useEffect(() => {
    const allowed = new Set(vendorOptions.map((opt) => opt.value));
    setFilterVendors((prev) => {
      const next = prev.filter((value) => allowed.has(value));
      return next.length === prev.length ? prev : next;
    });
  }, [vendorOptions]);

  const filteredRows = useMemo(() => {
    return visibleRows.filter((row) => {
      if (filterKinds.length && !filterKinds.includes(row.kind)) return false;
      if (filterCategories.length) {
        const label = String(row.category_label || '').trim();
        if (!filterCategories.includes(label)) return false;
      }
      if (filterVendors.length) {
        const label = String(row.vendor_label || '').trim();
        const firmKey = row.firm_id ? `firm:${row.firm_id}` : '';
        const vendorKey = label ? `vendor:${label.toLowerCase()}` : '';
        const matched = filterVendors.some(
          (selected) => selected === firmKey || selected === vendorKey,
        );
        if (!matched) return false;
      }
      if (filterPaid) {
        if (!financeExpenseKindShowsPaid(row.kind)) return false;
        if (filterPaid === 'paid' && !row.paid) return false;
        if (filterPaid === 'unpaid' && row.paid) return false;
      }
      if (filterImportant === 'important' && !row.important) return false;
      if (filterImportant === 'normal' && row.important) return false;
      if (filterRecurring) {
        const isRecurring = Boolean(row.recurrence_frequency);
        if (filterRecurring === 'recurring' && !isRecurring) return false;
        if (filterRecurring === 'one_time' && isRecurring) return false;
      }
      if (filterDocumentType) {
        const hasType = (row.documents || []).some(
          (doc) => doc.document_type === filterDocumentType,
        );
        if (!hasType) return false;
      }
      return true;
    });
  }, [
    visibleRows,
    filterKinds,
    filterCategories,
    filterVendors,
    filterPaid,
    filterImportant,
    filterRecurring,
    filterDocumentType,
  ]);

  const selectedRows = useMemo(
    () => filteredRows.filter((row) => selected.has(row.listKey)),
    [filteredRows, selected],
  );

  const selectedEditablePaidRows = useMemo(
    () => selectedRows.filter((row) => financeExpenseKindSupportsPaid(row.kind)),
    [selectedRows],
  );

  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every((row) => selected.has(row.listKey));

  const someFilteredSelected =
    filteredRows.length > 0 && filteredRows.some((row) => selected.has(row.listKey));

  useEffect(() => {
    const visibleKeys = new Set(filteredRows.map((row) => row.listKey));
    setSelected((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((key) => {
        if (visibleKeys.has(key)) next.add(key);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [filteredRows]);

  const toggleAllFiltered = () => {
    if (allFilteredSelected) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(filteredRows.map((row) => row.listKey)));
  };

  const toggleOneSelected = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openBulkMarkPaid = () => {
    if (!selectedEditablePaidRows.length) {
      toast.error('Select expenses that support paid status (Client rows are read-only)');
      return;
    }
    const sharedMethod = selectedEditablePaidRows.every(
      (row) => row.payment_method && row.payment_method === selectedEditablePaidRows[0].payment_method,
    )
      ? selectedEditablePaidRows[0].payment_method || ''
      : '';
    setPaidMethodModal({
      rows: selectedEditablePaidRows,
      method: sharedMethod,
      methodOnly: false,
    });
  };

  const openBulkSetPaidBy = () => {
    const paidTargets = selectedEditablePaidRows.filter((row) => row.paid);
    if (!paidTargets.length) {
      toast.error('Select paid expenses to update Paid by');
      return;
    }
    const sharedMethod = paidTargets.every(
      (row) => row.payment_method && row.payment_method === paidTargets[0].payment_method,
    )
      ? paidTargets[0].payment_method || ''
      : '';
    setPaidMethodModal({
      rows: paidTargets,
      method: sharedMethod,
      methodOnly: true,
    });
  };

  const runBulkMarkUnpaid = async () => {
    const targets = selectedEditablePaidRows.filter((row) => row.paid);
    if (!targets.length) {
      toast.error('Select paid expenses to mark unpaid');
      return;
    }
    const ok = window.confirm(
      `Mark ${targets.length} expense${targets.length === 1 ? '' : 's'} as unpaid?`,
    );
    if (!ok) return;
    const previousByKey = new Map(
      targets.map((row) => [
        row.listKey,
        { paid: row.paid, payment_method: row.payment_method, paid_at: row.paid_at },
      ]),
    );
    const targetKeys = new Set(targets.map((row) => row.listKey));
    setBulkBusy(true);
    setRows((prev) =>
      prev.map((r) =>
        targetKeys.has(r.listKey)
          ? { ...r, paid: false, paid_at: null, payment_method: null }
          : r,
      ),
    );
    try {
      const results = await Promise.allSettled(
        targets.map((row) =>
          updateFinanceExpensePaid(row, { paid: false, paymentMethod: null }),
        ),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) {
        const failedKeys = new Set(
          results
            .map((result, index) =>
              result.status === 'rejected' ? targets[index].listKey : null,
            )
            .filter(Boolean) as string[],
        );
        setRows((prev) =>
          prev.map((r) => {
            if (!failedKeys.has(r.listKey)) return r;
            const prevState = previousByKey.get(r.listKey);
            if (!prevState) return r;
            return {
              ...r,
              paid: prevState.paid,
              paid_at: prevState.paid_at,
              payment_method: prevState.payment_method,
            };
          }),
        );
        toast.error(
          failed.length === targets.length
            ? 'Failed to mark unpaid'
            : `Updated ${targets.length - failed.length}; ${failed.length} failed`,
        );
      } else {
        toast.success(
          targets.length === 1
            ? 'Marked as unpaid'
            : `Marked ${targets.length} expenses as unpaid`,
        );
        setSelected(new Set());
      }
      financeExpensesViewCache.clear();
    } catch (err: any) {
      console.error('[FinanceExpensesTab] bulk unpaid:', err);
      setRows((prev) =>
        prev.map((r) => {
          const prevState = previousByKey.get(r.listKey);
          if (!prevState) return r;
          return {
            ...r,
            paid: prevState.paid,
            paid_at: prevState.paid_at,
            payment_method: prevState.payment_method,
          };
        }),
      );
      toast.error(err?.message || 'Failed to mark unpaid');
    } finally {
      setBulkBusy(false);
    }
  };

  const tableTotals = useMemo(() => {
    let amountNis = 0;
    let vatNis = 0;
    let totalNisSum = 0;
    filteredRows.forEach((row) => {
      const nis = nisAmountByRow.get(row.listKey) || 0;
      const amountInclVat = financeExpenseAmountInclVat(row);
      const vat = financeExpenseVatAmount(row);
      const rowVatNis = amountInclVat > 0 ? (vat / amountInclVat) * nis : 0;
      vatNis += rowVatNis;
      amountNis += nis - rowVatNis;
      totalNisSum += nis;
    });
    return {
      amountNis: Math.round(amountNis * 100) / 100,
      vatNis: Math.round(vatNis * 100) / 100,
      totalNis: Math.round(totalNisSum * 100) / 100,
    };
  }, [filteredRows, nisAmountByRow]);

  const cashBoxBalance = useMemo(
    () => cashBoxRows.reduce((sum, row) => sum + row.amount_nis, 0),
    [cashBoxRows],
  );

  if (cashBoxOpen) {
    return (
      <CashBoxPage
        openCreateOnMount={openCashTransactionOnEntry}
        initialTransactionDirection={cashTransactionDirection}
        onBack={() => {
          setCashBoxOpen(false);
          setOpenCashTransactionOnEntry(false);
          refreshExpenses();
        }}
      />
    );
  }

  if (futurePaymentsOpen) {
    return (
      <FuturePaymentsPage
        canManageRestrictedKinds={canManageRestrictedKinds}
        onBack={() => {
          setFuturePaymentsOpen(false);
          refreshExpenses();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-stretch sm:justify-between sm:gap-4">
          <div className="grid min-w-0 flex-1 grid-cols-1 items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ExpenseSummaryCard
              className="w-full"
              label="Total Expenses"
              icon={BanknotesIcon}
              gradient={EXPENSE_SUMMARY_GRADIENTS.total}
              value={formatFinanceExpenseAmount(totalNis, 'ILS')}
              loading={loading && rows.length === 0}
              active={filterKinds.length === 0}
              onClick={() => setFilterKinds([])}
            />
            <ExpenseSummaryCard
              className="w-full"
              label="Total future payments"
              hint={`Next month · ${nextMonth.label}`}
              icon={CalendarDaysIcon}
              gradient={EXPENSE_SUMMARY_GRADIENTS.future}
              value={formatFinanceExpenseAmount(futurePaymentsNis, 'ILS')}
              loading={futurePaymentsLoading}
              title={`Total future payments for ${nextMonth.label} — open details`}
              onClick={() => setFuturePaymentsOpen(true)}
            />
            <div ref={dueTodayBoxRef} className="relative h-full w-full">
              <ExpenseSummaryCard
                className="w-full"
                label="Due today"
                hint={`${dueTodayRows.length} payment${dueTodayRows.length === 1 ? '' : 's'}`}
                icon={dueTodayOpen ? ChevronUpIcon : ChevronDownIcon}
                gradient={EXPENSE_SUMMARY_GRADIENTS.due_today}
                value={formatFinanceExpenseAmount(dueTodayNis, 'ILS')}
                active={dueTodayOpen}
                ariaExpanded={dueTodayOpen}
                title="Payments due today"
                onClick={() => {
                  setDebtOpen(false);
                  setDueTodayOpen((prev) => !prev);
                }}
              />
              {dueTodayOpen ? (
                <div className="absolute left-0 top-full z-40 mt-1 w-[22rem] max-w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-xl">
                  <div className="border-b border-amber-100 px-3 py-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                      Due today
                    </p>
                  </div>
                  {dueTodayRows.length === 0 ? (
                    <p className="px-3 py-4 text-sm text-slate-500">Nothing due today.</p>
                  ) : (
                    <ul className="max-h-72 overflow-y-auto py-1">
                      {dueTodayRows.map((row) => (
                        <li key={row.listKey}>
                          <button
                            type="button"
                            className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-amber-50"
                            onClick={() => {
                              setDueTodayOpen(false);
                              openEdit(row);
                            }}
                          >
                            <div className="min-w-0">
                              <div className="flex min-w-0 items-center gap-2">
                                <p className="truncate text-sm font-semibold text-slate-800">
                                  {row.vendor_label ||
                                    FINANCE_EXPENSE_KIND_LABEL[row.kind] ||
                                    row.kind}
                                </p>
                                {row.paid ? (
                                  <span className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                                    Paid
                                  </span>
                                ) : null}
                              </div>
                              <p className="truncate text-xs text-slate-500">
                                {FINANCE_EXPENSE_KIND_LABEL[row.kind] || row.kind}
                                {row.category_label ? ` · ${row.category_label}` : ''}
                                {row.recurrence_frequency
                                  ? ` · ${FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL[row.recurrence_frequency]}`
                                  : ''}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 text-sm font-semibold tabular-nums ${
                                row.paid ? 'text-emerald-700' : 'text-slate-800'
                              }`}
                            >
                              {formatFinanceExpenseAmount(
                                nisAmountByRow.get(row.listKey) ?? row.amount,
                                nisAmountByRow.has(row.listKey) ? 'ILS' : row.currency_code,
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
            <div ref={debtBoxRef} className="relative h-full w-full">
              <ExpenseSummaryCard
                className="w-full"
                label="Debt"
                hint={debtLoading ? 'Loading…' : `${visibleDebtRows.length} overdue`}
                icon={ExclamationTriangleIcon}
                gradient={EXPENSE_SUMMARY_GRADIENTS.debt}
                value={formatFinanceExpenseAmount(debtNis, 'ILS')}
                loading={debtLoading}
                active={debtOpen}
                ariaExpanded={debtOpen}
                title="Overdue unpaid expenses"
                onClick={() => {
                  setDueTodayOpen(false);
                  setDebtOpen((prev) => !prev);
                }}
              />
              {debtOpen ? (
                <div className="absolute left-0 top-full z-40 mt-1 w-[22rem] max-w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-xl">
                  <div className="border-b border-rose-100 px-3 py-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-rose-800">
                      Overdue unpaid
                    </p>
                  </div>
                  {visibleDebtRows.length === 0 ? (
                    <p className="px-3 py-4 text-sm text-slate-500">No overdue unpaid expenses.</p>
                  ) : (
                    <ul className="max-h-72 overflow-y-auto py-1">
                      {visibleDebtRows.map((row) => (
                        <li key={row.listKey}>
                          <button
                            type="button"
                            className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-rose-50"
                            onClick={() => {
                              setDebtOpen(false);
                              openEdit(row);
                            }}
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-slate-800">
                                {row.vendor_label || FINANCE_EXPENSE_KIND_LABEL[row.kind] || row.kind}
                              </p>
                              <p className="truncate text-xs text-slate-500">
                                Due {formatDate(row.due_date)}
                                {row.category_label ? ` · ${row.category_label}` : ''}
                              </p>
                            </div>
                            <span className="shrink-0 text-sm font-semibold tabular-nums text-rose-800">
                              {formatFinanceExpenseAmount(
                                debtNisByRow.get(row.listKey) ?? row.amount,
                                debtNisByRow.has(row.listKey) ? 'ILS' : row.currency_code,
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid w-full grid-cols-[1.2fr_1.8fr] overflow-hidden rounded-2xl bg-gradient-to-tr from-slate-600 via-slate-500 to-zinc-500 shadow-xl sm:w-72">
            <button
              type="button"
              onClick={() => {
                setOpenCashTransactionOnEntry(false);
                setCashBoxOpen(true);
              }}
              className="group flex h-full min-h-[7.5rem] flex-col items-start justify-center px-4 py-5 text-left text-white transition hover:bg-white/10"
            >
              <p className="text-sm font-medium text-white/90">Cash box</p>
              <p className="text-left text-lg font-bold tabular-nums text-white sm:text-xl">
                {formatCashBoxNis(cashBoxBalance)}
              </p>
            </button>
            <div className="grid grid-cols-2 border-l border-white/20 bg-white">
              <button
                type="button"
                className="flex items-center justify-center px-2 text-sm font-semibold text-emerald-600 transition hover:bg-emerald-50"
                onClick={() => {
                  setCashTransactionDirection('add');
                  setOpenCashTransactionOnEntry(true);
                  setCashBoxOpen(true);
                }}
              >
                Add
              </button>
              <button
                type="button"
                className="flex items-center justify-center border-l border-slate-200 px-2 text-sm font-semibold text-rose-600 transition hover:bg-rose-50"
                onClick={() => {
                  setCashTransactionDirection('remove');
                  setOpenCashTransactionOnEntry(true);
                  setCashBoxOpen(true);
                }}
              >
                Withdraw
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full border-none bg-[#391BC8] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#2f16aa]"
            onClick={openCreate}
          >
            <PlusIcon className="h-4 w-4" />
            Add expense
          </button>
          <button
            type="button"
            onClick={() => setShowKindTotals((prev) => !prev)}
            className="inline-flex items-center gap-0.5 rounded-full px-1 py-0.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
            aria-expanded={showKindTotals}
          >
            {showKindTotals ? 'Less' : 'More'}
            {showKindTotals ? (
              <ChevronUpIcon className="h-3.5 w-3.5" />
            ) : (
              <ChevronDownIcon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {showKindTotals ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {visibleKindTotals.map((kindMeta) => {
              const kindTotalNis = totalsByKind.get(kindMeta.id) || 0;
              return (
                <ExpenseSummaryCard
                  key={kindMeta.id}
                  label={kindMeta.label}
                  icon={kindMeta.icon}
                  gradient={EXPENSE_SUMMARY_GRADIENTS[kindMeta.id]}
                  value={formatFinanceExpenseAmount(kindTotalNis, 'ILS')}
                  loading={loading && rows.length === 0}
                  active={filterKinds.includes(kindMeta.id)}
                  onClick={() =>
                    setFilterKinds((prev) =>
                      prev.includes(kindMeta.id)
                        ? prev.filter((kind) => kind !== kindMeta.id)
                        : [...prev, kindMeta.id],
                    )
                  }
                />
              );
            })}
          </div>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className={`${FILTER_INPUT_SHELL} w-full min-w-0 max-w-xs sm:w-56 sm:max-w-none`}>
            <div className="relative flex items-center">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-1 h-4 w-4 text-slate-400" />
              <input
                className={`${FINANCE_OUTLINED_CONTROL} pl-7`}
                placeholder="Search"
                aria-label="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <FilterSearchSelect
            className="sm:w-44"
            label="Kind"
            values={filterKinds}
            allLabel="All kinds"
            options={visibleKindTotals.map((kindMeta) => ({
              value: kindMeta.id,
              label: kindMeta.label,
            }))}
            onChange={(next) => setFilterKinds(next as FinanceExpenseKind[])}
          />

          <FilterSearchSelect
            className="sm:w-48"
            dropdownClassName="w-[28rem] sm:w-[32rem]"
            label="Category"
            values={filterCategories}
            allLabel="All categories"
            options={categoryOptions.map((label) => ({ value: label, label }))}
            onChange={setFilterCategories}
          />

          <FilterSearchSelect
            className="sm:w-52"
            label="Vendor / firm"
            values={filterVendors}
            allLabel="All vendors"
            options={vendorOptions}
            showImages
            onChange={setFilterVendors}
          />

          <FinanceOutlinedField label="Paid" className="w-full sm:w-36">
            <select
              className={FINANCE_OUTLINED_SELECT}
              value={filterPaid}
              onChange={(e) => setFilterPaid((e.target.value || '') as '' | 'paid' | 'unpaid')}
            >
              <option value="">All</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Not paid</option>
            </select>
          </FinanceOutlinedField>

          <FinanceOutlinedField label="Important" className="w-full sm:w-40">
            <select
              className={FINANCE_OUTLINED_SELECT}
              value={filterImportant}
              onChange={(e) =>
                setFilterImportant((e.target.value || '') as '' | 'important' | 'normal')
              }
            >
              <option value="">All</option>
              <option value="important">Important</option>
              <option value="normal">Not important</option>
            </select>
          </FinanceOutlinedField>

          <FinanceOutlinedField label="Recurring" className="w-full sm:w-40">
            <select
              className={FINANCE_OUTLINED_SELECT}
              value={filterRecurring}
              onChange={(e) =>
                setFilterRecurring((e.target.value || '') as '' | 'recurring' | 'one_time')
              }
            >
              <option value="">All</option>
              <option value="recurring">Recurring</option>
              <option value="one_time">Not recurring</option>
            </select>
          </FinanceOutlinedField>

          <FinanceOutlinedField label="Document type" className="w-full sm:w-48">
            <select
              className={FINANCE_OUTLINED_SELECT}
              value={filterDocumentType}
              onChange={(e) =>
                setFilterDocumentType((e.target.value || '') as FinanceExpenseDocumentType | '')
              }
            >
              <option value="">All types</option>
              {FINANCE_EXPENSE_DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL[type]}
                </option>
              ))}
            </select>
          </FinanceOutlinedField>

          <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
            <div ref={dateBasisRef} className="relative self-end pb-0.5">
              <button
                type="button"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border transition ${
                  dateBasisOpen || dateBasis !== 'record'
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-700'
                }`}
                title={`Date range uses: ${FINANCE_EXPENSE_DATE_BASIS_LABEL[dateBasis]}`}
                aria-label="Choose date range type"
                aria-expanded={dateBasisOpen}
                onClick={() => setDateBasisOpen((prev) => !prev)}
              >
                <AdjustmentsHorizontalIcon className="h-5 w-5" aria-hidden />
              </button>
              {dateBasisOpen ? (
                <div className="absolute bottom-full left-0 z-40 mb-1 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl sm:bottom-auto sm:top-full sm:mb-0 sm:mt-1">
                  <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    From / To by
                  </p>
                  {(Object.keys(FINANCE_EXPENSE_DATE_BASIS_LABEL) as FinanceExpenseDateBasis[]).map(
                    (basis) => {
                      const selected = dateBasis === basis;
                      return (
                        <button
                          key={basis}
                          type="button"
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition ${
                            selected
                              ? 'bg-indigo-50 font-semibold text-indigo-800'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                          onClick={() => {
                            setDateBasis(basis);
                            setDateBasisOpen(false);
                          }}
                        >
                          <span>{FINANCE_EXPENSE_DATE_BASIS_LABEL[basis]}</span>
                          {selected ? (
                            <CheckIcon className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden />
                          ) : null}
                        </button>
                      );
                    },
                  )}
                </div>
              ) : null}
            </div>

            <FinanceOutlinedField label="From" className="min-w-0 flex-1 sm:w-48 sm:flex-none">
              <div className="flex items-center gap-0.5">
                <input
                  type="date"
                  className={`${FINANCE_OUTLINED_CONTROL} min-w-0 flex-1`}
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="From date"
                />
                {dateFrom ? (
                  <button
                    type="button"
                    className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    aria-label="Clear from date"
                    title="Clear from date"
                    onClick={() => setDateFrom('')}
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </FinanceOutlinedField>

            <FinanceOutlinedField label="To" className="min-w-0 flex-1 sm:w-48 sm:flex-none">
              <div className="flex items-center gap-0.5">
                <input
                  type="date"
                  className={`${FINANCE_OUTLINED_CONTROL} min-w-0 flex-1`}
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="To date"
                />
                {dateTo ? (
                  <button
                    type="button"
                    className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                    aria-label="Clear to date"
                    title="Clear to date"
                    onClick={() => setDateTo('')}
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </FinanceOutlinedField>
          </div>
        </div>
      </div>

      {selectedRows.length > 0 ? (
        <div className="mb-3 flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="text-sm text-slate-600">
            <span className="font-semibold text-slate-900">{selectedRows.length}</span> selected
            {selectedEditablePaidRows.length !== selectedRows.length ? (
              <span className="text-slate-400">
                {' '}
                · {selectedEditablePaidRows.length} can update paid
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-outline btn-sm h-9 rounded-full px-4"
              disabled={bulkBusy || paidMethodSaving || !selectedEditablePaidRows.length}
              onClick={openBulkMarkPaid}
            >
              Mark paid
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm h-9 rounded-full px-4"
              disabled={
                bulkBusy ||
                paidMethodSaving ||
                !selectedEditablePaidRows.some((row) => row.paid)
              }
              onClick={openBulkSetPaidBy}
            >
              Set paid by
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm h-9 rounded-full px-4"
              disabled={
                bulkBusy ||
                paidMethodSaving ||
                !selectedEditablePaidRows.some((row) => row.paid)
              }
              onClick={() => void runBulkMarkUnpaid()}
            >
              Mark unpaid
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm h-9 rounded-full px-4 gap-1"
              disabled={bulkBusy || paidMethodSaving || !selectedRows.length}
              onClick={() => void runBulkImportant(true)}
            >
              <FlagIconSolid className="h-4 w-4 text-amber-500" />
              Mark important
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm h-9 rounded-full px-4"
              disabled={
                bulkBusy ||
                paidMethodSaving ||
                !selectedRows.some((row) => row.important)
              }
              onClick={() => void runBulkImportant(false)}
            >
              Clear important
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm h-9 rounded-full px-3 text-slate-500"
              disabled={bulkBusy || paidMethodSaving}
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[72rem] table-fixed border-separate border-spacing-0 text-sm">
          {TABLE_COLGROUP}
          <thead>
            <tr>
              <th className="w-10 px-2 pb-2 pt-0 text-center">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={allFilteredSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someFilteredSelected && !allFilteredSelected;
                  }}
                  onChange={toggleAllFiltered}
                  aria-label="Select all rows"
                  disabled={loading || filteredRows.length === 0}
                />
              </th>
              <th className="w-10 px-1 pb-2 pt-0 text-center text-xs font-semibold uppercase tracking-wide text-gray-500">
                <span className="sr-only">Important</span>
                <FlagIcon className="mx-auto h-3.5 w-3.5 text-slate-400" aria-hidden />
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Created by
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Date
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Kind
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Vendor / related
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Category
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                Amount
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                VAT
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                Total NIS
              </th>
              <th className="w-24 px-1 pb-2 pt-0 text-center text-xs font-semibold uppercase tracking-wide text-gray-500">
                Documents
              </th>
              <th className="w-16 px-1 pb-2 pt-0 text-center text-xs font-semibold uppercase tracking-wide text-gray-500">
                Paid
              </th>
              <th className="w-36 px-2 pb-2 pt-0 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
                Paid by
              </th>
              <th className="w-12 px-1 pb-2 pt-0 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={14}
                  className="rounded-2xl bg-white py-10 text-center shadow-sm"
                >
                  <span className="loading loading-spinner loading-md text-blue-600" />
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={14}
                  className="rounded-2xl bg-white py-10 text-center text-sm text-gray-500 shadow-sm"
                >
                  {visibleRows.length === 0
                    ? 'No expenses for this date range.'
                    : 'No expenses for the selected kinds.'}
                </td>
              </tr>
            ) : (
              <>
                {filteredRows.map((row, index) => {
                  const first = index === 0;
                  const rowLine = 'border-b border-gray-100';
                  const vatAmount = financeExpenseVatAmount(row);
                  const rowTotalNis = nisAmountByRow.get(row.listKey);
                  const supportsPaid = financeExpenseKindSupportsPaid(row.kind);
                  const showsPaid = financeExpenseKindShowsPaid(row.kind);
                  const paidReadOnly = financeExpenseKindPaidIsReadOnly(row.kind);
                  const isSelected = selected.has(row.listKey);
                  return (
                    <tr key={row.listKey} className={isSelected ? 'bg-slate-50/80' : undefined}>
                      <td
                        className={`bg-white px-2 py-3 text-center ${rowLine} ${first ? 'rounded-tl-2xl' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="checkbox checkbox-sm"
                          checked={isSelected}
                          onChange={() => toggleOneSelected(row.listKey)}
                          aria-label={`Select ${row.vendor_label || row.category_label || 'expense'}`}
                        />
                      </td>
                      <td className={`bg-white px-1 py-3 text-center ${rowLine}`}>
                        <button
                          type="button"
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition ${
                            row.important
                              ? 'text-amber-500 hover:bg-amber-50'
                              : 'text-slate-300 hover:bg-slate-100 hover:text-amber-500'
                          }`}
                          title={row.important ? 'Important — click to clear' : 'Mark important'}
                          aria-label={row.important ? 'Clear important' : 'Mark important'}
                          aria-pressed={row.important}
                          disabled={bulkBusy || paidMethodSaving}
                          onClick={() => void handleImportantToggle(row, !row.important)}
                        >
                          {row.important ? (
                            <FlagIconSolid className="h-5 w-5" />
                          ) : (
                            <FlagIcon className="h-5 w-5" />
                          )}
                        </button>
                      </td>
                      <td
                        className={`bg-white px-4 py-3 whitespace-nowrap text-gray-700 ${rowLine}`}
                      >
                        <CreatedByCell name={row.created_by_name} photoUrl={row.created_by_photo} />
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-gray-500 ${rowLine}`}>
                        <div className="leading-snug">
                          <div>{formatDate(row.expense_date)}</div>
                          <DueDateBadge
                            dueDate={row.due_date}
                            frequency={row.recurrence_frequency}
                          />
                        </div>
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-gray-500 ${rowLine}`}>
                        {FINANCE_EXPENSE_KIND_LABEL[row.kind] || row.kind}
                      </td>
                      <td className={`bg-white px-4 py-3 align-middle ${rowLine}`}>
                        <div className="whitespace-normal break-words leading-snug">
                          <VendorRelatedCell row={row} />
                        </div>
                      </td>
                      <td className={`bg-white px-4 py-3 align-middle whitespace-normal break-words leading-snug ${rowLine}`}>
                        {row.category_label || '—'}
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-right font-semibold ${rowLine}`}>
                        {formatFinanceExpenseAmount(row.amount, row.currency_code)}
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-right font-medium text-gray-500 ${rowLine}`}>
                        {vatAmount > 0
                          ? formatFinanceExpenseAmount(vatAmount, row.currency_code)
                          : formatFinanceExpenseAmount(0, row.currency_code)}
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-right font-semibold text-emerald-600 ${rowLine}`}>
                        {rowTotalNis != null
                          ? formatFinanceExpenseAmount(rowTotalNis, 'ILS')
                          : '—'}
                      </td>
                      <td className={`w-24 bg-white px-1 py-3 text-center ${rowLine}`}>
                        <button
                          type="button"
                          className={`relative inline-flex h-9 w-9 items-center justify-center rounded-full ${
                            row.documents?.length
                              ? 'text-blue-600 hover:bg-blue-50'
                              : 'text-gray-400 hover:bg-blue-50 hover:text-blue-600'
                          }`}
                          title={
                            row.documents?.length
                              ? `${row.documents.length} document${row.documents.length === 1 ? '' : 's'}`
                              : 'Add documents'
                          }
                          aria-label={
                            row.documents?.length
                              ? `${row.documents.length} documents`
                              : 'Add documents'
                          }
                          onClick={() => setDocsRow(row)}
                        >
                          <DocumentTextIcon className="h-6 w-6" />
                          {row.documents?.length ? (
                            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-bold leading-none text-white">
                              {row.documents.length}
                            </span>
                          ) : null}
                        </button>
                      </td>
                      <td className={`w-16 bg-white px-1 py-3 text-center ${rowLine}`}>
                        {showsPaid ? (
                          <input
                            type="checkbox"
                            className={`${PAID_TOGGLE_CLASS}${
                              paidReadOnly ? ' cursor-default opacity-80' : ''
                            }`}
                            checked={row.paid}
                            disabled={paidReadOnly || bulkBusy || paidMethodSaving}
                            readOnly={paidReadOnly}
                            aria-label={
                              paidReadOnly
                                ? row.paid
                                  ? 'Paid (from payment plan)'
                                  : 'Unpaid (from payment plan)'
                                : row.paid
                                  ? 'Paid'
                                  : 'Unpaid'
                            }
                            title={
                              paidReadOnly
                                ? row.paid
                                  ? 'Paid on payment plan — change it on the client Finances tab'
                                  : 'Unpaid on payment plan — change it on the client Finances tab'
                                : row.paid
                                  ? 'Paid'
                                  : 'Unpaid'
                            }
                            onChange={
                              paidReadOnly
                                ? undefined
                                : (e) => void handlePaidToggle(row, e.target.checked)
                            }
                          />
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td className={`w-36 bg-white px-2 py-3 ${rowLine}`}>
                        {paidReadOnly ? (
                          row.lead_paid_by ? (
                            <span
                              className={`text-sm font-medium ${
                                row.lead_paid_by === 'firm' ? 'text-slate-700' : 'text-sky-600'
                              }`}
                              title="From payment plan / expense — not editable here"
                            >
                              {row.lead_paid_by === 'firm' ? 'Firm' : 'Client'}
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )
                        ) : supportsPaid && row.paid ? (
                          <select
                            className={
                              row.payment_method
                                ? PAID_BY_SELECT_FILLED_CLASS
                                : PAID_BY_SELECT_EMPTY_CLASS
                            }
                            style={{ backgroundImage: PAID_BY_CHEVRON }}
                            value={row.payment_method || ''}
                            aria-label="Paid by"
                            disabled={bulkBusy || paidMethodSaving}
                            onChange={(e) =>
                              void handlePaymentMethodChange(
                                row,
                                normalizeFinanceExpensePaymentMethod(e.target.value),
                              )
                            }
                          >
                            <option value="">Select…</option>
                            {FINANCE_EXPENSE_PAYMENT_METHODS.map((method) => (
                              <option key={method} value={method}>
                                {FINANCE_EXPENSE_PAYMENT_METHOD_LABEL[method]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td
                        className={`w-12 bg-white px-1 py-3 text-right ${rowLine} ${first ? 'rounded-tr-2xl' : ''}`}
                      >
                        <RowActionsMenu
                          canEdit={canEditFinanceExpenseKind(row.kind, canManageRestrictedKinds)}
                          canDelete={isSuperUser}
                          onEdit={() => openEdit(row)}
                          onDelete={() => void handleDelete(row)}
                        />
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <td
                    colSpan={7}
                    className="rounded-bl-2xl bg-slate-50 px-4 py-3 text-sm font-semibold uppercase tracking-wide text-slate-600"
                  >
                    Total
                  </td>
                  <td className="bg-slate-50 px-4 py-3 whitespace-nowrap text-right font-bold text-slate-900">
                    {formatFinanceExpenseAmount(tableTotals.amountNis, 'ILS')}
                  </td>
                  <td className="bg-slate-50 px-4 py-3 whitespace-nowrap text-right font-semibold text-gray-500">
                    {formatFinanceExpenseAmount(tableTotals.vatNis, 'ILS')}
                  </td>
                  <td className="bg-slate-50 px-4 py-3 whitespace-nowrap text-right font-bold text-emerald-600">
                    {formatFinanceExpenseAmount(tableTotals.totalNis, 'ILS')}
                  </td>
                  <td colSpan={4} className="rounded-br-2xl bg-slate-50 px-4 py-3" />
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      <AddExpenseDrawer
        open={drawerOpen}
        editRow={editRow}
        canManageRestrictedKinds={canManageRestrictedKinds}
        onClose={closeDrawer}
        onSaved={refreshExpenses}
      />
      <ExpenseDocumentsDrawer
        open={Boolean(docsRow)}
        row={docsRow}
        onClose={() => setDocsRow(null)}
        onChanged={refreshExpenses}
        onOpenDocument={(docs, index) => {
          setViewerDocs(docs);
          setViewerIndex(index);
        }}
      />
      <DocumentViewerModal
        isOpen={viewerIndex !== null && viewerDocs.length > 0}
        onClose={() => {
          setViewerIndex(null);
          setViewerDocs([]);
        }}
        documents={viewerDocs}
        initialIndex={viewerIndex ?? 0}
        bucketName={FINANCE_EXPENSE_DOCUMENTS_BUCKET}
      />
      {paidMethodModal
        ? ReactDOM.createPortal(
            <div className="fixed inset-0 z-[140] flex items-center justify-center p-4">
              <div
                className="absolute inset-0 bg-black/40"
                onClick={paidMethodSaving ? undefined : closePaidMethodModal}
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="paid-method-modal-title"
                className="relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3
                      id="paid-method-modal-title"
                      className="text-lg font-bold text-slate-900"
                    >
                      {paidMethodModal.methodOnly
                        ? 'Set paid by'
                        : paidMethodModal.rows.length > 1
                          ? `Mark ${paidMethodModal.rows.length} as paid`
                          : 'Mark as paid'}
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-500">
                      {paidMethodModal.methodOnly
                        ? paidMethodModal.rows.length > 1
                          ? `Choose how these ${paidMethodModal.rows.length} expenses were paid.`
                          : 'Choose how this expense was paid.'
                        : paidMethodModal.rows.length > 1
                          ? 'Choose one payment method for all selected expenses.'
                          : 'Choose how this expense was paid.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm btn-circle"
                    onClick={closePaidMethodModal}
                    disabled={paidMethodSaving}
                    aria-label="Close"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>

                <div className="mt-4 space-y-2">
                  {FINANCE_EXPENSE_PAYMENT_METHODS.map((method) => {
                    const selected = paidMethodModal.method === method;
                    return (
                      <button
                        key={method}
                        type="button"
                        disabled={paidMethodSaving}
                        onClick={() =>
                          setPaidMethodModal((prev) =>
                            prev ? { ...prev, method } : prev,
                          )
                        }
                        className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition ${
                          selected
                            ? 'border-emerald-500 bg-emerald-50 font-semibold text-emerald-800'
                            : 'border-slate-200 bg-white font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {FINANCE_EXPENSE_PAYMENT_METHOD_LABEL[method]}
                        <span
                          className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-emerald-500 bg-emerald-500'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {selected ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={closePaidMethodModal}
                    disabled={paidMethodSaving}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn rounded-full border-none bg-emerald-600 px-6 text-white hover:bg-emerald-700"
                    onClick={() => void savePaidMethodModal()}
                    disabled={paidMethodSaving || !paidMethodModal.method}
                  >
                    {paidMethodSaving ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : paidMethodModal.methodOnly ? (
                      paidMethodModal.rows.length > 1 ? (
                        `Update ${paidMethodModal.rows.length}`
                      ) : (
                        'Save'
                      )
                    ) : paidMethodModal.rows.length > 1 ? (
                      `Mark ${paidMethodModal.rows.length} paid`
                    ) : (
                      'Save'
                    )}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};

export default FinanceExpensesTab;
