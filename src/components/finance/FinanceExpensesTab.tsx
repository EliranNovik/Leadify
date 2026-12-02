import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import { Link } from 'react-router-dom';
import {
  BanknotesIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CalendarDaysIcon,
  DocumentTextIcon,
  EllipsisVerticalIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import AddExpenseDrawer from './AddExpenseDrawer';
import CashBoxPage from './CashBoxPage';
import ExpenseDocumentsDrawer from './ExpenseDocumentsDrawer';
import DocumentViewerModal, { type DocumentViewerItem } from '../DocumentViewerModal';
import {
  deleteFinanceExpense,
  fetchFinanceExpenseEntries,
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
  financeExpenseKindSupportsPaid,
  financeExpenseVatAmount,
  formatFinanceExpenseAmount,
  nextCalendarMonthRange,
  normalizeFinanceExpensePaymentMethod,
  updateFinanceExpensePaid,
  type FinanceExpenseEntryRow,
  type FinanceExpenseKind,
  type FinanceExpensePaymentMethod,
} from '../../lib/financeExpenseCreate';
import { FINANCE_EXPENSE_DOCUMENTS_BUCKET } from '../../lib/financeExpenseDocuments';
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

const EXPENSE_SUMMARY_THEMES: Record<
  'total' | FinanceExpenseKind,
  { bg: string; border: string; title: string; muted: string; icon: string; iconBg: string }
> = {
  total: {
    bg: 'bg-[#f4ecff]',
    border: 'border-[#eadbff]',
    title: 'text-[#342b56]',
    muted: 'text-[#6d6791]',
    icon: 'text-[#8a63d2]',
    iconBg: 'bg-white/70',
  },
  lead: {
    bg: 'bg-[#e8f8f2]',
    border: 'border-[#cfeede]',
    title: 'text-[#2a5f50]',
    muted: 'text-[#578874]',
    icon: 'text-[#2d947b]',
    iconBg: 'bg-white/70',
  },
  subcontractor: {
    bg: 'bg-[#fff4e6]',
    border: 'border-[#fde4c3]',
    title: 'text-[#7a4a12]',
    muted: 'text-[#a67c3d]',
    icon: 'text-[#d97706]',
    iconBg: 'bg-white/70',
  },
  other_firm: {
    bg: 'bg-[#eaf0ff]',
    border: 'border-[#d6e2ff]',
    title: 'text-[#2f3f7a]',
    muted: 'text-[#5f73a8]',
    icon: 'text-[#4b63c9]',
    iconBg: 'bg-white/70',
  },
  office: {
    bg: 'bg-[#f1f5f9]',
    border: 'border-[#e2e8f0]',
    title: 'text-[#334155]',
    muted: 'text-[#64748b]',
    icon: 'text-[#64748b]',
    iconBg: 'bg-white/70',
  },
  marketing: {
    bg: 'bg-[#f4ecff]',
    border: 'border-[#eadbff]',
    title: 'text-[#342b56]',
    muted: 'text-[#6d6791]',
    icon: 'text-[#8a63d2]',
    iconBg: 'bg-white/70',
  },
  rent: {
    bg: 'bg-[#eaf0ff]',
    border: 'border-[#d6e2ff]',
    title: 'text-[#2f3f7a]',
    muted: 'text-[#5f73a8]',
    icon: 'text-[#4b63c9]',
    iconBg: 'bg-white/70',
  },
  partner_draws: {
    bg: 'bg-[#e8f8f2]',
    border: 'border-[#cfeede]',
    title: 'text-[#2a5f50]',
    muted: 'text-[#578874]',
    icon: 'text-[#2d947b]',
    iconBg: 'bg-white/70',
  },
  loan: {
    bg: 'bg-[#fdf0f4]',
    border: 'border-[#f7d7e1]',
    title: 'text-[#7a2f4a]',
    muted: 'text-[#a4687f]',
    icon: 'text-[#d6336c]',
    iconBg: 'bg-white/70',
  },
  paid_by_office: {
    bg: 'bg-[#fff7ed]',
    border: 'border-[#fde3c7]',
    title: 'text-[#7c3a0f]',
    muted: 'text-[#a9743c]',
    icon: 'text-[#ea8a1f]',
    iconBg: 'bg-white/70',
  },
};

function TotalPill({
  label,
  value,
  icon: Icon,
  theme,
  loading = false,
  active = false,
  isZero = false,
  onClick,
}: {
  label: string;
  value: string;
  icon: React.ElementType;
  theme: (typeof EXPENSE_SUMMARY_THEMES)['total'];
  loading?: boolean;
  active?: boolean;
  isZero?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={`${label}: ${value}`}
      className={`flex h-[4.5rem] min-w-0 items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left shadow-sm transition-all duration-300 ${theme.bg} ${theme.border} ${
        active ? 'ring-2 ring-primary/40 scale-[1.02]' : 'hover:scale-[1.02] hover:shadow-md'
      }`}
    >
      <div className="min-w-0">
        <p className={`truncate text-sm font-semibold leading-tight sm:text-base ${theme.title}`}>{label}</p>
        {loading ? (
          <span className="loading loading-spinner loading-xs mt-1" />
        ) : (
          <p
            className={`mt-0.5 truncate text-sm font-bold leading-tight tabular-nums sm:text-base ${
              isZero ? theme.muted : theme.title
            }`}
          >
            {value}
          </p>
        )}
      </div>
      <div className="shrink-0 p-1">
        <Icon className={`h-8 w-8 ${theme.icon}`} aria-hidden />
      </div>
    </button>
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

function localDateIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
  canManageRestrictedKinds: boolean,
): string {
  return `${canManageRestrictedKinds ? 'restricted' : 'standard'}|${dateFrom}|${dateTo}|${search.trim().toLowerCase()}`;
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
  if (!src || failed) return null;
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

  if (row.kind === 'other_firm' || row.kind === 'office') {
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
    financeExpensesCacheKey('', initialDate, initialDate, canManageRestrictedKinds),
  );
  const [rows, setRows] = useState<FinanceExpenseEntryRow[]>(() => initialCache?.rows || []);
  const [loading, setLoading] = useState(() => !initialCache);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editRow, setEditRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [docsRow, setDocsRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [viewerDocs, setViewerDocs] = useState<DocumentViewerItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [paidMethodModal, setPaidMethodModal] = useState<{
    row: FinanceExpenseEntryRow;
    method: FinanceExpensePaymentMethod | '';
  } | null>(null);
  const [paidMethodSaving, setPaidMethodSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<FinanceExpenseKind | ''>('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterVendor, setFilterVendor] = useState('');
  const [filterPaid, setFilterPaid] = useState<'' | 'paid' | 'unpaid'>('');
  const [dateFrom, setDateFrom] = useState(localDateIso);
  const [dateTo, setDateTo] = useState(localDateIso);
  const [cashBoxRows, setCashBoxRows] = useState<CashBoxTransaction[]>(() => initialCache?.cashBoxRows || []);
  const [cashBoxOpen, setCashBoxOpen] = useState(false);
  const [openCashTransactionOnEntry, setOpenCashTransactionOnEntry] = useState(false);
  const [cashTransactionDirection, setCashTransactionDirection] = useState<'add' | 'remove'>('add');
  const [nisAmountByRow, setNisAmountByRow] = useState<Map<string, number>>(
    () => initialCache?.nisAmountByRow || new Map(),
  );
  const [showKindTotals, setShowKindTotals] = useState(false);
  const [futurePaymentsNis, setFuturePaymentsNis] = useState(0);
  const [futurePaymentsLoading, setFuturePaymentsLoading] = useState(false);
  const nextMonth = useMemo(() => nextCalendarMonthRange(), []);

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

  const load = useCallback(async (force = false) => {
    const cacheKey = financeExpensesCacheKey(search, dateFrom, dateTo, canManageRestrictedKinds);
    void loadFuturePayments();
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
  }, [canManageRestrictedKinds, dateFrom, dateTo, loadFuturePayments, search]);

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
        row,
        method: row.payment_method || '',
      });
      return;
    }
    const previousPaid = row.paid;
    const previousMethod = row.payment_method;
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey ? { ...r, paid: false, payment_method: null } : r,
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
            ? { ...r, paid: previousPaid, payment_method: previousMethod }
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
    const { row } = paidMethodModal;
    const previousPaid = row.paid;
    const previousMethod = row.payment_method;
    setPaidMethodSaving(true);
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey ? { ...r, paid: true, payment_method: method } : r,
      ),
    );
    try {
      await updateFinanceExpensePaid(row, { paid: true, paymentMethod: method });
      financeExpensesViewCache.clear();
      setPaidMethodModal(null);
    } catch (err: any) {
      console.error('[FinanceExpensesTab] paid method modal:', err);
      setRows((prev) =>
        prev.map((r) =>
          r.listKey === row.listKey
            ? { ...r, paid: previousPaid, payment_method: previousMethod }
            : r,
        ),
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
      if (filterKind && row.kind !== filterKind) return;
      const label = String(row.category_label || '').trim();
      if (label) labels.add(label);
    });
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [visibleRows, filterKind]);

  const vendorOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    visibleRows.forEach((row) => {
      if (filterKind && row.kind !== filterKind) return;
      const label = String(row.vendor_label || '').trim();
      if (!label) return;
      const key = row.firm_id ? `firm:${row.firm_id}` : `vendor:${label.toLowerCase()}`;
      if (!byKey.has(key)) byKey.set(key, label);
    });
    return [...byKey.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [visibleRows, filterKind]);

  useEffect(() => {
    if (filterCategory && !categoryOptions.includes(filterCategory)) {
      setFilterCategory('');
    }
  }, [categoryOptions, filterCategory]);

  useEffect(() => {
    if (filterVendor && !vendorOptions.some((opt) => opt.value === filterVendor)) {
      setFilterVendor('');
    }
  }, [vendorOptions, filterVendor]);

  const filteredRows = useMemo(() => {
    return visibleRows.filter((row) => {
      if (filterKind && row.kind !== filterKind) return false;
      if (filterCategory) {
        const label = String(row.category_label || '').trim();
        if (label !== filterCategory) return false;
      }
      if (filterVendor) {
        const label = String(row.vendor_label || '').trim();
        if (filterVendor.startsWith('firm:')) {
          if (`firm:${row.firm_id || ''}` !== filterVendor) return false;
        } else if (filterVendor.startsWith('vendor:')) {
          if (`vendor:${label.toLowerCase()}` !== filterVendor) return false;
        } else {
          return false;
        }
      }
      if (filterPaid) {
        if (!financeExpenseKindSupportsPaid(row.kind)) return false;
        if (filterPaid === 'paid' && !row.paid) return false;
        if (filterPaid === 'unpaid' && row.paid) return false;
      }
      return true;
    });
  }, [visibleRows, filterKind, filterCategory, filterVendor, filterPaid]);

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

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-3">
          <div className="inline-flex min-w-0 flex-wrap items-center gap-2">
            <div className="h-[4.5rem] w-[11.5rem] shrink-0 sm:w-52 [&>button]:h-full [&>button]:w-full">
              <TotalPill
                label="Total Expenses"
                icon={BanknotesIcon}
                theme={EXPENSE_SUMMARY_THEMES.total}
                value={formatFinanceExpenseAmount(totalNis, 'ILS')}
                isZero={!totalNis}
                loading={loading && rows.length === 0}
                active={!filterKind}
                onClick={() => setFilterKind('')}
              />
            </div>
            <div
              className="flex h-[4.5rem] w-[13.5rem] shrink-0 items-center justify-between gap-2 rounded-2xl border border-[#f7d7e1] bg-[#fdf0f4] px-3 py-2.5 shadow-sm sm:w-56"
              title={`Total future payments for ${nextMonth.label}`}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold leading-tight text-[#7a2f4a] sm:text-base">
                  Total future payments
                </p>
                <p className="truncate text-[11px] font-medium leading-tight text-[#a4687f]">
                  Next month · {nextMonth.label}
                </p>
                {futurePaymentsLoading ? (
                  <span className="loading loading-spinner loading-xs mt-0.5" />
                ) : (
                  <p
                    className={`truncate text-sm font-bold leading-tight tabular-nums sm:text-base ${
                      futurePaymentsNis ? 'text-[#7a2f4a]' : 'text-[#a4687f]'
                    }`}
                  >
                    {formatFinanceExpenseAmount(futurePaymentsNis, 'ILS')}
                  </p>
                )}
              </div>
              <div className="shrink-0 p-1">
                <CalendarDaysIcon className="h-8 w-8 text-[#d6336c]" aria-hidden />
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowKindTotals((prev) => !prev)}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1 py-0.5 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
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

          <div className="grid min-h-[4.5rem] w-full grid-cols-[1.2fr_1.8fr] overflow-hidden rounded-2xl bg-gradient-to-tr from-teal-600 via-emerald-500 to-green-500 shadow-xl sm:w-72">
            <button
              type="button"
              onClick={() => {
                setOpenCashTransactionOnEntry(false);
                setCashBoxOpen(true);
              }}
              className="group flex min-h-[4.5rem] flex-col items-start justify-center px-3 py-2.5 text-left text-white transition hover:bg-white/10"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-white/80">Cash box</p>
              <p className="text-left text-lg font-bold tabular-nums text-white">
                {formatCashBoxNis(cashBoxBalance)}
              </p>
            </button>
            <div className="grid grid-cols-2">
              <button
                type="button"
                className="flex items-center justify-center bg-emerald-600 px-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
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
                className="flex items-center justify-center bg-rose-600 px-2 text-sm font-semibold text-white transition hover:bg-rose-700"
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

        {showKindTotals ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {visibleKindTotals.map((kindMeta) => {
              const kindTotalNis = totalsByKind.get(kindMeta.id) || 0;
              return (
                <TotalPill
                  key={kindMeta.id}
                  label={kindMeta.label}
                  icon={kindMeta.icon}
                  theme={EXPENSE_SUMMARY_THEMES[kindMeta.id]}
                  value={formatFinanceExpenseAmount(kindTotalNis, 'ILS')}
                  isZero={!kindTotalNis}
                  loading={loading && rows.length === 0}
                  active={filterKind === kindMeta.id}
                  onClick={() =>
                    setFilterKind((prev) => (prev === kindMeta.id ? '' : kindMeta.id))
                  }
                />
              );
            })}
          </div>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <label className="form-control w-full min-w-0 max-w-xs sm:w-56 sm:max-w-none">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">Search</span>
            </span>
            <div className="relative">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-4 top-1/2 z-10 h-5 w-5 -translate-y-1/2 text-gray-400" />
              <input
                className="input input-bordered w-full rounded-full bg-white pl-11"
                placeholder="Search..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </label>

          <label className="form-control w-full sm:w-40">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">Kind</span>
            </span>
            <select
              className="select select-bordered w-full bg-white"
              value={filterKind}
              onChange={(e) => setFilterKind((e.target.value || '') as FinanceExpenseKind | '')}
            >
              <option value="">All kinds</option>
              {visibleKindTotals.map((kindMeta) => (
                <option key={kindMeta.id} value={kindMeta.id}>
                  {kindMeta.label}
                </option>
              ))}
            </select>
          </label>

          <label className="form-control w-full sm:w-44">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">Category</span>
            </span>
            <select
              className="select select-bordered w-full bg-white"
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
            >
              <option value="">All categories</option>
              {categoryOptions.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="form-control w-full sm:w-48">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">
                Vendor / firm
              </span>
            </span>
            <select
              className="select select-bordered w-full bg-white"
              value={filterVendor}
              onChange={(e) => setFilterVendor(e.target.value)}
            >
              <option value="">All vendors</option>
              {vendorOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="form-control w-full sm:w-36">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">Paid</span>
            </span>
            <select
              className="select select-bordered w-full bg-white"
              value={filterPaid}
              onChange={(e) => setFilterPaid((e.target.value || '') as '' | 'paid' | 'unpaid')}
            >
              <option value="">All</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Not paid</option>
            </select>
          </label>

          <label className="form-control w-full sm:w-40">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">From</span>
            </span>
            <input
              type="date"
              className="input input-bordered w-full bg-white"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </label>

          <label className="form-control w-full sm:w-40">
            <span className="label py-1">
              <span className="label-text text-xs font-semibold uppercase tracking-wide text-gray-500">To</span>
            </span>
            <input
              type="date"
              className="input input-bordered w-full bg-white"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="inline-flex h-12 items-center justify-center gap-1.5 rounded-full border-none bg-[#391BC8] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#2f16aa]"
            onClick={openCreate}
          >
            <PlusIcon className="h-4 w-4" />
            Add expense
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[72rem] table-fixed border-separate border-spacing-0 text-base">
          {TABLE_COLGROUP}
          <thead>
            <tr>
              <th className="px-4 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Created by
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Date
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Kind
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Vendor / related
              </th>
              <th className="px-4 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Category
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-sm font-semibold uppercase tracking-wide text-gray-500">
                Amount
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-sm font-semibold uppercase tracking-wide text-gray-500">
                VAT
              </th>
              <th className="px-4 pb-2 pt-0 text-right text-sm font-semibold uppercase tracking-wide text-gray-500">
                Total NIS
              </th>
              <th className="w-24 px-1 pb-2 pt-0 text-center text-sm font-semibold uppercase tracking-wide text-gray-500">
                Documents
              </th>
              <th className="w-16 px-1 pb-2 pt-0 text-center text-sm font-semibold uppercase tracking-wide text-gray-500">
                Paid
              </th>
              <th className="w-36 px-2 pb-2 pt-0 text-left text-sm font-semibold uppercase tracking-wide text-gray-500">
                Paid by
              </th>
              <th className="w-12 px-1 pb-2 pt-0 text-right text-sm font-semibold uppercase tracking-wide text-gray-500">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={12}
                  className="rounded-2xl bg-white py-10 text-center shadow-sm"
                >
                  <span className="loading loading-spinner loading-md text-blue-600" />
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={12}
                  className="rounded-2xl bg-white py-10 text-center text-base text-gray-500 shadow-sm"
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
                  return (
                    <tr key={row.listKey}>
                      <td
                        className={`bg-white px-4 py-3 whitespace-nowrap text-gray-700 ${rowLine} ${first ? 'rounded-tl-2xl' : ''}`}
                      >
                        <CreatedByCell name={row.created_by_name} photoUrl={row.created_by_photo} />
                      </td>
                      <td className={`bg-white px-4 py-3 whitespace-nowrap text-gray-500 ${rowLine}`}>
                        <div className="leading-snug">
                          <div>{formatDate(row.expense_date)}</div>
                          {row.due_date || row.recurrence_frequency ? (
                            <div className="mt-0.5 text-xs text-slate-400">
                              {row.due_date ? `Due ${formatDate(row.due_date)}` : null}
                              {row.due_date && row.recurrence_frequency ? ' · ' : null}
                              {row.recurrence_frequency
                                ? FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL[row.recurrence_frequency]
                                : null}
                            </div>
                          ) : null}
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
                        {supportsPaid ? (
                          <input
                            type="checkbox"
                            className={PAID_TOGGLE_CLASS}
                            checked={row.paid}
                            aria-label={row.paid ? 'Paid' : 'Unpaid'}
                            title={row.paid ? 'Paid' : 'Unpaid'}
                            onChange={(e) => void handlePaidToggle(row, e.target.checked)}
                          />
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td className={`w-36 bg-white px-2 py-3 ${rowLine}`}>
                        {supportsPaid && row.paid ? (
                          <select
                            className={
                              row.payment_method
                                ? PAID_BY_SELECT_FILLED_CLASS
                                : PAID_BY_SELECT_EMPTY_CLASS
                            }
                            style={{ backgroundImage: PAID_BY_CHEVRON }}
                            value={row.payment_method || ''}
                            aria-label="Paid by"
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
                    colSpan={5}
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
                      Mark as paid
                    </h3>
                    <p className="mt-0.5 text-sm text-slate-500">
                      Choose how this expense was paid.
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
