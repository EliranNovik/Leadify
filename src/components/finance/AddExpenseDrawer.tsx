import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  CheckIcon,
  ChevronDownIcon,
  DocumentPlusIcon,
  FolderOpenIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { supabase } from '../../lib/supabase';
import ExpenseSplitTargetPicker from '../client-tabs/ExpenseSplitTargetPicker';
import SavedDocumentPickerModal from './SavedDocumentPickerModal';
import {
  createLeadExpenseType,
  fetchLeadExpenseContacts,
  fetchLeadExpenseTypes,
  insertSplitLeadExpenses,
  splitExpenseAmountEvenly,
  type LeadExpenseContactOption,
  type LeadExpensePaidBy,
  type LeadExpenseTypeRow,
  type SplitLeadExpenseTarget,
} from '../../lib/leadExpenses';
import FirmQuickSetupDrawer, { type FirmQuickSetupTarget } from './FirmQuickSetupDrawer';
import FinanceOutlinedField, {
  FINANCE_OUTLINED_CONTROL,
  FINANCE_OUTLINED_SELECT,
  FINANCE_OUTLINED_TEXTAREA,
} from './FinanceOutlinedField';
import {
  EXPENSE_TYPE_CODE_MARKETING,
  expenseTypeIdByCode,
  expenseTypeLabelByCode,
  fetchActiveExpenseTypes,
  type ExpenseTypeRow,
} from '../../lib/expenseTypes';
import {
  EXPENSE_MONTH_OPTIONS,
  buildExpenseYearOptions,
} from '../admin/expenseManagerShared';
import { createExternalFirm, firmIsExactMatch, firmMatchesSearch } from '../../lib/externalFirms';
import { FIRM_MANAGEMENT_DEFAULT_CURRENCY } from '../../lib/firmManagementCosts';
import {
  buildFinanceExpenseRecurrenceDates,
  shiftFinanceExpenseDueDate,
  createLeadFinanceExpense,
  createLoanFinanceExpense,
  createMarketingFinanceExpense,
  createOfficeFinanceExpense,
  createOtherFirmFinanceExpense,
  createPaidByOfficeFinanceExpense,
  createPartnerDrawFinanceExpense,
  createRentFinanceExpense,
  createRentOffice,
  createSubcontractorFinanceExpense,
  ensureFinanceExpenseRegistry,
  fetchActiveLoans,
  fetchFinanceExpenseEditDetails,
  financeExpenseVatAmount,
  financeExpenseKindSupportsPaid,
  financeExpenseKindSupportsWeeklyRecurrence,
  normalizeFinanceExpensePaymentMethod,
  FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL,
  FINANCE_EXPENSE_RECURRENCE_HORIZON,
  stampFinanceExpenseDueDates,
  stampFinanceExpenseRecurrence,
  retargetMarketingFinanceExpense,
  updateFinanceExpense,
  updateFinanceExpenseRecurrenceMeta,
  type LoanOption,
  canAddFinanceExpenseKind,
  canEditFinanceExpenseKind,
  FINANCE_EXPENSE_KIND_ICON,
  FINANCE_EXPENSE_KIND_LABEL,
  FINANCE_EXPENSE_PAYMENT_METHODS,
  FINANCE_EXPENSE_PAYMENT_METHOD_LABEL,
  type FinanceExpenseEntryRow,
  type FinanceExpenseKind,
  type FinanceExpensePaymentMethod,
  type FinanceExpenseRecurrenceFrequency,
  type FinanceExpenseRecurrenceMode,
  type CreateFinanceExpenseResult,
} from '../../lib/financeExpenseCreate';
import { fetchActiveStaffEmployees, type ActiveStaffEmployee } from '../../lib/employeeSalaries';
import type { LeadFeeIdentity } from '../../lib/leadSubcontractorFees';
import {
  FINANCE_EXPENSE_DOC_MAX_FILES,
  FINANCE_EXPENSE_DOCUMENT_TYPES,
  FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL,
  guessFinanceExpenseDocumentTypeFromFileName,
  uploadFinanceExpenseDocuments,
  validateFinanceExpenseDocumentFile,
  type FinanceExpenseDocumentType,
} from '../../lib/financeExpenseDocuments';

export type ExpenseDrawerLeadPick = {
  leadType: 'new' | 'legacy';
  newLeadId: string | null;
  legacyLeadId: number | null;
  leadNumber: string | null;
  clientName: string | null;
  currencyId: number | null;
};

type FirmOption = { id: string; name: string; legalName: string; profileImageUrl: string };

type MarketingExpenseSubtype = 'media' | 'management';

type ChannelOption = { id: string; label: string };

/**
 * A firm's logo, falling back to its initials — most firms have no image.
 *
 * The failure is tracked by URL rather than as a plain flag so that it clears by itself when the
 * component is handed a different firm, which is what happens in the single avatar beside the
 * chosen firm. A stored URL that no longer resolves then shows initials instead of a broken image.
 */
const FirmAvatar: React.FC<{ firm: FirmOption; className?: string }> = ({
  firm,
  className = 'h-9 w-9',
}) => {
  const [failedUrl, setFailedUrl] = useState('');
  const url = firm.profileImageUrl.trim();

  if (url && failedUrl !== url) {
    return (
      <img
        src={url}
        alt=""
        className={`${className} shrink-0 rounded-full border border-slate-200 bg-white object-cover`}
        onError={() => setFailedUrl(url)}
      />
    );
  }

  const initials =
    firm.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  return (
    <span
      className={`${className} flex shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600`}
    >
      {initials}
    </span>
  );
};
type CurrencyOption = { id: number; name: string; iso_code: string | null };
type SourceOption = { id: number; name: string };
type RentOfficeOption = { id: number; name: string };

const KINDS: FinanceExpenseKind[] = [
  'lead',
  'subcontractor',
  'other_firm',
  'office',
  'marketing',
  'rent',
  'partner_draws',
  'loan',
  'paid_by_office',
];
/** How the expense-type boxes are laid out. Must match the `grid-cols-2` on that grid, which Tailwind
 *  has to see written out, so the two cannot be derived from one another. */
const KIND_COLUMNS = 2;
const ISO_CURRENCIES = ['ILS', 'USD', 'EUR', 'GBP'];
const DOC_TYPES: FinanceExpenseDocumentType[] = FINANCE_EXPENSE_DOCUMENT_TYPES;

type PendingDoc = {
  localId: string;
  file: File;
  documentType: FinanceExpenseDocumentType;
};

function identityFromPick(lead: ExpenseDrawerLeadPick): LeadFeeIdentity {
  if (lead.leadType === 'legacy') {
    return {
      leadType: 'legacy',
      legacyLeadId: lead.legacyLeadId,
      leadNumber: lead.leadNumber,
    };
  }
  return {
    leadType: 'new',
    newLeadId: lead.newLeadId,
    leadNumber: lead.leadNumber,
  };
}

function currentMonthInput(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function localDateIso(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, '');
  const firstDot = cleaned.indexOf('.');
  let next =
    firstDot === -1
      ? cleaned
      : `${cleaned.slice(0, firstDot + 1)}${cleaned.slice(firstDot + 1).replace(/\./g, '')}`;
  if (next.includes('.')) {
    const [whole, frac = ''] = next.split('.');
    next = `${whole}.${frac.slice(0, 2)}`;
  }
  return next;
}

function currencySign(code: string | null | undefined): string {
  const c = (code || '').trim().toUpperCase();
  if (c === 'ILS' || c === 'NIS') return '₪';
  if (c === 'USD') return '$';
  if (c === 'EUR') return '€';
  if (c === 'GBP') return '£';
  if (c === 'CHF') return 'Fr';
  return '';
}

function currencyOptionLabel(code: string | null | undefined, name?: string | null): string {
  const text = (code || name || '').trim() || '—';
  const sign = currencySign(code || name);
  return sign ? `${sign} ${text}` : text;
}

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editRow?: FinanceExpenseEntryRow | null;
  canManageRestrictedKinds?: boolean;
};

const AddExpenseDrawer: React.FC<Props> = ({
  open,
  onClose,
  onSaved,
  editRow = null,
  canManageRestrictedKinds = false,
}) => {
  const [kind, setKind] = useState<FinanceExpenseKind>('lead');
  const [kindPickerOpen, setKindPickerOpen] = useState(true);
  const [leadEntryMode, setLeadEntryMode] = useState<'single' | 'split'>('single');
  const [splitTargets, setSplitTargets] = useState<SplitLeadExpenseTarget[]>([]);
  const [saving, setSaving] = useState(false);

  const [leadQuery, setLeadQuery] = useState('');
  const [leadResults, setLeadResults] = useState<ExpenseDrawerLeadPick[]>([]);
  const [leadSearching, setLeadSearching] = useState(false);
  const [selectedLead, setSelectedLead] = useState<ExpenseDrawerLeadPick | null>(null);

  const [contacts, setContacts] = useState<LeadExpenseContactOption[]>([]);
  const [contactId, setContactId] = useState('');
  /** Also the office categories: office expenses draw on the same list as the cash box's removals. */
  const [leadTypes, setLeadTypes] = useState<LeadExpenseTypeRow[]>([]);
  const [leadTypeId, setLeadTypeId] = useState('');
  const [paidBy, setPaidBy] = useState<LeadExpensePaidBy>('client');
  const [includeVat, setIncludeVat] = useState(true);

  const [firms, setFirms] = useState<FirmOption[]>([]);
  const [firmId, setFirmId] = useState('');
  const [firmSearch, setFirmSearch] = useState('');
  const [creatingFirm, setCreatingFirm] = useState(false);
  const [firmListOpen, setFirmListOpen] = useState(false);
  const [firmSetupTarget, setFirmSetupTarget] = useState<FirmQuickSetupTarget | null>(null);
  const firmBoxRef = useRef<HTMLDivElement>(null);
  const [firmTypes, setFirmTypes] = useState<ExpenseTypeRow[]>([]);
  const [firmTypeId, setFirmTypeId] = useState('');
  const [officeTypeId, setOfficeTypeId] = useState('');
  const [addingOfficeCategory, setAddingOfficeCategory] = useState(false);
  const [newOfficeCategoryLabel, setNewOfficeCategoryLabel] = useState('');
  const [creatingOfficeCategory, setCreatingOfficeCategory] = useState(false);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [sourceSearch, setSourceSearch] = useState('');
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [channelId, setChannelId] = useState('');
  const [marketingSubtype, setMarketingSubtype] = useState<MarketingExpenseSubtype>('media');
  const [rentOffices, setRentOffices] = useState<RentOfficeOption[]>([]);
  const [rentOfficeId, setRentOfficeId] = useState('');
  const [addingRentOffice, setAddingRentOffice] = useState(false);
  const [newRentOfficeName, setNewRentOfficeName] = useState('');
  const [creatingRentOffice, setCreatingRentOffice] = useState(false);
  const [employees, setEmployees] = useState<ActiveStaffEmployee[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [loans, setLoans] = useState<LoanOption[]>([]);
  const [loanId, setLoanId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [recurring, setRecurring] = useState(false);
  const [recurrenceFrequency, setRecurrenceFrequency] =
    useState<FinanceExpenseRecurrenceFrequency>('monthly');
  const [recurrenceMode, setRecurrenceMode] =
    useState<FinanceExpenseRecurrenceMode>('first_only');

  const [currencies, setCurrencies] = useState<CurrencyOption[]>([]);
  const [currencyId, setCurrencyId] = useState('');
  const [isoCurrency, setIsoCurrency] = useState(FIRM_MANAGEMENT_DEFAULT_CURRENCY);

  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(localDateIso);
  const [month, setMonth] = useState(currentMonthInput);
  const [notes, setNotes] = useState('');
  const [paid, setPaid] = useState(false);
  const [paidAt, setPaidAt] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<FinanceExpensePaymentMethod | ''>('');
  const [pendingDocs, setPendingDocs] = useState<PendingDoc[]>([]);
  const [uploadDocType, setUploadDocType] = useState<FinanceExpenseDocumentType>('receipt');
  const [savedPickerOpen, setSavedPickerOpen] = useState(false);
  const [editLoading, setEditLoading] = useState(false);

  const isLeadSplit = kind === 'lead' && leadEntryMode === 'split' && !editRow;
  const needsLead =
    (kind === 'lead' && !isLeadSplit) || kind === 'subcontractor' || kind === 'paid_by_office';
  const isMarketingMedia = kind === 'marketing' && marketingSubtype === 'media';
  const isMarketingManagement = kind === 'marketing' && marketingSubtype === 'management';
  const needsFirm =
    kind === 'subcontractor' ||
    kind === 'other_firm' ||
    kind === 'office' ||
    isMarketingManagement;
  const usesIsoCurrency =
    kind === 'other_firm' ||
    kind === 'office' ||
    kind === 'paid_by_office' ||
    isMarketingManagement;
  const usesNisOnly =
    isMarketingMedia || kind === 'rent' || kind === 'partner_draws' || kind === 'loan';
  const usesMonth =
    kind === 'other_firm' ||
    kind === 'marketing' ||
    kind === 'rent' ||
    kind === 'partner_draws' ||
    kind === 'loan';
  const supportsPaid = financeExpenseKindSupportsPaid(kind);
  /** Paid expenses hide due date and use the payment date instead. */
  const showDueDateField = !(supportsPaid && paid);
  const defaultPaymentDate = () =>
    (paidAt.trim() || (usesMonth ? `${month}-01` : expenseDate) || localDateIso()).slice(0, 10);

  useEffect(() => {
    if (!financeExpenseKindSupportsWeeklyRecurrence(kind) && recurrenceFrequency === 'weekly') {
      setRecurrenceFrequency('monthly');
    }
  }, [kind, recurrenceFrequency]);

  const marketingExpenseTypeId = useMemo(
    () => expenseTypeIdByCode(firmTypes, EXPENSE_TYPE_CODE_MARKETING),
    [firmTypes],
  );
  const marketingExpenseTypeLabel = useMemo(
    () => expenseTypeLabelByCode(firmTypes, EXPENSE_TYPE_CODE_MARKETING) || 'Marketing Expense',
    [firmTypes],
  );
  const visibleKinds = useMemo(
    () => KINDS.filter((k) => canAddFinanceExpenseKind(k, canManageRestrictedKinds)),
    [canManageRestrictedKinds],
  );

  const kindButtons = useRef<Array<HTMLButtonElement | null>>([]);

  /**
   * Arrow keys walk the expense-type boxes, since only the chosen one is a tab stop.
   *
   * Up and down move by a whole row rather than one box, which is what the two-column layout looks
   * like it should do. Neither direction wraps: landing back at the opposite corner reads as a
   * glitch when the boxes are laid out as a grid rather than a list.
   */
  const moveKindFocus = (event: React.KeyboardEvent, index: number) => {
    const step =
      event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowLeft'
          ? -1
          : event.key === 'ArrowDown'
            ? KIND_COLUMNS
            : event.key === 'ArrowUp'
              ? -KIND_COLUMNS
              : 0;
    const next = index + step;
    if (!step || next < 0 || next >= visibleKinds.length) return;
    event.preventDefault();
    setKind(visibleKinds[next]);
    kindButtons.current[next]?.focus();
  };

  const resetForm = useCallback(() => {
    setKind('lead');
    setKindPickerOpen(true);
    setLeadEntryMode('single');
    setSplitTargets([]);
    setLeadQuery('');
    setLeadResults([]);
    setSelectedLead(null);
    setContacts([]);
    setContactId('');
    setLeadTypeId('');
    setPaidBy('client');
    setIncludeVat(true);
    setFirmId('');
    setFirmSearch('');
    setFirmListOpen(false);
    setFirmSetupTarget(null);
    setFirmTypeId('');
    setOfficeTypeId('');
    setAddingOfficeCategory(false);
    setNewOfficeCategoryLabel('');
    setCreatingOfficeCategory(false);
    setSourceId('');
    setSourceSearch('');
    setChannelId('');
    setMarketingSubtype('media');
    setRentOfficeId('');
    setAddingRentOffice(false);
    setNewRentOfficeName('');
    setCreatingRentOffice(false);
    setEmployeeId('');
    setEmployeeSearch('');
    setLoanId('');
    setDueDate('');
    setRecurring(false);
    setRecurrenceFrequency('monthly');
    setRecurrenceMode('first_only');
    setCurrencyId('');
    setIsoCurrency(FIRM_MANAGEMENT_DEFAULT_CURRENCY);
    setAmount('');
    setExpenseDate(localDateIso());
    setMonth(currentMonthInput());
    setNotes('');
    setPaid(false);
    setPaidAt('');
    setPaymentMethod('');
    setPendingDocs([]);
    setUploadDocType('receipt');
    setSavedPickerOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!editRow) {
      resetForm();
      setEditLoading(false);
    }
  }, [open, editRow, resetForm]);

  useEffect(() => {
    if (!open || editRow) return;
    if (!canAddFinanceExpenseKind(kind, canManageRestrictedKinds)) {
      setKind('lead');
    }
    if (kind !== 'lead') {
      setLeadEntryMode('single');
      setSplitTargets([]);
    }
  }, [open, editRow, kind, canManageRestrictedKinds]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const [typeRes, firmTypeRes, currencyRes, firmRes, sourceRes, channelRes, rentRes, employeeRes] =
          await Promise.all([
          fetchLeadExpenseTypes(),
          fetchActiveExpenseTypes(),
          supabase.from('accounting_currencies').select('id, name, iso_code').order('name'),
          supabase.from('firms').select('id, name, legal_name, profile_image_url').order('name'),
          supabase.from('misc_leadsource').select('id, name').order('name'),
          supabase
            .from('channels')
            .select('id, label, is_active, sort_order')
            .eq('is_active', true)
            .order('sort_order', { ascending: true }),
          supabase
            .from('rent_offices')
            .select('id, name, is_active, sort_order')
            .eq('is_active', true)
            .order('sort_order', { ascending: true }),
          fetchActiveStaffEmployees(),
        ]);
        if (cancelled) return;
        setLeadTypes(typeRes);
        if (typeRes[0]?.id) setLeadTypeId((prev) => prev || typeRes[0].id);
        if (typeRes[0]?.id) setOfficeTypeId((prev) => prev || typeRes[0].id);
        setFirmTypes(firmTypeRes);
        if (firmTypeRes[0]?.id) setFirmTypeId((prev) => prev || firmTypeRes[0].id);
        const currRows = (currencyRes.data || []).map((r: any) => ({
          id: Number(r.id),
          name: String(r.name || ''),
          iso_code: r.iso_code != null ? String(r.iso_code) : null,
        }));
        setCurrencies(currRows);
        const ils = currRows.find((c) => (c.iso_code || c.name || '').toUpperCase().includes('ILS') || (c.name || '').toUpperCase().includes('NIS'));
        setCurrencyId((prev) => prev || String(ils?.id || currRows[0]?.id || ''));
        setFirms(
          (firmRes.data || []).map((f: any) => ({
            id: String(f.id),
            name: String(f.name || ''),
            legalName: String(f.legal_name || ''),
            profileImageUrl: String(f.profile_image_url || ''),
          })),
        );
        setSources(
          (sourceRes.data || []).map((s: any) => ({ id: Number(s.id), name: String(s.name || `#${s.id}`) })),
        );
        setChannels(
          (channelRes.data || []).map((c: any) => ({
            id: String(c.id),
            label: String(c.label || c.code || 'Channel'),
          })),
        );
        const rentRows = (rentRes.data || []).map((r: any) => ({
          id: Number(r.id),
          name: String(r.name || `Office #${r.id}`),
        }));
        setRentOffices(rentRows);
        if (rentRows[0]?.id) setRentOfficeId((prev) => prev || String(rentRows[0].id));
        setEmployees(employeeRes || []);
        // Asked for on its own: a database without the loans table yet should still open the
        // drawer for every other kind (sql/2026-10-30_expense_paid_flags_loans_and_paid_by_office.sql).
        try {
          const loanRows = await fetchActiveLoans();
          if (!cancelled) setLoans(loanRows);
        } catch (err) {
          console.warn('[AddExpenseDrawer] loans:', err);
        }
      } catch (err) {
        console.warn('[AddExpenseDrawer] lookups:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !editRow) return;
    let cancelled = false;
    setEditLoading(true);
    setPendingDocs([]);
    setSavedPickerOpen(false);
    setKind(editRow.kind);
    setKindPickerOpen(false);
    setSelectedLead(null);
    setLeadQuery('');
    setLeadResults([]);
    setFirmId('');
    setFirmSearch('');
    setFirmListOpen(false);
    setSourceId('');
    setSourceSearch('');
    setChannelId('');
    setMarketingSubtype(
      editRow.kind === 'marketing' && editRow.destination_table === 'firm_management_costs'
        ? 'management'
        : 'media',
    );
    setRentOfficeId('');
    setEmployeeId('');
    setEmployeeSearch('');
    setLoanId('');
    setDueDate('');
    setContactId('');
    setPaidBy('client');
    setIncludeVat(Boolean(editRow.include_vat));
    setPaid(false);
    setPaidAt('');
    setPaymentMethod('');
    setAmount(editRow.amount != null ? String(editRow.amount) : '');
    setNotes(editRow.notes || '');
    if (editRow.expense_date) {
      const iso = String(editRow.expense_date).slice(0, 10);
      setExpenseDate(iso);
      setMonth(iso.slice(0, 7));
    }
    void (async () => {
      try {
        const details = await fetchFinanceExpenseEditDetails(editRow);
        if (cancelled) return;
        setKind(editRow.kind);
        setAmount(details.amount != null ? String(details.amount) : '');
        setNotes(details.notes);
        if (details.expenseDate) setExpenseDate(details.expenseDate);
        if (details.month) setMonth(details.month);
        if (details.firmId) setFirmId(details.firmId);
        if (details.expenseTypeId) {
          if (editRow.kind === 'lead') setLeadTypeId(details.expenseTypeId);
          else if (editRow.kind === 'other_firm') setFirmTypeId(details.expenseTypeId);
          else if (
            editRow.kind === 'marketing' &&
            editRow.destination_table === 'firm_management_costs'
          ) {
            setFirmTypeId(details.expenseTypeId);
          } else if (editRow.kind === 'office') setOfficeTypeId(details.expenseTypeId);
        }
        setAddingOfficeCategory(false);
        setNewOfficeCategoryLabel('');
        setAddingRentOffice(false);
        setNewRentOfficeName('');
        if (details.currencyId) setCurrencyId(String(details.currencyId));
        if (details.currencyCode) setIsoCurrency(details.currencyCode);
        if (details.contactId != null) setContactId(String(details.contactId));
        setPaidBy(details.paidBy);
        setIncludeVat(details.includeVat);
        setPaid(details.paid);
        setPaidAt(details.paidAt || '');
        setPaymentMethod(details.paymentMethod || '');
        if (details.dueDate) setDueDate(details.dueDate);
        if (details.recurrenceFrequency) {
          setRecurring(true);
          setRecurrenceFrequency(
            financeExpenseKindSupportsWeeklyRecurrence(editRow.kind) ||
              details.recurrenceFrequency !== 'weekly'
              ? details.recurrenceFrequency
              : 'monthly',
          );
          setRecurrenceMode(details.recurrenceMode || 'first_only');
        } else {
          setRecurring(false);
          setRecurrenceFrequency('monthly');
          setRecurrenceMode('first_only');
        }
        if (details.leadSourceId) setSourceId(String(details.leadSourceId));
        if (details.channelId) {
          setChannelId(details.channelId);
          setMarketingSubtype('media');
        } else if (editRow.kind === 'marketing') {
          setMarketingSubtype('media');
        }
        if (details.rentOfficeId) setRentOfficeId(String(details.rentOfficeId));
        if (details.employeeId) setEmployeeId(String(details.employeeId));
        if (details.loanId) setLoanId(details.loanId);
        setDueDate(details.dueDate || '');
        if (details.leadType === 'legacy' && details.legacyLeadId != null) {
          setSelectedLead({
            leadType: 'legacy',
            newLeadId: null,
            legacyLeadId: details.legacyLeadId,
            leadNumber: details.leadNumber,
            clientName: details.clientName,
            currencyId: details.currencyId,
          });
        } else if (details.leadType === 'new' && details.newLeadId) {
          setSelectedLead({
            leadType: 'new',
            newLeadId: details.newLeadId,
            legacyLeadId: null,
            leadNumber: details.leadNumber,
            clientName: details.clientName,
            currencyId: details.currencyId,
          });
        }
      } catch (err) {
        console.warn('[AddExpenseDrawer] edit load:', err);
        toast.error('Could not load expense details');
      } finally {
        if (!cancelled) setEditLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, editRow]);

  useEffect(() => {
    if (!open || !selectedLead || kind !== 'lead') {
      if (!editRow) {
        setContacts([]);
        setContactId('');
      }
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchLeadExpenseContacts(identityFromPick(selectedLead));
        if (cancelled) return;
        setContacts(rows);
        setContactId((prev) => {
          if (prev && rows.some((c) => String(c.id) === prev)) return prev;
          const main = rows.find((c) => c.isMain) || rows[0];
          return main ? String(main.id) : '';
        });
      } catch {
        if (!cancelled && !editRow) {
          setContacts([]);
          setContactId('');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editRow, kind, open, selectedLead]);

  useEffect(() => {
    if (!open || selectedLead) return;
    const q = leadQuery.trim();
    if (q.length < 2) {
      setLeadResults([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void (async () => {
        setLeadSearching(true);
        try {
          const pattern = `%${q.replace(/[%_,]/g, '')}%`;
          const digitId = /^\d+$/.test(q) ? Number(q) : NaN;
          const [newRes, legacyByName, legacyById] = await Promise.all([
            supabase
              .from('leads')
              .select('id, name, lead_number, currency_id')
              .or(`lead_number.ilike.${pattern},name.ilike.${pattern}`)
              .limit(12),
            supabase.from('leads_lead').select('id, name, manual_id, currency_id').ilike('name', pattern).limit(12),
            Number.isFinite(digitId)
              ? supabase
                  .from('leads_lead')
                  .select('id, name, manual_id, currency_id')
                  .or(`id.eq.${digitId},manual_id.eq.${q}`)
                  .limit(8)
              : Promise.resolve({ data: [] as any[], error: null }),
          ]);
          if (cancelled) return;
          if (newRes.error) throw newRes.error;
          if (legacyByName.error) throw legacyByName.error;
          const picks: ExpenseDrawerLeadPick[] = [];
          const seenLegacy = new Set<number>();
          for (const row of newRes.data || []) {
            picks.push({
              leadType: 'new',
              newLeadId: String(row.id),
              legacyLeadId: null,
              leadNumber: row.lead_number != null ? String(row.lead_number) : null,
              clientName: row.name != null ? String(row.name).trim() || null : null,
              currencyId:
                row.currency_id != null && Number.isFinite(Number(row.currency_id))
                  ? Number(row.currency_id)
                  : null,
            });
          }
          for (const row of [...(legacyById.data || []), ...(legacyByName.data || [])]) {
            const id = Number(row.id);
            if (!Number.isFinite(id) || seenLegacy.has(id)) continue;
            seenLegacy.add(id);
            picks.push({
              leadType: 'legacy',
              newLeadId: null,
              legacyLeadId: id,
              leadNumber: row.manual_id != null ? String(row.manual_id) : String(id),
              clientName: row.name != null ? String(row.name).trim() || null : null,
              currencyId:
                row.currency_id != null && Number.isFinite(Number(row.currency_id))
                  ? Number(row.currency_id)
                  : null,
            });
          }
          setLeadResults(picks.slice(0, 20));
        } catch (err) {
          console.warn('[AddExpenseDrawer] lead search:', err);
          if (!cancelled) setLeadResults([]);
        } finally {
          if (!cancelled) setLeadSearching(false);
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [leadQuery, open, selectedLead]);

  const filteredFirms = useMemo(
    () => firms.filter((f) => firmMatchesSearch(f, firmSearch)).slice(0, 40),
    [firmSearch, firms],
  );

  /*
   * The typed-in name, offered as a new firm only when it is not one already. Every firm is checked
   * rather than the filtered list, so one hidden by the 40-row cap is still not duplicated. A firm
   * already filed in the other language counts as the same firm, which is the case that otherwise
   * leaves the list holding each firm twice, once per script.
   */
  const newFirmName = firmSearch.trim();
  const duplicateFirm =
    newFirmName.length >= 2 ? firms.find((f) => firmIsExactMatch(f, newFirmName)) || null : null;
  const canCreateFirm = newFirmName.length >= 2 && !duplicateFirm;

  const pickFirm = (firm: FirmOption) => {
    setFirmId(firm.id);
    setFirmSearch('');
    setFirmListOpen(false);
  };

  const handleCreateFirm = async () => {
    setCreatingFirm(true);
    try {
      const { firm, alreadyExisted } = await createExternalFirm(newFirmName);
      if (!alreadyExisted) {
        setFirms((prev) => [...prev, firm].sort((a, b) => a.name.localeCompare(b.name)));
      }
      // Clears the search and closes the list, so the picker shows the firm it just settled on.
      pickFirm(firm);
      toast.success(
        alreadyExisted ? `${firm.name} already exists — selected it` : `${firm.name} added`,
      );
      // Fresh firms open a left drawer so types / VAT / address can be filled without leaving the expense.
      if (!alreadyExisted) {
        setFirmSetupTarget({ id: firm.id, name: firm.name });
      }
    } catch (err: any) {
      console.error('[AddExpenseDrawer] create firm:', err);
      toast.error(err?.message || 'Could not add the firm');
    } finally {
      setCreatingFirm(false);
    }
  };

  const handleCreateOfficeCategory = async () => {
    const label = newOfficeCategoryLabel.trim();
    if (!label) {
      toast.error('Enter a category name');
      return;
    }
    setCreatingOfficeCategory(true);
    try {
      const created = await createLeadExpenseType({ label });
      setLeadTypes((prev) => {
        if (prev.some((t) => t.id === created.id)) {
          return prev
            .map((t) => (t.id === created.id ? created : t))
            .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
        }
        return [...prev, created].sort(
          (a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label),
        );
      });
      setOfficeTypeId(created.id);
      setLeadTypeId((prev) => prev || created.id);
      setAddingOfficeCategory(false);
      setNewOfficeCategoryLabel('');
      toast.success(`${created.label} added`);
    } catch (err: any) {
      console.error('[AddExpenseDrawer] create office category:', err);
      toast.error(err?.message || 'Could not add the category');
    } finally {
      setCreatingOfficeCategory(false);
    }
  };

  const handleCreateRentOffice = async () => {
    const name = newRentOfficeName.trim();
    if (!name) {
      toast.error('Enter an office name');
      return;
    }
    setCreatingRentOffice(true);
    try {
      const { office, alreadyExisted } = await createRentOffice({ name });
      setRentOffices((prev) => {
        if (prev.some((row) => row.id === office.id)) {
          return prev.map((row) => (row.id === office.id ? office : row));
        }
        return [...prev, office];
      });
      setRentOfficeId(String(office.id));
      setAddingRentOffice(false);
      setNewRentOfficeName('');
      toast.success(alreadyExisted ? `${office.name} already exists — selected it` : `${office.name} added`);
    } catch (err: any) {
      console.error('[AddExpenseDrawer] create rent office:', err);
      toast.error(err?.message || 'Could not add the office');
    } finally {
      setCreatingRentOffice(false);
    }
  };

  // Clicking away from the firm list closes it, which is what puts the chosen firm back on display.
  useEffect(() => {
    if (!firmListOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!firmBoxRef.current?.contains(e.target as Node)) setFirmListOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [firmListOpen]);

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    if (!q) return sources.slice(0, 40);
    return sources.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 40);
  }, [sourceSearch, sources]);

  const filteredEmployees = useMemo(() => {
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return employees.slice(0, 40);
    return employees.filter((e) => e.display_name.toLowerCase().includes(q)).slice(0, 40);
  }, [employeeSearch, employees]);

  const selectedFirm = firms.find((f) => f.id === firmId) || null;
  const selectedSource = sources.find((s) => String(s.id) === sourceId) || null;
  const selectedChannel = channels.find((c) => c.id === channelId) || null;
  const selectedRentOffice = rentOffices.find((o) => String(o.id) === rentOfficeId) || null;
  const selectedEmployee = employees.find((e) => String(e.id) === employeeId) || null;
  const selectedLoan = loans.find((l) => l.id === loanId) || null;
  const selectedCurrency = currencies.find((c) => String(c.id) === currencyId) || null;
  const splitAmounts = useMemo(
    () => splitExpenseAmountEvenly(Number(amount), splitTargets.length),
    [amount, splitTargets.length],
  );
  const splitCurrencyLabel = selectedCurrency?.iso_code || selectedCurrency?.name || '';
  const splitCurrentIdentity = selectedLead ? identityFromPick(selectedLead) : null;

  const addFiles = (fileList: FileList | File[], forcedType?: FinanceExpenseDocumentType) => {
    const incoming = Array.from(fileList);
    setPendingDocs((prev) => {
      const next = [...prev];
      for (const file of incoming) {
        if (next.length >= FINANCE_EXPENSE_DOC_MAX_FILES) {
          toast.error(`You can attach up to ${FINANCE_EXPENSE_DOC_MAX_FILES} files`);
          break;
        }
        const errMsg = validateFinanceExpenseDocumentFile(file);
        if (errMsg) {
          toast.error(errMsg);
          continue;
        }
        const isDup = next.some((d) => d.file.name === file.name && d.file.size === file.size);
        if (isDup) continue;
        next.push({
          localId: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          documentType: forcedType || uploadDocType || guessFinanceExpenseDocumentTypeFromFileName(file.name),
        });
      }
      return next;
    });
  };

  const close = () => {
    if (saving) return;
    setFirmSetupTarget(null);
    onClose();
  };

  const handleSave = async () => {
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum < 0) {
      toast.error('Enter a valid amount');
      return;
    }
    const rounded = Math.round(amountNum * 100) / 100;
    const recurrenceActive = recurring && !isLeadSplit;
    const paymentDate = defaultPaymentDate();
    const effectiveDue =
      supportsPaid && paid ? paymentDate : dueDate.trim().slice(0, 10);
    if (!(supportsPaid && paid) && !effectiveDue) {
      toast.error('Due date is required');
      return;
    }
    if (supportsPaid && paid && !normalizeFinanceExpensePaymentMethod(paymentMethod)) {
      toast.error('Choose a payment method');
      return;
    }
    const recurrenceDue = effectiveDue;
    const effectiveFrequency: FinanceExpenseRecurrenceFrequency =
      !financeExpenseKindSupportsWeeklyRecurrence(kind) && recurrenceFrequency === 'weekly'
        ? 'monthly'
        : recurrenceFrequency;

    setSaving(true);
    try {
      if (editRow) {
        if (!canEditFinanceExpenseKind(kind, canManageRestrictedKinds)) {
          throw new Error('You do not have permission to edit this expense');
        }
      } else if (!canAddFinanceExpenseKind(kind, canManageRestrictedKinds)) {
        throw new Error('You do not have permission to add this expense type');
      }
      if (recurrenceActive) {
        if (!recurrenceDue) throw new Error('Due date is required');
        if (
          !financeExpenseKindSupportsWeeklyRecurrence(kind) &&
          recurrenceFrequency === 'weekly'
        ) {
          throw new Error('Weekly recurrence is not available for this expense type');
        }
      }

      let entryId: number | null = editRow && editRow.id > 0 ? editRow.id : null;
      let createToast: string | null = null;

      const createOnce = async (
        saveExpenseDate: string,
        saveMonth: string,
        opts: { allowConfirmPrompt: boolean; occurrenceDueDate: string },
      ): Promise<CreateFinanceExpenseResult & { skipped?: boolean }> => {
        if (kind === 'lead') {
          if (!leadTypeId) throw new Error('Choose an expense type');
          if (!selectedLead) throw new Error('Choose a lead');
          const cid = Number(contactId);
          if (!Number.isFinite(cid)) throw new Error('Choose a related contact');
          const typeLabel = leadTypes.find((t) => t.id === leadTypeId)?.label || 'Expense';
          return createLeadFinanceExpense({
            identity: identityFromPick(selectedLead),
            expenseTypeId: leadTypeId,
            expenseTypeLabel: typeLabel,
            amount: rounded,
            currencyId: selectedCurrency?.id ?? selectedLead.currencyId,
            currencyCode: selectedCurrency?.iso_code || selectedCurrency?.name || null,
            expenseDate: saveExpenseDate,
            notes,
            includeVat,
            paidBy,
            contactId: cid,
            vendorLabel: selectedLead.clientName || selectedLead.leadNumber,
          });
        }
        if (kind === 'subcontractor') {
          if (!selectedLead) throw new Error('Choose a lead');
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!selectedCurrency) throw new Error('Choose a currency');
          return createSubcontractorFinanceExpense({
            identity: identityFromPick(selectedLead),
            firmId,
            firmName: selectedFirm.name,
            amount: rounded,
            currencyId: selectedCurrency.id,
            currencyCode: selectedCurrency.iso_code || selectedCurrency.name,
            notes,
            expenseDate: saveExpenseDate,
            includeVat,
            paid,
            paidAt: paid ? paymentDate || paidAt || saveExpenseDate : null,
            paymentMethod: paid ? paymentMethod || null : null,
          });
        }
        if (kind === 'other_firm') {
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!firmTypeId) throw new Error('Choose an expense type');
          const typeLabel = firmTypes.find((t) => t.id === firmTypeId)?.label || 'Firm cost';
          return createOtherFirmFinanceExpense({
            firmId,
            firmName: selectedFirm.name,
            billingMonth: saveMonth,
            amount: rounded,
            currencyCode: isoCurrency,
            expenseTypeId: firmTypeId,
            expenseTypeLabel: typeLabel,
            notes,
            includeVat,
          });
        }
        if (kind === 'office') {
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!officeTypeId) throw new Error('Choose an office expense type');
          const typeLabel = leadTypes.find((t) => t.id === officeTypeId)?.label || 'Office';
          return createOfficeFinanceExpense({
            firmId,
            firmName: selectedFirm.name,
            amount: rounded,
            currencyCode: isoCurrency,
            expenseTypeId: officeTypeId,
            expenseTypeLabel: typeLabel,
            description: notes,
            paid,
            paidAt: paid ? paymentDate || paidAt || saveExpenseDate : null,
            paymentMethod: paid ? paymentMethod || null : null,
            expenseDate: saveExpenseDate,
            includeVat,
          });
        }
        if (kind === 'rent') {
          if (!selectedRentOffice) throw new Error('Choose an office');
          let result = await createRentFinanceExpense({
            officeId: selectedRentOffice.id,
            officeName: selectedRentOffice.name,
            expenseMonth: saveMonth,
            amount: rounded,
            includeVat,
          });
          if (result.needsConfirm) {
            if (!opts.allowConfirmPrompt) return { ...result, skipped: true };
            const ok = window.confirm(
              `${selectedRentOffice.name} already has ₪${result.existingAmount?.toLocaleString()} rent for ${saveMonth}. Replace it with ₪${rounded.toLocaleString()}?`,
            );
            if (!ok) return { ...result, skipped: true };
            result = await createRentFinanceExpense({
              officeId: selectedRentOffice.id,
              officeName: selectedRentOffice.name,
              expenseMonth: saveMonth,
              amount: rounded,
              includeVat,
              confirmUpdate: true,
            });
          }
          return result;
        }
        if (kind === 'partner_draws') {
          if (!selectedEmployee) throw new Error('Choose an employee');
          let result = await createPartnerDrawFinanceExpense({
            employeeId: selectedEmployee.id,
            employeeName: selectedEmployee.display_name,
            expenseMonth: saveMonth,
            amount: rounded,
            includeVat,
          });
          if (result.needsConfirm) {
            if (!opts.allowConfirmPrompt) return { ...result, skipped: true };
            const ok = window.confirm(
              `${selectedEmployee.display_name} already has ₪${result.existingAmount?.toLocaleString()} for ${saveMonth}. Replace it with ₪${rounded.toLocaleString()}?`,
            );
            if (!ok) return { ...result, skipped: true };
            result = await createPartnerDrawFinanceExpense({
              employeeId: selectedEmployee.id,
              employeeName: selectedEmployee.display_name,
              expenseMonth: saveMonth,
              amount: rounded,
              includeVat,
              confirmUpdate: true,
            });
          }
          return result;
        }
        if (kind === 'loan') {
          if (!selectedLoan) throw new Error('Choose a loan');
          let result = await createLoanFinanceExpense({
            loanId: selectedLoan.id,
            lender: selectedLoan.lender,
            expenseMonth: saveMonth,
            amount: rounded,
            dueDate: opts.occurrenceDueDate || null,
            paid,
            paymentMethod: paid ? paymentMethod || null : null,
            notes,
            includeVat,
          });
          if (result.needsConfirm) {
            if (!opts.allowConfirmPrompt) return { ...result, skipped: true };
            const ok = window.confirm(
              `${selectedLoan.lender} already has ₪${result.existingAmount?.toLocaleString()} for ${saveMonth}. Replace it with ₪${rounded.toLocaleString()}?`,
            );
            if (!ok) return { ...result, skipped: true };
            result = await createLoanFinanceExpense({
              loanId: selectedLoan.id,
              lender: selectedLoan.lender,
              expenseMonth: saveMonth,
              amount: rounded,
              dueDate: opts.occurrenceDueDate || null,
              paid,
              paymentMethod: paid ? paymentMethod || null : null,
              notes,
              includeVat,
              confirmUpdate: true,
            });
          }
          return result;
        }
        if (kind === 'paid_by_office') {
          if (!selectedLead) throw new Error('Choose a lead');
          return createPaidByOfficeFinanceExpense({
            identity: identityFromPick(selectedLead),
            leadNumber: selectedLead.leadNumber,
            clientName: selectedLead.clientName,
            amount: rounded,
            currencyCode: isoCurrency,
            expenseDate: saveExpenseDate,
            description: notes,
            paid,
            paymentMethod: paid ? paymentMethod || null : null,
            includeVat,
          });
        }
        if (kind === 'marketing') {
          if (marketingSubtype === 'management') {
            if (!selectedFirm) throw new Error('Choose a firm');
            if (!marketingExpenseTypeId) throw new Error('Marketing expense type is not configured');
            return createOtherFirmFinanceExpense({
              firmId,
              firmName: selectedFirm.name,
              billingMonth: saveMonth,
              amount: rounded,
              currencyCode: isoCurrency,
              expenseTypeId: marketingExpenseTypeId,
              expenseTypeLabel: 'Management expense',
              notes,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || saveMonth : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
          }
          if (selectedChannel) {
            let result = await createMarketingFinanceExpense({
              channelId: selectedChannel.id,
              channelName: selectedChannel.label,
              expenseMonth: saveMonth,
              amount: rounded,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || saveMonth : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
            if (result.needsConfirm) {
              if (!opts.allowConfirmPrompt) return { ...result, skipped: true };
              const ok = window.confirm(
                `${selectedChannel.label} already has ₪${result.existingAmount?.toLocaleString()} for ${saveMonth}. Replace it with ₪${rounded.toLocaleString()}?`,
              );
              if (!ok) return { ...result, skipped: true };
              result = await createMarketingFinanceExpense({
                channelId: selectedChannel.id,
                channelName: selectedChannel.label,
                expenseMonth: saveMonth,
                amount: rounded,
                includeVat,
                paid,
                paidAt: paid ? paymentDate || paidAt || saveMonth : null,
                paymentMethod: paid ? paymentMethod || null : null,
                confirmUpdate: true,
              });
            }
            return result;
          }
          if (selectedSource) {
            let result = await createMarketingFinanceExpense({
              leadSourceId: selectedSource.id,
              leadSourceName: selectedSource.name,
              expenseMonth: saveMonth,
              amount: rounded,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || saveMonth : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
            if (result.needsConfirm) {
              if (!opts.allowConfirmPrompt) return { ...result, skipped: true };
              const ok = window.confirm(
                `This source already has ₪${result.existingAmount?.toLocaleString()} for ${saveMonth}. Replace it with ₪${rounded.toLocaleString()}?`,
              );
              if (!ok) return { ...result, skipped: true };
              result = await createMarketingFinanceExpense({
                leadSourceId: selectedSource.id,
                leadSourceName: selectedSource.name,
                expenseMonth: saveMonth,
                amount: rounded,
                includeVat,
                paid,
                paidAt: paid ? paymentDate || paidAt || saveMonth : null,
                paymentMethod: paid ? paymentMethod || null : null,
                confirmUpdate: true,
              });
            }
            return result;
          }
          throw new Error('Choose a channel');
        }
        throw new Error('Choose an expense type');
      };

      if (isLeadSplit) {
        if (!leadTypeId) throw new Error('Choose an expense type');
        if (splitTargets.length < 2) throw new Error('Select at least two lead contacts');
        if (rounded <= 0) throw new Error('Enter a total amount greater than zero');
        await insertSplitLeadExpenses({
          targets: splitTargets,
          expenseTypeId: leadTypeId,
          totalAmount: rounded,
          currencyId: selectedCurrency?.id ?? null,
          expenseDate,
          notes,
          includeVat,
          paidBy,
          isReimbursable: false,
          isReimbursed: false,
        });
        toast.success(`Expense split across ${splitTargets.length} contacts`);
      } else if (editRow) {
        let editRowForRecurrence: FinanceExpenseEntryRow = editRow;
        if (kind === 'lead') {
          if (!leadTypeId) throw new Error('Choose an expense type');
          if (!selectedLead) throw new Error('Choose a lead');
          const cid = Number(contactId);
          if (!Number.isFinite(cid)) throw new Error('Choose a related contact');
          const typeLabel = leadTypes.find((t) => t.id === leadTypeId)?.label || 'Expense';
          await updateFinanceExpense({
            row: editRow,
            identity: identityFromPick(selectedLead),
            expenseTypeId: leadTypeId,
            expenseTypeLabel: typeLabel,
            amount: rounded,
            currencyId: selectedCurrency?.id ?? selectedLead.currencyId,
            currencyCode: selectedCurrency?.iso_code || selectedCurrency?.name || null,
            expenseDate,
            notes,
            includeVat,
            paidBy,
            contactId: cid,
            vendorLabel: selectedLead.clientName || selectedLead.leadNumber,
          });
        } else if (kind === 'subcontractor') {
          if (!selectedLead) throw new Error('Choose a lead');
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!selectedCurrency) throw new Error('Choose a currency');
          await updateFinanceExpense({
            row: editRow,
            identity: identityFromPick(selectedLead),
            firmId,
            firmName: selectedFirm.name,
            amount: rounded,
            currencyId: selectedCurrency.id,
            currencyCode: selectedCurrency.iso_code || selectedCurrency.name,
            notes,
            expenseDate,
            includeVat,
            paid,
            paidAt: paid ? paymentDate || paidAt || expenseDate : null,
            paymentMethod: paid ? paymentMethod || null : null,
          });
        } else if (kind === 'other_firm') {
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!firmTypeId) throw new Error('Choose an expense type');
          const typeLabel = firmTypes.find((t) => t.id === firmTypeId)?.label || 'Firm cost';
          await updateFinanceExpense({
            row: editRow,
            firmId,
            firmName: selectedFirm.name,
            month,
            amount: rounded,
            currencyCode: isoCurrency,
            expenseTypeId: firmTypeId,
            expenseTypeLabel: typeLabel,
            notes,
            includeVat,
          });
        } else if (kind === 'office') {
          if (!firmId || !selectedFirm) throw new Error('Choose a firm');
          if (!officeTypeId) throw new Error('Choose an office expense type');
          const typeLabel = leadTypes.find((t) => t.id === officeTypeId)?.label || 'Office';
          await updateFinanceExpense({
            row: editRow,
            firmId,
            firmName: selectedFirm.name,
            amount: rounded,
            currencyCode: isoCurrency,
            expenseTypeId: officeTypeId,
            expenseTypeLabel: typeLabel,
            notes,
            paid,
            paidAt: paid ? paymentDate || paidAt || expenseDate : null,
            paymentMethod: paid ? paymentMethod || null : null,
            expenseDate,
            includeVat,
          });
        } else if (kind === 'rent') {
          if (!selectedRentOffice) throw new Error('Choose an office');
          await updateFinanceExpense({
            row: editRow,
            amount: rounded,
            month,
            rentOfficeId: selectedRentOffice.id,
            rentOfficeName: selectedRentOffice.name,
            includeVat,
          });
        } else if (kind === 'partner_draws') {
          if (!selectedEmployee) throw new Error('Choose an employee');
          await updateFinanceExpense({
            row: editRow,
            amount: rounded,
            month,
            employeeId: selectedEmployee.id,
            employeeName: selectedEmployee.display_name,
            includeVat,
          });
        } else if (kind === 'loan') {
          if (!selectedLoan) throw new Error('Choose a loan');
          await updateFinanceExpense({
            row: editRow,
            amount: rounded,
            month,
            loanId: selectedLoan.id,
            lender: selectedLoan.lender,
            dueDate: effectiveDue || null,
            paid,
            paymentMethod: paid ? paymentMethod || null : null,
            notes,
            includeVat,
          });
        } else if (kind === 'paid_by_office') {
          if (!selectedLead) throw new Error('Choose a lead');
          await updateFinanceExpense({
            row: editRow,
            identity: identityFromPick(selectedLead),
            amount: rounded,
            currencyCode: isoCurrency,
            expenseDate,
            leadNumber: selectedLead.leadNumber,
            vendorLabel: selectedLead.clientName || selectedLead.leadNumber,
            notes,
            paid,
            paymentMethod: paid ? paymentMethod || null : null,
            includeVat,
          });
        } else if (kind === 'marketing') {
          const originalIsManagement =
            editRow.destination_table === 'firm_management_costs';
          const targetIsManagement = marketingSubtype === 'management';
          if (originalIsManagement !== targetIsManagement) {
            if (targetIsManagement) {
              if (!selectedFirm) throw new Error('Choose a firm');
              if (!marketingExpenseTypeId) {
                throw new Error('Marketing expense type is not configured');
              }
              const converted = await retargetMarketingFinanceExpense({
                row: editRow,
                target: 'management',
                amount: rounded,
                month,
                includeVat,
                notes,
                firmId,
                firmName: selectedFirm.name,
                expenseTypeId: marketingExpenseTypeId,
                expenseTypeLabel: 'Management expense',
                currencyCode: isoCurrency,
                paid,
                paidAt: paid ? paymentDate || paidAt || month : null,
                paymentMethod: paid ? paymentMethod || null : null,
              });
              editRowForRecurrence = {
                ...editRow,
                id: converted.entryId,
                kind: 'marketing',
                destination_table: converted.destinationTable,
                destination_id: converted.destinationId,
                expense_date: `${month}-01`,
                amount: rounded,
                firm_id: firmId || null,
                category_label: 'Management expense',
                vendor_label: selectedFirm.name,
              };
            } else if (selectedChannel) {
              const converted = await retargetMarketingFinanceExpense({
                row: editRow,
                target: 'media',
                amount: rounded,
                month,
                includeVat,
                channelId: selectedChannel.id,
                channelName: selectedChannel.label,
                paid,
                paidAt: paid ? paymentDate || paidAt || month : null,
                paymentMethod: paid ? paymentMethod || null : null,
              });
              editRowForRecurrence = {
                ...editRow,
                id: converted.entryId,
                kind: 'marketing',
                destination_table: converted.destinationTable,
                destination_id: converted.destinationId,
                expense_date: `${month}-01`,
                amount: rounded,
                firm_id: null,
                category_label: 'Media expense',
                vendor_label: selectedChannel.label,
              };
            } else if (selectedSource) {
              const converted = await retargetMarketingFinanceExpense({
                row: editRow,
                target: 'media',
                amount: rounded,
                month,
                includeVat,
                leadSourceId: selectedSource.id,
                leadSourceName: selectedSource.name,
                paid,
                paidAt: paid ? paymentDate || paidAt || month : null,
                paymentMethod: paid ? paymentMethod || null : null,
              });
              editRowForRecurrence = {
                ...editRow,
                id: converted.entryId,
                kind: 'marketing',
                destination_table: converted.destinationTable,
                destination_id: converted.destinationId,
                expense_date: `${month}-01`,
                amount: rounded,
                firm_id: null,
                category_label: 'Source media',
                vendor_label: selectedSource.name,
              };
            } else {
              throw new Error('Choose a channel');
            }
          } else if (targetIsManagement) {
            if (!selectedFirm) throw new Error('Choose a firm');
            if (!marketingExpenseTypeId) throw new Error('Marketing expense type is not configured');
            await updateFinanceExpense({
              row: editRow,
              firmId,
              firmName: selectedFirm.name,
              amount: rounded,
              currencyCode: isoCurrency,
              month,
              expenseTypeId: marketingExpenseTypeId,
              expenseTypeLabel: 'Management expense',
              notes,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || month : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
          } else if (selectedChannel) {
            await updateFinanceExpense({
              row: editRow,
              amount: rounded,
              month,
              channelId: selectedChannel.id,
              channelName: selectedChannel.label,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || month : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
          } else if (selectedSource) {
            await updateFinanceExpense({
              row: editRow,
              amount: rounded,
              month,
              leadSourceId: selectedSource.id,
              leadSourceName: selectedSource.name,
              includeVat,
              paid,
              paidAt: paid ? paymentDate || paidAt || month : null,
              paymentMethod: paid ? paymentMethod || null : null,
            });
          } else {
            throw new Error('Choose a channel');
          }
        } else {
          throw new Error('Choose an expense type');
        }
        await updateFinanceExpenseRecurrenceMeta({
          row: editRowForRecurrence,
          dueDate: effectiveDue,
          frequency: recurrenceActive ? effectiveFrequency : null,
          mode: recurrenceActive ? recurrenceMode : null,
        });
        toast.success('Expense updated');
      } else {
        const occurrenceDates = recurrenceActive
          ? buildFinanceExpenseRecurrenceDates({
              dueDate: recurrenceDue,
              frequency: effectiveFrequency,
              mode: recurrenceMode,
              kind,
            })
          : [usesMonth ? `${month}-01` : expenseDate || localDateIso()];
        const destinations: Array<{
          destinationId: string;
          dueDate: string;
          expenseDate: string;
        }> = [];
        let skipped = 0;
        const stampKind =
          kind === 'marketing' && marketingSubtype === 'management' ? 'other_firm' : kind;
        for (let i = 0; i < occurrenceDates.length; i += 1) {
          const occDate = occurrenceDates[i];
          const occMonth = occDate.slice(0, 7);
          const occDue = recurrenceActive
            ? shiftFinanceExpenseDueDate(recurrenceDue, i, effectiveFrequency)
            : recurrenceDue;
          const result = await createOnce(occDate, occMonth, {
            allowConfirmPrompt: occurrenceDates.length === 1,
            occurrenceDueDate: occDue,
          });
          if (result.skipped || (result.needsConfirm && !result.updated)) {
            skipped += 1;
            continue;
          }
          destinations.push({
            destinationId: result.destinationId,
            dueDate: occDue,
            expenseDate: occDate,
          });
          if (!entryId && result.entryId) entryId = result.entryId;
        }
        if (!destinations.length) {
          throw new Error(
            skipped
              ? 'Nothing was created — those periods already have expenses'
              : 'Failed to create expense',
          );
        }
        if (recurrenceActive) {
          await stampFinanceExpenseRecurrence({
            kind: stampKind,
            destinations,
            frequency: effectiveFrequency,
            mode: recurrenceMode,
          });
          createToast =
            destinations.length === 1
              ? 'Recurring expense added'
              : `Added ${destinations.length} recurring expenses${
                  skipped ? ` (${skipped} skipped)` : ''
                }`;
        } else {
          await stampFinanceExpenseDueDates({ kind: stampKind, destinations });
          createToast = 'Expense added';
        }
        if (createToast) toast.success(createToast);
      }

      if (pendingDocs.length && !isLeadSplit) {
        if ((!entryId || entryId <= 0) && editRow) {
          entryId = await ensureFinanceExpenseRegistry(editRow);
        }
        if (!entryId) {
          toast.error(
            'Expense saved, but documents could not be attached. Run the finance expense documents SQL.',
          );
        } else {
          const uploaded = await uploadFinanceExpenseDocuments(
            entryId,
            pendingDocs.map((d) => ({ file: d.file, documentType: d.documentType })),
          );
          if (uploaded && uploaded < pendingDocs.length) {
            toast.error('Expense saved; some files failed to upload');
          }
        }
      }
      onSaved();
      onClose();
    } catch (err: any) {
      console.error('[AddExpenseDrawer] save:', err);
      toast.error(err?.message || 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return ReactDOM.createPortal(
    <div className="fixed inset-0 z-[100]">
      <div className="absolute inset-0 bg-black/30" onClick={close} />
      <div className="absolute inset-y-0 right-0 flex max-w-full">
        <FirmQuickSetupDrawer
          open={Boolean(firmSetupTarget)}
          firm={firmSetupTarget}
          onClose={() => setFirmSetupTarget(null)}
          onSaved={(updated) => {
            setFirms((prev) =>
              prev
                .map((f) =>
                  f.id === updated.id
                    ? { ...f, name: updated.name, legalName: updated.legalName }
                    : f,
                )
                .sort((a, b) => a.name.localeCompare(b.name)),
            );
            if (firmId === updated.id) {
              setFirmId(updated.id);
            }
          }}
        />
        <div
          className={`flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl ${
            isLeadSplit ? 'max-w-xl' : 'max-w-md'
          }`}
        >
        <div className="flex items-start justify-between gap-3 px-6 py-5">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              {editRow ? 'Edit expense' : isLeadSplit ? 'Split expense' : 'New expense'}
            </h2>
            {editRow || isLeadSplit ? (
              <p className="mt-0.5 text-sm text-slate-500">
                {editRow
                  ? 'Update this expense in its finance table'
                  : 'Split one total across two or more lead contacts'}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-circle"
            onClick={close}
            disabled={saving}
            aria-label="Close"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="relative flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {editLoading ? (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70">
              <span className="loading loading-spinner loading-md text-blue-600" />
            </div>
          ) : null}
          <FinanceOutlinedField label="Expense type">
            {kindPickerOpen && !editRow ? (
              <div role="radiogroup" aria-label="Expense type" className="grid grid-cols-2 gap-2 pb-1 pt-0.5">
                {visibleKinds.map((k, index) => {
                  const Icon = FINANCE_EXPENSE_KIND_ICON[k];
                  const active = kind === k;
                  return (
                    <button
                      key={k}
                      ref={(el) => {
                        kindButtons.current[index] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      disabled={editLoading}
                      onClick={() => {
                        setKind(k);
                        setKindPickerOpen(false);
                        if (k === 'marketing') {
                          setMarketingSubtype('media');
                          setChannelId('');
                          setSourceId('');
                          setSourceSearch('');
                        }
                      }}
                      onKeyDown={(e) => moveKindFocus(e, index)}
                      className={`group relative flex items-center gap-2.5 rounded-xl border p-2.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                        active
                          ? 'border-blue-500 bg-blue-50/70 shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 hover:shadow-sm'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ${
                          active
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-500 group-hover:bg-slate-200'
                        }`}
                      >
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <span
                        className={`grow truncate text-sm ${
                          active ? 'font-semibold text-blue-900' : 'font-medium text-slate-700'
                        }`}
                      >
                        {FINANCE_EXPENSE_KIND_LABEL[k]}
                      </span>
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                        {active ? (
                          <CheckIcon className="h-4 w-4 text-blue-600" strokeWidth={3} />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2 px-1 py-1.5">
                {(() => {
                  const Icon = FINANCE_EXPENSE_KIND_ICON[kind];
                  return (
                    <>
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <span className="min-w-0 grow truncate text-sm font-semibold text-blue-900">
                        {FINANCE_EXPENSE_KIND_LABEL[kind]}
                      </span>
                      <CheckIcon className="h-4 w-4 shrink-0 text-blue-600" strokeWidth={3} />
                    </>
                  );
                })()}
                {!editRow ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs gap-0.5 text-slate-500"
                    onClick={() => setKindPickerOpen(true)}
                    disabled={saving || editLoading}
                  >
                    Other
                    <ChevronDownIcon className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            )}
          </FinanceOutlinedField>

          {kind === 'lead' && !editRow ? (
            <FinanceOutlinedField label="How to add">
              <div
                role="group"
                aria-label="Simple or split expense"
                className="inline-flex w-full rounded-full bg-slate-100/90 p-1"
              >
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setLeadEntryMode('single')}
                  className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                    leadEntryMode === 'single'
                      ? 'bg-white font-semibold text-slate-900 shadow-sm'
                      : 'font-medium text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Simple
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setLeadEntryMode('split')}
                  className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                    leadEntryMode === 'split'
                      ? 'bg-white font-semibold text-slate-900 shadow-sm'
                      : 'font-medium text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Split
                </button>
              </div>
            </FinanceOutlinedField>
          ) : null}

          {needsLead ? (
            <FinanceOutlinedField label="Lead" className="relative">
              {selectedLead ? (
                <div className="flex items-center gap-2 px-1 py-1.5">
                  <div className="min-w-0 grow">
                    <div className="font-semibold text-slate-900">
                      {selectedLead.leadNumber || '—'}
                      {selectedLead.clientName ? ` — ${selectedLead.clientName}` : ''}
                    </div>
                    <div className="text-xs text-slate-500">
                      {selectedLead.leadType === 'legacy' ? 'Legacy' : 'New'} lead
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setSelectedLead(null);
                      setLeadQuery('');
                    }}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <MagnifyingGlassIcon className="pointer-events-none absolute left-1 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      className={`${FINANCE_OUTLINED_CONTROL} pl-7`}
                      placeholder="Search lead number or name"
                      value={leadQuery}
                      onChange={(e) => setLeadQuery(e.target.value)}
                    />
                  </div>
                  {leadSearching ? (
                    <p className="mt-1 px-1 text-xs text-slate-500">Searching…</p>
                  ) : leadResults.length > 0 ? (
                    <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
                      {leadResults.map((pick) => (
                        <li key={`${pick.leadType}-${pick.newLeadId || pick.legacyLeadId}`}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                            onClick={() => {
                              setSelectedLead(pick);
                              setLeadQuery('');
                              setLeadResults([]);
                              if (pick.currencyId) setCurrencyId(String(pick.currencyId));
                            }}
                          >
                            <span className="font-semibold">{pick.leadNumber || '—'}</span>
                            {pick.clientName ? (
                              <span className="text-slate-600"> — {pick.clientName}</span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </FinanceOutlinedField>
          ) : null}

          {kind === 'lead' && (isLeadSplit || selectedLead) ? (
            <>
              <FinanceOutlinedField label="Category">
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={leadTypeId}
                  onChange={(e) => setLeadTypeId(e.target.value)}
                >
                  {leadTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </FinanceOutlinedField>
              {isLeadSplit ? (
                <div className="space-y-3">
                  <ExpenseSplitTargetPicker
                    key={
                      splitCurrentIdentity
                        ? `${splitCurrentIdentity.leadType}:${splitCurrentIdentity.newLeadId || splitCurrentIdentity.legacyLeadId || ''}`
                        : 'no-current-lead'
                    }
                    currentIdentity={splitCurrentIdentity}
                    currentLeadName={
                      selectedLead?.clientName || selectedLead?.leadNumber || undefined
                    }
                    disabled={saving}
                    onChange={setSplitTargets}
                  />
                  <div className="rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                    {splitTargets.length < 2 || splitAmounts.length === 0 || Number(amount) <= 0 ? (
                      <span>Select at least two contacts to preview the split.</span>
                    ) : (
                      <span>
                        The total will create {splitTargets.length} expense rows.{' '}
                        {Math.min(...splitAmounts) === Math.max(...splitAmounts)
                          ? `Each contact receives ${splitCurrencyLabel} ${splitAmounts[0].toFixed(2)}.`
                          : `Shares range from ${splitCurrencyLabel} ${Math.min(
                              ...splitAmounts,
                            ).toFixed(2)} to ${splitCurrencyLabel} ${Math.max(
                              ...splitAmounts,
                            ).toFixed(2)} so the total remains exact.`}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
              <FinanceOutlinedField label="Related contact">
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                >
                  <option value="">Select contact</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isMain ? ' (main)' : ''}
                    </option>
                  ))}
                </select>
              </FinanceOutlinedField>
              )}
              <FinanceOutlinedField label="Paid by">
                <div className="flex items-center justify-between gap-3 px-1 py-1.5">
                  <span className={`text-sm ${paidBy === 'client' ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>
                    Client
                  </span>
                  <input
                    type="checkbox"
                    className="toggle toggle-primary toggle-sm"
                    checked={paidBy === 'firm'}
                    onChange={(e) => setPaidBy(e.target.checked ? 'firm' : 'client')}
                    aria-label="Paid by office"
                  />
                  <span className={`text-sm ${paidBy === 'firm' ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>
                    Office
                  </span>
                </div>
              </FinanceOutlinedField>
            </>
          ) : null}

          {kind === 'marketing' ? (
            <FinanceOutlinedField label="Marketing type">
              <div
                role="group"
                aria-label="Media or management expense"
                className="inline-flex w-full rounded-full bg-slate-100/90 p-1"
              >
                <button
                  type="button"
                  disabled={saving || editLoading}
                  onClick={() => {
                    setMarketingSubtype('media');
                    setFirmId('');
                    setFirmSearch('');
                    setFirmListOpen(false);
                  }}
                  className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                    marketingSubtype === 'media'
                      ? 'bg-white font-semibold text-slate-900 shadow-sm'
                      : 'font-medium text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Media expense
                </button>
                <button
                  type="button"
                  disabled={saving || editLoading}
                  onClick={() => {
                    setMarketingSubtype('management');
                    setChannelId('');
                    setSourceId('');
                    setSourceSearch('');
                  }}
                  className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                    marketingSubtype === 'management'
                      ? 'bg-white font-semibold text-slate-900 shadow-sm'
                      : 'font-medium text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Management expense
                </button>
              </div>
            </FinanceOutlinedField>
          ) : null}

          {needsFirm ? (
            <FinanceOutlinedField label={kind === 'office' ? 'Firm / vendor' : 'Firm'}>
              {selectedFirm && !firmListOpen ? (
                <div className="flex items-center gap-2.5 px-1 py-1.5">
                  <FirmAvatar firm={selectedFirm} className="h-10 w-10" />
                  <div className="min-w-0 grow">
                    <div className="truncate font-semibold text-slate-900">{selectedFirm.name}</div>
                    {selectedFirm.legalName && selectedFirm.legalName !== selectedFirm.name ? (
                      <div className="truncate text-xs text-slate-500">{selectedFirm.legalName}</div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setFirmSearch('');
                      setFirmListOpen(true);
                    }}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <div ref={firmBoxRef} className="relative">
                  {/* z-10 clears the input: DaisyUI's `.input` is relatively positioned with an
                    opaque background and takes z-index 1 when focused, so it paints over anything
                    layered beneath it. */}
                <MagnifyingGlassIcon className="pointer-events-none absolute left-1 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    className={`${FINANCE_OUTLINED_CONTROL} pl-7`}
                    placeholder="Search"
                    value={firmSearch}
                    onChange={(e) => {
                      setFirmSearch(e.target.value);
                      setFirmListOpen(true);
                    }}
                    onFocus={() => setFirmListOpen(true)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setFirmListOpen(false);
                        return;
                      }
                      // Enter takes the top match, or adds the firm — never submits the expense.
                      if (e.key !== 'Enter' || !newFirmName) return;
                      e.preventDefault();
                      if (filteredFirms[0]) pickFirm(filteredFirms[0]);
                      else if (canCreateFirm && !creatingFirm) void handleCreateFirm();
                    }}
                  />
                  {firmListOpen ? (
                    <div className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                      <ul className="max-h-80 overflow-y-auto">
                        {filteredFirms.map((f) => (
                          <li key={f.id}>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
                              onClick={() => pickFirm(f)}
                            >
                              <FirmAvatar firm={f} />
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-slate-800">
                                  {f.name}
                                </span>
                                {/* Usually the other-language name, and often the reason this matched. */}
                                {f.legalName && f.legalName !== f.name ? (
                                  <span className="block truncate text-xs text-slate-500">
                                    {f.legalName}
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {/* Offered only for a name that is not already a firm, so this never duplicates. */}
                      {canCreateFirm ? (
                        <button
                          type="button"
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 ${
                            filteredFirms.length ? 'border-t border-slate-200' : ''
                          }`}
                          onClick={() => void handleCreateFirm()}
                          disabled={creatingFirm || saving}
                        >
                          {creatingFirm ? (
                            <span className="loading loading-spinner loading-xs" />
                          ) : (
                            <PlusIcon className="h-4 w-4 shrink-0 text-slate-500" />
                          )}
                          <span className="truncate">Add “{newFirmName}” as a new firm</span>
                        </button>
                      ) : duplicateFirm ? (
                        /* Says why there is nothing to add, which is otherwise invisible when the
                           firm is on file under its other-language name. */
                        <p
                          className={`px-3 py-2 text-sm text-slate-500 ${
                            filteredFirms.length ? 'border-t border-slate-200' : ''
                          }`}
                        >
                          Already on file as {duplicateFirm.name}
                        </p>
                      ) : filteredFirms.length === 0 ? (
                        <p className="px-3 py-2 text-sm text-slate-500">No firms match</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </FinanceOutlinedField>
          ) : null}

          {kind === 'other_firm' ? (
            <FinanceOutlinedField label="Category">
              <select
                className={FINANCE_OUTLINED_SELECT}
                value={firmTypeId}
                onChange={(e) => setFirmTypeId(e.target.value)}
              >
                {firmTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </FinanceOutlinedField>
          ) : null}

          {kind === 'office' ? (
            <>
              <FinanceOutlinedField label="Office category">
                {addingOfficeCategory ? (
                  <div className="space-y-2">
                    <input
                      className={FINANCE_OUTLINED_CONTROL}
                      placeholder="e.g. Cleaning services"
                      value={newOfficeCategoryLabel}
                      onChange={(e) => setNewOfficeCategoryLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setAddingOfficeCategory(false);
                          setNewOfficeCategoryLabel('');
                          return;
                        }
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (!creatingOfficeCategory) void handleCreateOfficeCategory();
                        }
                      }}
                      disabled={saving || editLoading || creatingOfficeCategory}
                      autoFocus
                    />
                    <div className="flex items-center gap-2 px-1">
                      <button
                        type="button"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#391BC8] px-4 text-sm font-semibold text-white transition hover:bg-[#2f16aa] disabled:opacity-50"
                        onClick={() => void handleCreateOfficeCategory()}
                        disabled={
                          saving ||
                          editLoading ||
                          creatingOfficeCategory ||
                          !newOfficeCategoryLabel.trim()
                        }
                      >
                        {creatingOfficeCategory ? (
                          <span className="loading loading-spinner loading-xs" />
                        ) : (
                          <PlusIcon className="h-4 w-4" />
                        )}
                        Save category
                      </button>
                      <button
                        type="button"
                        className="inline-flex h-9 items-center justify-center rounded-full px-3 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
                        onClick={() => {
                          setAddingOfficeCategory(false);
                          setNewOfficeCategoryLabel('');
                        }}
                        disabled={creatingOfficeCategory}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <select
                      className={FINANCE_OUTLINED_SELECT}
                      value={officeTypeId}
                      onChange={(e) => setOfficeTypeId(e.target.value)}
                      disabled={saving || editLoading}
                    >
                      {leadTypes.length === 0 ? (
                        <option value="">No categories yet</option>
                      ) : null}
                      {leadTypes.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-[#391BC8] transition hover:text-[#2f16aa]"
                      onClick={() => {
                        setAddingOfficeCategory(true);
                        setNewOfficeCategoryLabel('');
                      }}
                      disabled={saving || editLoading}
                    >
                      <PlusIcon className="h-4 w-4" />
                      Add office category
                    </button>
                  </div>
                )}
              </FinanceOutlinedField>
              <FinanceOutlinedField label="Paid">
                <div className="flex items-center justify-between gap-3 px-1 py-1.5">
                  <span className={`text-sm ${paid ? 'font-semibold text-emerald-700' : 'text-slate-400'}`}>
                    {paid ? 'Paid' : 'Unpaid'}
                  </span>
                  <input
                    type="checkbox"
                    className="toggle toggle-success toggle-md border-0 bg-slate-200 [--tglbg:theme(colors.slate.200)] checked:bg-emerald-500 checked:[--tglbg:theme(colors.emerald.500)]"
                    checked={paid}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setPaid(next);
                      if (next) {
                        const payDate = defaultPaymentDate();
                        if (!paidAt) setPaidAt(payDate);
                        setDueDate(payDate);
                      } else {
                        setPaymentMethod('');
                      }
                    }}
                    aria-label="Paid"
                  />
                </div>
              </FinanceOutlinedField>
              {paid ? (
                <>
                  <FinanceOutlinedField label="Paid date">
                    <input
                      type="date"
                      className={FINANCE_OUTLINED_CONTROL}
                      value={paidAt}
                      onChange={(e) => {
                        const next = e.target.value;
                        setPaidAt(next);
                        if (next) setDueDate(next);
                      }}
                    />
                  </FinanceOutlinedField>
                  <FinanceOutlinedField label="Paid by">
                    <select
                      className={FINANCE_OUTLINED_SELECT}
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod((e.target.value || '') as FinanceExpensePaymentMethod | '')
                      }
                    >
                      <option value="">Select payment method</option>
                      {FINANCE_EXPENSE_PAYMENT_METHODS.map((method) => (
                        <option key={method} value={method}>
                          {FINANCE_EXPENSE_PAYMENT_METHOD_LABEL[method]}
                        </option>
                      ))}
                    </select>
                  </FinanceOutlinedField>
                </>
              ) : null}
            </>
          ) : null}

          {isMarketingMedia ? (
            channelId || !sourceId ? (
              <FinanceOutlinedField label="Channel">
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={channelId}
                  onChange={(e) => {
                    setChannelId(e.target.value);
                    setSourceId('');
                    setSourceSearch('');
                  }}
                >
                  <option value="">Select channel</option>
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </FinanceOutlinedField>
            ) : (
              <FinanceOutlinedField label="Lead source">
                <div className="relative mb-1">
                  <MagnifyingGlassIcon className="pointer-events-none absolute left-1 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    className={`${FINANCE_OUTLINED_CONTROL} pl-7`}
                    placeholder="Search sources"
                    value={sourceSearch}
                    onChange={(e) => setSourceSearch(e.target.value)}
                  />
                </div>
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={sourceId}
                  onChange={(e) => setSourceId(e.target.value)}
                >
                  <option value="">Select source</option>
                  {filteredSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </FinanceOutlinedField>
            )
          ) : null}

          {kind === 'rent' ? (
            <FinanceOutlinedField label="Office">
              {addingRentOffice ? (
                <div className="space-y-2">
                  <input
                    className={FINANCE_OUTLINED_CONTROL}
                    placeholder="e.g. Ramat Gan Agent"
                    value={newRentOfficeName}
                    onChange={(e) => setNewRentOfficeName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setAddingRentOffice(false);
                        setNewRentOfficeName('');
                        return;
                      }
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (!creatingRentOffice) void handleCreateRentOffice();
                      }
                    }}
                    disabled={saving || editLoading || creatingRentOffice}
                    autoFocus
                  />
                  <div className="flex items-center gap-2 px-1">
                    <button
                      type="button"
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#391BC8] px-4 text-sm font-semibold text-white transition hover:bg-[#2f16aa] disabled:opacity-50"
                      onClick={() => void handleCreateRentOffice()}
                      disabled={
                        saving || editLoading || creatingRentOffice || !newRentOfficeName.trim()
                      }
                    >
                      {creatingRentOffice ? (
                        <span className="loading loading-spinner loading-xs" />
                      ) : (
                        <PlusIcon className="h-4 w-4" />
                      )}
                      Save office
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-9 items-center justify-center rounded-full px-3 text-sm font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
                      onClick={() => {
                        setAddingRentOffice(false);
                        setNewRentOfficeName('');
                      }}
                      disabled={creatingRentOffice}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <select
                    className={FINANCE_OUTLINED_SELECT}
                    value={rentOfficeId}
                    onChange={(e) => setRentOfficeId(e.target.value)}
                    disabled={saving || editLoading}
                  >
                    <option value="">Select office</option>
                    {rentOffices.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-[#391BC8] transition hover:text-[#2f16aa]"
                    onClick={() => {
                      setAddingRentOffice(true);
                      setNewRentOfficeName('');
                    }}
                    disabled={saving || editLoading}
                  >
                    <PlusIcon className="h-4 w-4" />
                    Add office location
                  </button>
                </div>
              )}
            </FinanceOutlinedField>
          ) : null}

          {kind === 'partner_draws' ? (
            <FinanceOutlinedField label="Employee">
              <div className="relative mb-1">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-1 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  className={`${FINANCE_OUTLINED_CONTROL} pl-7`}
                  placeholder="Search employees"
                  value={employeeSearch}
                  onChange={(e) => setEmployeeSearch(e.target.value)}
                />
              </div>
              <select
                className={FINANCE_OUTLINED_SELECT}
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">Select employee</option>
                {filteredEmployees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.display_name}
                  </option>
                ))}
              </select>
            </FinanceOutlinedField>
          ) : null}

          {kind === 'loan' ? (
            <>
              <FinanceOutlinedField label="Loan">
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={loanId}
                  onChange={(e) => setLoanId(e.target.value)}
                >
                  <option value="">Select loan</option>
                  {loans.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.lender}
                      {l.principalNis > 0 ? ` — ₪${l.principalNis.toLocaleString()}` : ''}
                    </option>
                  ))}
                </select>
                {loans.length === 0 ? (
                  <p className="mt-1 px-1 text-xs text-slate-500">
                    No loans on file yet. Add one under Admin → All Expenses → Loans.
                  </p>
                ) : null}
              </FinanceOutlinedField>
            </>
          ) : null}

          {supportsPaid && kind !== 'office' ? (
            <>
              <FinanceOutlinedField label="Paid">
                <div className="flex items-center justify-between gap-3 px-1 py-1.5">
                  <span className={`text-sm ${paid ? 'font-semibold text-emerald-700' : 'text-slate-400'}`}>
                    {paid ? 'Paid' : 'Unpaid'}
                  </span>
                  <input
                    type="checkbox"
                    className="toggle toggle-success toggle-md border-0 bg-slate-200 [--tglbg:theme(colors.slate.200)] checked:bg-emerald-500 checked:[--tglbg:theme(colors.emerald.500)]"
                    checked={paid}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setPaid(next);
                      if (next) {
                        const payDate = defaultPaymentDate();
                        if (!paidAt) setPaidAt(payDate);
                        setDueDate(payDate);
                      } else {
                        setPaymentMethod('');
                      }
                    }}
                    aria-label="Paid"
                  />
                </div>
              </FinanceOutlinedField>
              {paid ? (
                <>
                  {kind === 'paid_by_office' ? null : (
                    <FinanceOutlinedField label="Paid date">
                      <input
                        type="date"
                        className={FINANCE_OUTLINED_CONTROL}
                        value={paidAt}
                        onChange={(e) => {
                          const next = e.target.value;
                          setPaidAt(next);
                          if (next) setDueDate(next);
                        }}
                      />
                    </FinanceOutlinedField>
                  )}
                  <FinanceOutlinedField label="Paid by">
                    <select
                      className={FINANCE_OUTLINED_SELECT}
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod((e.target.value || '') as FinanceExpensePaymentMethod | '')
                      }
                    >
                      <option value="">Select payment method</option>
                      {FINANCE_EXPENSE_PAYMENT_METHODS.map((method) => (
                        <option key={method} value={method}>
                          {FINANCE_EXPENSE_PAYMENT_METHOD_LABEL[method]}
                        </option>
                      ))}
                    </select>
                  </FinanceOutlinedField>
                </>
              ) : null}
            </>
          ) : null}

          {showDueDateField ? (
            <FinanceOutlinedField label="Due date">
              <input
                type="date"
                className={FINANCE_OUTLINED_CONTROL}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                disabled={saving || editLoading}
                required
              />
              {!dueDate.trim() ? (
                <p className="mt-1 px-1 text-xs text-rose-600">Required to save this expense</p>
              ) : null}
            </FinanceOutlinedField>
          ) : null}

          <div className="flex items-start gap-2">
            <FinanceOutlinedField label={isLeadSplit ? 'Total amount' : 'Amount'} className="min-w-0 flex-1">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className={FINANCE_OUTLINED_CONTROL}
                value={amount}
                placeholder="0.00"
                onKeyDown={(e) => {
                  if (['e', 'E', '+', '-', ' '].includes(e.key)) e.preventDefault();
                }}
                onChange={(e) => setAmount(sanitizeAmountInput(e.target.value))}
              />
            </FinanceOutlinedField>
            <FinanceOutlinedField label="Currency" className="w-40 shrink-0">
              {usesNisOnly ? (
                <select className={FINANCE_OUTLINED_SELECT} value="ILS" disabled>
                  <option value="ILS">{currencyOptionLabel('ILS')}</option>
                </select>
              ) : usesIsoCurrency ? (
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={isoCurrency}
                  onChange={(e) => setIsoCurrency(e.target.value)}
                >
                  {ISO_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {currencyOptionLabel(c)}
                    </option>
                  ))}
                </select>
              ) : (
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={currencyId}
                  onChange={(e) => setCurrencyId(e.target.value)}
                >
                  {currencies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {currencyOptionLabel(c.iso_code, c.name)}
                    </option>
                  ))}
                </select>
              )}
            </FinanceOutlinedField>
          </div>

          <FinanceOutlinedField label="VAT">
            <div
              role="group"
              aria-label="VAT"
              className="inline-flex w-full rounded-full bg-slate-100/90 p-1"
            >
              <button
                type="button"
                disabled={saving || editLoading}
                onClick={() => setIncludeVat(false)}
                className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                  !includeVat
                    ? 'bg-white font-semibold text-slate-900 shadow-sm'
                    : 'font-medium text-slate-500 hover:text-slate-700'
                }`}
              >
                Without VAT
              </button>
              <button
                type="button"
                disabled={saving || editLoading}
                onClick={() => setIncludeVat(true)}
                className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                  includeVat
                    ? 'bg-white font-semibold text-slate-900 shadow-sm'
                    : 'font-medium text-slate-500 hover:text-slate-700'
                }`}
              >
                With VAT
              </button>
            </div>
            {includeVat && Number(amount) > 0
              ? (() => {
                  const entered = Number(amount) || 0;
                  const vatInAmount = financeExpenseVatAmount({
                    amount: entered,
                    include_vat: true,
                    expense_date: usesMonth ? `${month}-01` : expenseDate,
                  });
                  const net = Math.round((entered - vatInAmount) * 100) / 100;
                  const fmt = (n: number) =>
                    n.toLocaleString(undefined, {
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 2,
                    });
                  return (
                    <p className="mt-1.5 px-1 text-xs text-slate-500">
                      VAT in amount <span className="font-semibold text-slate-700">{fmt(vatInAmount)}</span>
                      {' · '}net <span className="font-semibold text-slate-700">{fmt(net)}</span>
                    </p>
                  );
                })()
              : null}
          </FinanceOutlinedField>

          {!isLeadSplit ? (
            <>
              <FinanceOutlinedField label="Recurring">
                <div className="flex items-center justify-between gap-3 px-1 py-1.5">
                  <span
                    className={`text-sm ${recurring ? 'font-semibold text-slate-800' : 'text-slate-400'}`}
                  >
                    {recurring ? 'Recurring' : 'One-time'}
                  </span>
                  <input
                    type="checkbox"
                    className="toggle toggle-primary toggle-md"
                    checked={recurring}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRecurring(next);
                      if (next && !dueDate && showDueDateField) {
                        setDueDate(usesMonth ? `${month}-01` : expenseDate || localDateIso());
                      }
                    }}
                    disabled={saving || editLoading}
                    aria-label="Recurring expense"
                  />
                </div>
              </FinanceOutlinedField>
              {recurring ? (
                <>
                  <FinanceOutlinedField label="Frequency">
                    <div
                      role="group"
                      aria-label="Frequency"
                      className="inline-flex w-full rounded-full bg-slate-100/90 p-1"
                    >
                      {(
                        [
                          ...(financeExpenseKindSupportsWeeklyRecurrence(kind)
                            ? (['weekly'] as const)
                            : []),
                          'monthly',
                          'yearly',
                        ] as FinanceExpenseRecurrenceFrequency[]
                      ).map((freq) => (
                        <button
                          key={freq}
                          type="button"
                          disabled={saving || editLoading}
                          onClick={() => setRecurrenceFrequency(freq)}
                          className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                            recurrenceFrequency === freq
                              ? 'bg-white font-semibold text-slate-900 shadow-sm'
                              : 'font-medium text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          {FINANCE_EXPENSE_RECURRENCE_FREQUENCY_LABEL[freq]}
                        </button>
                      ))}
                    </div>
                    {!financeExpenseKindSupportsWeeklyRecurrence(kind) ? (
                      <p className="mt-1.5 px-1 text-xs text-slate-500">
                        Weekly is not available for month-based expense types.
                      </p>
                    ) : null}
                  </FinanceOutlinedField>
                  {!editRow ? (
                    <FinanceOutlinedField label="Save as">
                      <div
                        role="group"
                        aria-label="Save as"
                        className="inline-flex w-full flex-col gap-1 rounded-2xl bg-slate-100/90 p-1 sm:flex-row"
                      >
                        <button
                          type="button"
                          disabled={saving || editLoading}
                          onClick={() => setRecurrenceMode('first_only')}
                          className={`flex-1 rounded-xl px-3 py-2 text-sm transition ${
                            recurrenceMode === 'first_only'
                              ? 'bg-white font-semibold text-slate-900 shadow-sm'
                              : 'font-medium text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          This expense only
                        </button>
                        <button
                          type="button"
                          disabled={saving || editLoading}
                          onClick={() => setRecurrenceMode('generate_future')}
                          className={`flex-1 rounded-xl px-3 py-2 text-sm transition ${
                            recurrenceMode === 'generate_future'
                              ? 'bg-white font-semibold text-slate-900 shadow-sm'
                              : 'font-medium text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          This + future
                        </button>
                      </div>
                      {recurrenceMode === 'generate_future' ? (
                        <p className="mt-1.5 px-1 text-xs text-slate-500">
                          Creates{' '}
                          {FINANCE_EXPENSE_RECURRENCE_HORIZON[
                            !financeExpenseKindSupportsWeeklyRecurrence(kind) &&
                            recurrenceFrequency === 'weekly'
                              ? 'monthly'
                              : recurrenceFrequency
                          ]}{' '}
                          occurrences from the due date
                          {!financeExpenseKindSupportsWeeklyRecurrence(kind)
                            ? ' (one per month; existing months are skipped)'
                            : ''}
                          .
                        </p>
                      ) : (
                        <p className="mt-1.5 px-1 text-xs text-slate-500">
                          Saves the first occurrence and remembers the schedule.
                        </p>
                      )}
                    </FinanceOutlinedField>
                  ) : (
                    <p className="px-1 text-xs text-slate-500">
                      Editing updates this occurrence only. Future rows are not regenerated.
                    </p>
                  )}
                </>
              ) : null}
            </>
          ) : null}

          {usesMonth ? (
            <FinanceOutlinedField label="Month">
              <div className="grid grid-cols-2 gap-2">
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={month.slice(5, 7) || String(new Date().getMonth() + 1).padStart(2, '0')}
                  onChange={(e) => {
                    const y = month.slice(0, 4) || String(new Date().getFullYear());
                    setMonth(`${y}-${e.target.value}`);
                  }}
                  aria-label="Month"
                >
                  {EXPENSE_MONTH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <select
                  className={FINANCE_OUTLINED_SELECT}
                  value={month.slice(0, 4) || String(new Date().getFullYear())}
                  onChange={(e) => {
                    const m = month.slice(5, 7) || String(new Date().getMonth() + 1).padStart(2, '0');
                    setMonth(`${e.target.value}-${m}`);
                  }}
                  aria-label="Year"
                >
                  {buildExpenseYearOptions(new Date().getFullYear()).map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </FinanceOutlinedField>
          ) : (
            <FinanceOutlinedField label="Date">
              <input
                type="date"
                className={FINANCE_OUTLINED_CONTROL}
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
              />
            </FinanceOutlinedField>
          )}

          {isLeadSplit ? (
            <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
              Add invoices or receipts on each expense after the split.
            </p>
          ) : (
          <FinanceOutlinedField label="Invoices & receipts">
            <div className="mb-2">
              <p className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Document type
              </p>
              <select
                className={FINANCE_OUTLINED_SELECT}
                value={uploadDocType}
                disabled={saving}
                onChange={(e) => setUploadDocType(e.target.value as FinanceExpenseDocumentType)}
              >
                {DOC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </div>
            <label
              className="mb-1 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:border-blue-400 hover:bg-blue-50/40"
              onDragOver={(e) => {
                e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files, uploadDocType);
              }}
            >
              <DocumentPlusIcon className="h-8 w-8 text-slate-400" />
              <span className="text-sm font-medium text-slate-700">Drop PDF or image files here</span>
              <span className="text-xs text-slate-500">or click to browse · up to {FINANCE_EXPENSE_DOC_MAX_FILES} files</span>
              <input
                type="file"
                className="hidden"
                multiple
                accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx"
                onChange={(e) => {
                  if (e.target.files?.length) addFiles(e.target.files, uploadDocType);
                  e.target.value = '';
                }}
              />
            </label>
            {/* Outside the drop zone, which is a label and would open the file dialog instead.
                Most invoices are already in the office: scanned into a case or sitting in Smart
                Scan's history, so they should not have to be found on a disk and uploaded twice. */}
            <button
              type="button"
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/50 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={saving || pendingDocs.length >= FINANCE_EXPENSE_DOC_MAX_FILES}
              onClick={() => setSavedPickerOpen(true)}
            >
              <FolderOpenIcon className="h-5 w-5 text-slate-500" />
              Choose from case documents or Smart Scan
            </button>
            {pendingDocs.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {pendingDocs.map((doc) => (
                  <li
                    key={doc.localId}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">{doc.file.name}</p>
                      <p className="text-xs text-slate-500">{Math.round(doc.file.size / 1024)} KB</p>
                    </div>
                    <select
                      className="select select-bordered select-xs min-w-[9.5rem] max-w-[11rem]"
                      value={doc.documentType}
                      onChange={(e) => {
                        const nextType = e.target.value as FinanceExpenseDocumentType;
                        setPendingDocs((prev) =>
                          prev.map((d) => (d.localId === doc.localId ? { ...d, documentType: nextType } : d)),
                        );
                      }}
                    >
                      {DOC_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {FINANCE_EXPENSE_DOCUMENT_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-circle"
                      aria-label="Remove file"
                      onClick={() => setPendingDocs((prev) => prev.filter((d) => d.localId !== doc.localId))}
                    >
                      <XMarkIcon className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </FinanceOutlinedField>
          )}

          <FinanceOutlinedField label="Notes">
            <textarea
              className={FINANCE_OUTLINED_TEXTAREA}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </FinanceOutlinedField>
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4">
          <button
            type="button"
            className="rounded-full px-4 py-2.5 text-sm font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
            onClick={close}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary h-11 min-h-11 rounded-full px-6"
            onClick={() => void handleSave()}
            disabled={
              saving ||
              editLoading ||
              (showDueDateField && !dueDate.trim()) ||
              (supportsPaid && paid && !paymentMethod)
            }
            title={
              showDueDateField && !dueDate.trim()
                ? 'Due date is required'
                : supportsPaid && paid && !paymentMethod
                  ? 'Choose a payment method'
                  : undefined
            }
          >
            {saving ? (
              <span className="loading loading-spinner loading-sm" />
            ) : editRow ? (
              'Save changes'
            ) : isLeadSplit ? (
              'Split expense'
            ) : (
              'Save expense'
            )}
          </button>
        </div>

        <SavedDocumentPickerModal
          open={savedPickerOpen}
          onClose={() => setSavedPickerOpen(false)}
          leadNumber={selectedLead?.leadNumber || editRow?.lead_number || null}
          roomLeft={Math.max(0, FINANCE_EXPENSE_DOC_MAX_FILES - pendingDocs.length)}
          onAttach={(files) => addFiles(files, uploadDocType)}
        />
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default AddExpenseDrawer;
