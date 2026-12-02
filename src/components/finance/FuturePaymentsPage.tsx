import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  ArrowLeftIcon,
  ArrowPathIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  DocumentTextIcon,
  EllipsisVerticalIcon,
  PencilSquareIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import FinanceOutlinedField, {
  FINANCE_OUTLINED_CONTROL,
  FINANCE_OUTLINED_SELECT,
} from './FinanceOutlinedField';
import AddExpenseDrawer from './AddExpenseDrawer';
import ExpenseDocumentsDrawer from './ExpenseDocumentsDrawer';
import DocumentViewerModal, { type DocumentViewerItem } from '../DocumentViewerModal';
import {
  FINANCE_EXPENSE_KIND_LABEL,
  FINANCE_EXPENSE_PAYMENT_METHODS,
  FINANCE_EXPENSE_PAYMENT_METHOD_LABEL,
  FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL,
  FINANCE_EXPENSE_RECURRENCE_HORIZON,
  bulkExtendFutureFinancePayments,
  bulkRemoveFutureFinancePayments,
  bulkUpdateFutureFinancePaymentAmounts,
  canEditFinanceExpenseKind,
  canViewFinanceExpenseKind,
  extendFutureFinancePaymentSeries,
  fetchFutureFinancePayments,
  financeExpenseVatAmount,
  formatFinanceExpenseAmount,
  materializeFutureFinancePayment,
  nextCalendarMonthRange,
  normalizeFinanceExpensePaymentMethod,
  stopFutureFinancePaymentsFromDate,
  updateFutureFinancePaymentAmount,
  updateFutureFinancePaymentPaid,
  type FinanceExpenseEntryRow,
  type FinanceExpenseKind,
  type FinanceExpensePaymentMethod,
  type FutureFinancePaymentRow,
} from '../../lib/financeExpenseCreate';
import {
  FINANCE_EXPENSE_DOCUMENTS_BUCKET,
  FINANCE_EXPENSE_DOCUMENT_TYPES,
  FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL,
  type FinanceExpenseDocumentType,
} from '../../lib/financeExpenseDocuments';
import { convertToNIS, createBoiDateRateConverter } from '../../lib/boiCurrencyConversion';

type Props = {
  onBack: () => void;
  canManageRestrictedKinds?: boolean;
};

type FilterOption = {
  value: string;
  label: string;
  imageUrl?: string | null;
};

const FILTER_INPUT_SHELL =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 transition-colors focus-within:border-blue-500';

const PAID_TOGGLE_CLASS =
  'toggle toggle-success toggle-sm border-0 bg-slate-200 [--tglbg:theme(colors.slate.200)] checked:bg-emerald-500 checked:[--tglbg:theme(colors.emerald.500)] disabled:opacity-40';

const PAID_BY_SELECT_CLASS =
  'h-8 w-full max-w-[10rem] cursor-pointer appearance-none rounded-full border bg-[length:0.9rem] bg-[position:right_0.65rem_center] bg-no-repeat py-0 pl-3 pr-8 text-xs font-medium shadow-sm outline-none transition focus:ring-2';

const PAID_BY_SELECT_EMPTY_CLASS = `${PAID_BY_SELECT_CLASS} border-slate-200 bg-slate-50 text-slate-400 hover:border-slate-300 hover:bg-white focus:border-slate-300 focus:ring-slate-100`;

const PAID_BY_SELECT_FILLED_CLASS = `${PAID_BY_SELECT_CLASS} border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-300 hover:bg-emerald-50/80 focus:border-emerald-400 focus:ring-emerald-100`;

const PAID_BY_CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%2394a3b8' stroke-width='2'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' d='M19.5 8.25l-7.5 7.5-7.5-7.5'/%3E%3C/svg%3E\")";

function localDateIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Today through end of next calendar month. */
function defaultFuturePaymentsDateRange(from = new Date()): { start: string; end: string } {
  return {
    start: localDateIso(from),
    end: nextCalendarMonthRange(from).end,
  };
}

function toExpenseEntryRow(row: FutureFinancePaymentRow): FinanceExpenseEntryRow {
  return {
    id: row.entryId,
    listKey: `${row.destination_table}:${row.destination_id}`,
    created_at: '',
    kind: row.kind,
    destination_table: row.destination_table,
    destination_id: row.destination_id,
    expense_date: row.expense_date,
    amount: row.amount,
    include_vat: row.include_vat,
    paid: Boolean(row.paid),
    payment_method: row.payment_method || null,
    currency_code: row.currency_code,
    firm_id: row.firm_id,
    firm_image_url: row.firm_image_url,
    new_lead_id: null,
    legacy_lead_id: null,
    category_label: row.category_label,
    vendor_label: row.vendor_label,
    lead_number: row.lead_number,
    notes: null,
    due_date: row.due_date,
    recurrence_frequency: row.frequency,
    recurrence_mode: row.mode,
    recurrence_group_id: row.groupId.startsWith('entry:') ? null : row.groupId,
    created_by: null,
    created_by_name: null,
    created_by_photo: null,
    documents: row.documents || [],
  };
}

function formatDate(value: string): string {
  const d = new Date(`${value.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function VendorAvatar({
  url,
  name,
  className = 'h-7 w-7',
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

function FilterMultiSelect({
  label,
  values,
  options,
  allLabel,
  onChange,
  className = '',
  dropdownClassName = '',
  showImages = false,
}: {
  label: string;
  values: string[];
  options: FilterOption[];
  allLabel: string;
  onChange: (values: string[]) => void;
  className?: string;
  dropdownClassName?: string;
  showImages?: boolean;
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
    if (values.includes(next)) onChange(values.filter((value) => value !== next));
    else onChange([...values, next]);
    setQuery('');
  };

  const showSelectedImage = Boolean(showImages && selected.length === 1 && !open);

  return (
    <div className={`${FILTER_INPUT_SHELL} ${className}`}>
      <div ref={boxRef} className="relative">
        <div className="relative flex items-center gap-2">
          {showSelectedImage ? (
            <VendorAvatar url={selected[0].imageUrl} name={selected[0].label} />
          ) : null}
          <input
            className="w-full min-w-0 flex-1 border-0 bg-transparent py-0.5 pr-14 text-sm text-slate-900 outline-none placeholder:text-slate-400"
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
            className={`absolute left-0 top-full z-30 mt-1 min-w-full overflow-visible rounded-lg border border-slate-200 bg-white py-1 shadow-lg ${
              dropdownClassName || 'w-80 sm:w-96'
            }`}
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
                        <VendorAvatar url={opt.imageUrl} name={opt.label} />
                      ) : null}
                      <span className="min-w-0 truncate">{opt.label}</span>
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

function RowActionsMenu({
  canEdit,
  canEditAmount,
  canExtend,
  canDelete,
  canStop,
  onEdit,
  onEditAmount,
  onExtend,
  onDelete,
  onStop,
}: {
  canEdit: boolean;
  canEditAmount: boolean;
  canExtend: boolean;
  canDelete: boolean;
  canStop: boolean;
  onEdit: () => void;
  onEditAmount: () => void;
  onExtend: () => void;
  onDelete: () => void;
  onStop: () => void;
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

  if (!canEdit && !canEditAmount && !canExtend && !canDelete && !canStop) return null;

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
              className="menu fixed z-[120] w-48 rounded-box border border-gray-200 bg-base-100 p-2 shadow-lg"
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
              {canEditAmount ? (
                <li>
                  <button
                    type="button"
                    className="flex items-center gap-2"
                    onClick={() => {
                      setOpen(false);
                      onEditAmount();
                    }}
                  >
                    <PencilSquareIcon className="h-4 w-4" />
                    Edit amount
                  </button>
                </li>
              ) : null}
              {canExtend ? (
                <li>
                  <button
                    type="button"
                    className="flex items-center gap-2"
                    onClick={() => {
                      setOpen(false);
                      onExtend();
                    }}
                  >
                    <ArrowPathIcon className="h-4 w-4" />
                    Extend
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
                    Delete this payment
                  </button>
                </li>
              ) : null}
              {canStop ? (
                <li>
                  <button
                    type="button"
                    className="flex items-center gap-2 text-error"
                    onClick={() => {
                      setOpen(false);
                      onStop();
                    }}
                  >
                    <XMarkIcon className="h-4 w-4" />
                    Stop from date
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

const FuturePaymentsPage: React.FC<Props> = ({
  onBack,
  canManageRestrictedKinds = false,
}) => {

  const [rows, setRows] = useState<FutureFinancePaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [vendorFilters, setVendorFilters] = useState<string[]>([]);
  const [kindFilters, setKindFilters] = useState<FinanceExpenseKind[]>([]);
  const [categoryFilters, setCategoryFilters] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState(() => defaultFuturePaymentsDateRange().start);
  const [dateTo, setDateTo] = useState(() => defaultFuturePaymentsDateRange().end);
  const [filterDocumentType, setFilterDocumentType] = useState<FinanceExpenseDocumentType | ''>(
    '',
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [nisByKey, setNisByKey] = useState<Map<string, number>>(new Map());

  const [editRow, setEditRow] = useState<FutureFinancePaymentRow | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [stopGroupId, setStopGroupId] = useState<string | null>(null);
  const [stopFromDate, setStopFromDate] = useState(localDateIso);
  const [stopping, setStopping] = useState(false);

  const [bulkAmount, setBulkAmount] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const [docsRow, setDocsRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [viewerDocs, setViewerDocs] = useState<DocumentViewerItem[]>([]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [drawerEditRow, setDrawerEditRow] = useState<FinanceExpenseEntryRow | null>(null);
  const [drawerOpening, setDrawerOpening] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchFutureFinancePayments();
      const visible = data.filter((row) =>
        canViewFinanceExpenseKind(row.kind, canManageRestrictedKinds),
      );
      setRows(visible);
      setSelected(new Set());

      const dates = visible.map((r) => r.due_date).filter(Boolean);
      const from = dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : localDateIso();
      const to = dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : localDateIso();
      try {
        const converter = await createBoiDateRateConverter({ dateWindow: { from, to } });
        const next = new Map<string, number>();
        for (const row of visible) {
          next.set(
            row.listKey,
            await converter.toNis(row.amount, row.currency_code || 'ILS', row.due_date),
          );
        }
        setNisByKey(next);
      } catch {
        const next = new Map<string, number>();
        visible.forEach((row) => {
          next.set(row.listKey, convertToNIS(row.amount, row.currency_code || 'ILS'));
        });
        setNisByKey(next);
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error?.message || 'Failed to load future payments');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [canManageRestrictedKinds]);

  useEffect(() => {
    void load();
  }, [load]);

  const vendorOptions = useMemo(() => {
    const byKey = new Map<string, FilterOption>();
    rows.forEach((row) => {
      const label = String(row.vendor_label || '').trim();
      if (!label) return;
      const value = row.firm_id ? `firm:${row.firm_id}` : `vendor:${label.toLowerCase()}`;
      const imageUrl = String(row.firm_image_url || '').trim() || null;
      const existing = byKey.get(value);
      if (!existing) {
        byKey.set(value, { value, label, imageUrl });
        return;
      }
      if (!existing.imageUrl && imageUrl) {
        byKey.set(value, { value, label: existing.label, imageUrl });
      }
    });
    return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  const kindOptions = useMemo(() => {
    const kinds = new Set<FinanceExpenseKind>();
    rows.forEach((row) => kinds.add(row.kind));
    return [...kinds]
      .map((kind) => ({
        value: kind,
        label: FINANCE_EXPENSE_KIND_LABEL[kind] || kind,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [rows]);

  const categoryOptions = useMemo(() => {
    const cats = new Set<string>();
    rows.forEach((row) => {
      const label = String(row.category_label || '').trim();
      if (label) cats.add(label);
    });
    return [...cats]
      .sort((a, b) => a.localeCompare(b))
      .map((label) => ({ value: label, label }));
  }, [rows]);

  useEffect(() => {
    const allowed = new Set(vendorOptions.map((opt) => opt.value));
    setVendorFilters((prev) => {
      const next = prev.filter((value) => allowed.has(value));
      return next.length === prev.length ? prev : next;
    });
  }, [vendorOptions]);

  useEffect(() => {
    const allowed = new Set(kindOptions.map((opt) => opt.value));
    setKindFilters((prev) => {
      const next = prev.filter((value) => allowed.has(value));
      return next.length === prev.length ? prev : next;
    });
  }, [kindOptions]);

  useEffect(() => {
    const allowed = new Set(categoryOptions.map((opt) => opt.value));
    setCategoryFilters((prev) => {
      const next = prev.filter((value) => allowed.has(value));
      return next.length === prev.length ? prev : next;
    });
  }, [categoryOptions]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (dateFrom && row.due_date < dateFrom) return false;
      if (dateTo && row.due_date > dateTo) return false;
      if (kindFilters.length && !kindFilters.includes(row.kind)) return false;
      if (categoryFilters.length) {
        const cat = String(row.category_label || '').trim();
        if (!categoryFilters.includes(cat)) return false;
      }
      if (vendorFilters.length) {
        const label = String(row.vendor_label || '').trim();
        const firmKey = row.firm_id ? `firm:${row.firm_id}` : '';
        const vendorKey = label ? `vendor:${label.toLowerCase()}` : '';
        if (!vendorFilters.some((selected) => selected === firmKey || selected === vendorKey)) {
          return false;
        }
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
    rows,
    dateFrom,
    dateTo,
    kindFilters,
    categoryFilters,
    vendorFilters,
    filterDocumentType,
  ]);

  const tableTotals = useMemo(() => {
    let amountNis = 0;
    let vatNis = 0;
    let totalNisSum = 0;
    filteredRows.forEach((row) => {
      const nis = nisByKey.get(row.listKey) || 0;
      const amountInclVat = Number(row.amount) || 0;
      const vat = financeExpenseVatAmount({
        amount: row.amount,
        include_vat: row.include_vat,
        expense_date: row.expense_date || row.due_date,
      });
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
  }, [filteredRows, nisByKey]);

  const selectedRows = useMemo(
    () => filteredRows.filter((row) => selected.has(row.listKey)),
    [filteredRows, selected],
  );

  const allFilteredSelected =
    filteredRows.length > 0 && filteredRows.every((row) => selected.has(row.listKey));

  const toggleAll = () => {
    if (allFilteredSelected) {
      setSelected(new Set());
      return;
    }
    setSelected(new Set(filteredRows.map((row) => row.listKey)));
  };

  const toggleOne = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openEditAmount = (row: FutureFinancePaymentRow) => {
    setEditRow(row);
    setEditAmount(String(row.amount));
  };

  const openExpenseDrawer = async (row: FutureFinancePaymentRow) => {
    if (!canEditFinanceExpenseKind(row.kind, canManageRestrictedKinds)) {
      toast.error('You cannot edit this expense type');
      return;
    }
    setDrawerOpening(true);
    try {
      const entry = await materializeFutureFinancePayment(row);
      setDrawerEditRow(entry);
      if (row.isProjected) {
        // Refresh list so this occurrence becomes a saved row while drawer is open.
        void load();
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error?.message || 'Could not open expense for editing');
    } finally {
      setDrawerOpening(false);
    }
  };

  const openExpenseDrawerForSelection = () => {
    if (!selectedRows.length) {
      toast.error('Select a payment to edit');
      return;
    }
    void openExpenseDrawer(selectedRows[0]);
  };

  const resolveEditablePayment = async (row: FutureFinancePaymentRow) => {
    if (!row.isProjected) {
      return {
        entryId: row.entryId,
        kind: row.kind,
        destinationTable: row.destination_table,
        destinationId: row.destination_id,
        listKey: row.listKey,
      };
    }
    const entry = await materializeFutureFinancePayment(row);
    await load();
    return {
      entryId: entry.id,
      kind: entry.kind,
      destinationTable: entry.destination_table,
      destinationId: entry.destination_id,
      listKey: entry.listKey,
    };
  };

  const handlePaidToggle = async (row: FutureFinancePaymentRow, paid: boolean) => {
    const previousPaid = row.paid;
    const previousMethod = row.payment_method;
    const nextMethod = paid ? row.payment_method : null;
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey
          ? { ...r, paid, payment_method: nextMethod, isProjected: false }
          : r,
      ),
    );
    try {
      const target = await resolveEditablePayment(row);
      await updateFutureFinancePaymentPaid({
        entryId: target.entryId,
        kind: target.kind,
        destinationTable: target.destinationTable,
        destinationId: target.destinationId,
        paid,
        paymentMethod: nextMethod,
      });
    } catch (err: any) {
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

  const handlePaymentMethodChange = async (
    row: FutureFinancePaymentRow,
    paymentMethod: FinanceExpensePaymentMethod | null,
  ) => {
    if (!paymentMethod) return;
    const previousPaid = row.paid;
    const previousMethod = row.payment_method;
    setRows((prev) =>
      prev.map((r) =>
        r.listKey === row.listKey
          ? { ...r, paid: true, payment_method: paymentMethod, isProjected: false }
          : r,
      ),
    );
    try {
      const target = await resolveEditablePayment(row);
      await updateFutureFinancePaymentPaid({
        entryId: target.entryId,
        kind: target.kind,
        destinationTable: target.destinationTable,
        destinationId: target.destinationId,
        paid: true,
        paymentMethod,
      });
    } catch (err: any) {
      setRows((prev) =>
        prev.map((r) =>
          r.listKey === row.listKey
            ? { ...r, paid: previousPaid, payment_method: previousMethod }
            : r,
        ),
      );
      toast.error(err?.message || 'Failed to update payment method');
    }
  };

  const saveEdit = async () => {
    if (!editRow) return;
    const amount = Number(editAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Enter a valid amount');
      return;
    }
    setSavingEdit(true);
    try {
      await updateFutureFinancePaymentAmount({
        entryId: editRow.entryId,
        destinationTable: editRow.destination_table,
        destinationId: editRow.destination_id,
        amount,
      });
      toast.success(editRow.isProjected ? 'Series amount updated' : 'Payment amount updated');
      setEditRow(null);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to update amount');
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmStop = async () => {
    if (!stopGroupId) return;
    setStopping(true);
    try {
      const result = await stopFutureFinancePaymentsFromDate({
        groupId: stopGroupId,
        fromDate: stopFromDate,
      });
      toast.success(
        result.deleted
          ? `Stopped series · removed ${result.deleted} payment${result.deleted === 1 ? '' : 's'}`
          : 'Future payments stopped from that date',
      );
      setStopGroupId(null);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to stop future payments');
    } finally {
      setStopping(false);
    }
  };

  const runBulkChange = async () => {
    if (!selectedRows.length) {
      toast.error('Select payments first');
      return;
    }
    const amount = Number(bulkAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Enter a valid bulk amount');
      return;
    }
    setBulkBusy(true);
    try {
      const updated = await bulkUpdateFutureFinancePaymentAmounts(selectedRows, amount);
      toast.success(`Updated ${updated} payment${updated === 1 ? '' : 's'}`);
      setBulkAmount('');
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Bulk change failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkRemove = async () => {
    if (!selectedRows.length) {
      toast.error('Select payments first');
      return;
    }
    const ok = window.confirm(
      `Remove ${selectedRows.length} selected future payment${selectedRows.length === 1 ? '' : 's'}?`,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      const result = await bulkRemoveFutureFinancePayments(selectedRows);
      const parts: string[] = [];
      if (result.deleted) parts.push(`removed ${result.deleted}`);
      if (result.stoppedGroups) parts.push(`stopped ${result.stoppedGroups} series`);
      toast.success(parts.join(' · ') || 'Done');
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Bulk remove failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const runDeleteRow = async (row: FutureFinancePaymentRow) => {
    const ok = window.confirm(
      row.isProjected
        ? `Remove this projected payment on ${formatDate(row.due_date)}? Later projections from this date will also stop.`
        : `Delete this payment on ${formatDate(row.due_date)} only? The rest of the series stays.`,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      const result = await bulkRemoveFutureFinancePayments([row]);
      const parts: string[] = [];
      if (result.deleted) parts.push('payment deleted');
      if (result.stoppedGroups) parts.push('projections stopped');
      toast.success(parts.join(' · ') || 'Done');
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Delete failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const extendLabelForFrequency = (frequency: FutureFinancePaymentRow['frequency']) => {
    const n = FINANCE_EXPENSE_RECURRENCE_HORIZON[frequency];
    if (frequency === 'weekly') return `${n} weeks (~2 years)`;
    if (frequency === 'monthly') return `${n} months (2 years)`;
    return `${n} years`;
  };

  const runExtendSeries = async (row: FutureFinancePaymentRow) => {
    const ok = window.confirm(
      `Extend this series by another ${extendLabelForFrequency(row.frequency)} from the last due date?`,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      const result = await extendFutureFinancePaymentSeries({ groupId: row.groupId });
      const parts: string[] = [];
      if (result.created) parts.push(`added ${result.created}`);
      if (result.skipped) parts.push(`skipped ${result.skipped}`);
      toast.success(parts.join(' · ') || 'Series extended');
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Extend failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkExtend = async () => {
    if (!selectedRows.length) {
      toast.error('Select payments first');
      return;
    }
    const seriesCount = new Set(selectedRows.map((row) => row.groupId)).size;
    const ok = window.confirm(
      `Extend ${seriesCount} series by another ~2 years from each last due date?`,
    );
    if (!ok) return;
    setBulkBusy(true);
    try {
      const result = await bulkExtendFutureFinancePayments(selectedRows);
      const parts: string[] = [`extended ${result.series} series`];
      if (result.created) parts.push(`added ${result.created}`);
      if (result.skipped) parts.push(`skipped ${result.skipped}`);
      toast.success(parts.join(' · '));
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Extend failed');
    } finally {
      setBulkBusy(false);
    }
  };

  const totalNis = useMemo(() => {
    let sum = 0;
    filteredRows.forEach((row) => {
      sum += nisByKey.get(row.listKey) || 0;
    });
    return Math.round(sum * 100) / 100;
  }, [filteredRows, nisByKey]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            className="btn btn-ghost btn-sm gap-1 rounded-full"
            onClick={onBack}
          >
            <ArrowLeftIcon className="h-4 w-4" />
            Back
          </button>
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <CalendarDaysIcon className="h-5 w-5 text-[#d6336c]" />
              Future payments
            </h2>
            <p className="text-sm text-slate-500">
              Recurring vendor and lead payments ·{' '}
              {formatFinanceExpenseAmount(totalNis, 'ILS')} total
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <FinanceOutlinedField label="From" className="w-full sm:w-40">
          <input
            type="date"
            className={FINANCE_OUTLINED_CONTROL}
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
          />
        </FinanceOutlinedField>
        <FinanceOutlinedField label="To" className="w-full sm:w-40">
          <input
            type="date"
            className={FINANCE_OUTLINED_CONTROL}
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
          />
        </FinanceOutlinedField>

        <FilterMultiSelect
          className="sm:w-44"
          label="Kind"
          allLabel="All kinds"
          values={kindFilters}
          options={kindOptions}
          onChange={(next) => setKindFilters(next as FinanceExpenseKind[])}
        />
        <FilterMultiSelect
          className="sm:w-48"
          dropdownClassName="w-[28rem] sm:w-[32rem]"
          label="Category"
          allLabel="All categories"
          values={categoryFilters}
          options={categoryOptions}
          onChange={setCategoryFilters}
        />
        <FilterMultiSelect
          className="sm:w-64"
          label="Vendor / lead"
          allLabel="All vendors"
          values={vendorFilters}
          options={vendorOptions}
          showImages
          onChange={setVendorFilters}
        />
        <FinanceOutlinedField label="Documents" className="w-full sm:w-48">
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
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <FinanceOutlinedField label="Bulk amount" className="w-full sm:w-40">
          <input
            className={FINANCE_OUTLINED_CONTROL}
            type="text"
            inputMode="decimal"
            value={bulkAmount}
            onChange={(e) => {
              const next = e.target.value.replace(/[^\d.]/g, '');
              const parts = next.split('.');
              const sanitized =
                parts.length <= 1
                  ? next
                  : `${parts[0]}.${parts.slice(1).join('').replace(/\./g, '')}`;
              setBulkAmount(sanitized);
            }}
            placeholder="New amount"
          />
        </FinanceOutlinedField>

        <button
          type="button"
          className="btn btn-outline btn-sm h-11 rounded-full px-4"
          disabled={
            bulkBusy ||
            !selectedRows.length ||
            !Number.isFinite(Number(bulkAmount)) ||
            String(bulkAmount).trim() === '' ||
            Number(bulkAmount) < 0
          }
          onClick={() => void runBulkChange()}
        >
          Change selected
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm h-11 rounded-full px-4 gap-1"
          disabled={
            bulkBusy ||
            drawerOpening ||
            !selectedRows.length ||
            !canEditFinanceExpenseKind(selectedRows[0]?.kind, canManageRestrictedKinds)
          }
          onClick={openExpenseDrawerForSelection}
        >
          <PencilSquareIcon className="h-4 w-4" />
          {drawerOpening ? 'Opening…' : 'Edit selected'}
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm h-11 rounded-full px-4"
          disabled={bulkBusy || !selectedRows.length}
          onClick={() => void runBulkExtend()}
        >
          <ArrowPathIcon className="h-4 w-4" />
          Extend selected
        </button>
        <button
          type="button"
          className="btn btn-outline btn-error btn-sm h-11 rounded-full px-4"
          disabled={bulkBusy || !selectedRows.length}
          onClick={() => void runBulkRemove()}
        >
          Remove selected
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[64rem] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-3 py-3">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={allFilteredSelected}
                  onChange={toggleAll}
                  aria-label="Select all"
                />
              </th>
              <th className="px-3 py-3">Due</th>
              <th className="px-3 py-3">Vendor / lead</th>
              <th className="px-3 py-3">Kind</th>
              <th className="px-3 py-3">Category</th>
              <th className="px-3 py-3">Frequency</th>
              <th className="px-3 py-3 text-right">Amount</th>
              <th className="px-3 py-3 text-right">VAT</th>
              <th className="px-3 py-3 text-right">NIS</th>
              <th className="px-3 py-3 text-center">Documents</th>
              <th className="px-3 py-3 text-center">Paid</th>
              <th className="px-3 py-3">Paid by</th>
              <th className="px-3 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={13} className="px-3 py-12 text-center">
                  <span className="loading loading-spinner loading-md text-blue-600" />
                </td>
              </tr>
            ) : filteredRows.length === 0 ? (
              <tr>
                <td colSpan={13} className="px-3 py-12 text-center text-slate-500">
                  No future recurring payments.
                </td>
              </tr>
            ) : (
              <>
                {filteredRows.map((row) => {
                  const vatAmount = financeExpenseVatAmount({
                    amount: row.amount,
                    include_vat: row.include_vat,
                    expense_date: row.expense_date || row.due_date,
                  });
                  const canMarkPaid = true;
                  return (
                    <tr key={row.listKey} className="border-b border-slate-50 hover:bg-slate-50/60">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          className="checkbox checkbox-sm"
                          checked={selected.has(row.listKey)}
                          onChange={() => toggleOne(row.listKey)}
                          aria-label={`Select ${row.vendor_label || row.due_date}`}
                        />
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                        {formatDate(row.due_date)}
                        {row.isProjected ? (
                          <span className="ml-1 text-[10px] font-semibold uppercase text-slate-400">
                            projected
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-slate-800">
                          <VendorAvatar
                            url={row.firm_image_url}
                            name={row.vendor_label || 'Vendor'}
                          />
                          <span className="min-w-0 truncate">{row.vendor_label || '—'}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {FINANCE_EXPENSE_KIND_LABEL[row.kind] || row.kind}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{row.category_label || '—'}</td>
                      <td className="px-3 py-2.5 text-slate-400">
                        {FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL[row.frequency]}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                        {formatFinanceExpenseAmount(row.amount, row.currency_code)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-500">
                        {formatFinanceExpenseAmount(vatAmount, row.currency_code)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-emerald-600">
                        {formatFinanceExpenseAmount(nisByKey.get(row.listKey) || 0, 'ILS')}
                      </td>
                      <td className="px-3 py-2.5 text-center">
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
                          onClick={() => setDocsRow(toExpenseEntryRow(row))}
                        >
                          <DocumentTextIcon className="h-6 w-6" />
                          {row.documents?.length ? (
                            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-bold leading-none text-white">
                              {row.documents.length}
                            </span>
                          ) : null}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {canMarkPaid ? (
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
                      <td className="px-3 py-2.5">
                        {canMarkPaid ? (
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
                      <td className="px-3 py-2.5 text-right">
                        <RowActionsMenu
                          canEdit={canEditFinanceExpenseKind(
                            row.kind,
                            canManageRestrictedKinds,
                          )}
                          canEditAmount
                          canExtend={!bulkBusy}
                          canDelete={!bulkBusy}
                          canStop
                          onEdit={() => void openExpenseDrawer(row)}
                          onEditAmount={() => openEditAmount(row)}
                          onExtend={() => void runExtendSeries(row)}
                          onDelete={() => void runDeleteRow(row)}
                          onStop={() => {
                            setStopGroupId(row.groupId);
                            setStopFromDate(row.due_date);
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <td
                    colSpan={6}
                    className="bg-slate-50 px-3 py-3 text-sm font-semibold uppercase tracking-wide text-slate-600"
                  >
                    Total
                  </td>
                  <td className="bg-slate-50 px-3 py-3 whitespace-nowrap text-right font-bold tabular-nums text-slate-900">
                    {formatFinanceExpenseAmount(tableTotals.amountNis, 'ILS')}
                  </td>
                  <td className="bg-slate-50 px-3 py-3 whitespace-nowrap text-right font-semibold tabular-nums text-slate-500">
                    {formatFinanceExpenseAmount(tableTotals.vatNis, 'ILS')}
                  </td>
                  <td className="bg-slate-50 px-3 py-3 whitespace-nowrap text-right font-bold tabular-nums text-emerald-600">
                    {formatFinanceExpenseAmount(tableTotals.totalNis, 'ILS')}
                  </td>
                  <td colSpan={4} className="bg-slate-50 px-3 py-3" />
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      <AddExpenseDrawer
        open={Boolean(drawerEditRow)}
        editRow={drawerEditRow}
        canManageRestrictedKinds={canManageRestrictedKinds}
        onClose={() => setDrawerEditRow(null)}
        onSaved={() => {
          setDrawerEditRow(null);
          void load();
        }}
      />
      <ExpenseDocumentsDrawer
        open={Boolean(docsRow)}
        row={docsRow}
        onClose={() => setDocsRow(null)}
        onChanged={() => void load()}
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

      {editRow ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Edit payment amount</h3>
            <p className="mt-1 text-sm text-slate-500">
              {editRow.vendor_label || 'Payment'} · {formatDate(editRow.due_date)}
              {editRow.isProjected ? ' · updates the whole series amount' : ''}
            </p>
            <FinanceOutlinedField label="Amount" className="mt-4">
              <input
                className={FINANCE_OUTLINED_CONTROL}
                inputMode="decimal"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                autoFocus
              />
            </FinanceOutlinedField>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm rounded-full"
                disabled={savingEdit}
                onClick={() => setEditRow(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm rounded-full"
                disabled={savingEdit}
                onClick={() => void saveEdit()}
              >
                {savingEdit ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {stopGroupId ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Stop future payments</h3>
            <p className="mt-1 text-sm text-slate-500">
              Removes payments on or after this date for the series, and stops further projections.
            </p>
            <FinanceOutlinedField label="From date" className="mt-4">
              <input
                type="date"
                className={FINANCE_OUTLINED_CONTROL}
                value={stopFromDate}
                onChange={(e) => setStopFromDate(e.target.value)}
              />
            </FinanceOutlinedField>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm rounded-full"
                disabled={stopping}
                onClick={() => setStopGroupId(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-error btn-sm rounded-full text-white"
                disabled={stopping}
                onClick={() => void confirmStop()}
              >
                {stopping ? 'Stopping…' : 'Stop from date'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
};

export default FuturePaymentsPage;
