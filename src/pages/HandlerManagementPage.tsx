import React, { useEffect, useMemo, useState, useRef } from 'react';
import { usePersistedState } from '../hooks/usePersistedState';
import { supabase } from '../lib/supabase';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { UserGroupIcon, DocumentTextIcon, CurrencyDollarIcon, BriefcaseIcon, XMarkIcon, ArrowPathIcon, MagnifyingGlassIcon, Squares2X2Icon, Bars3Icon, UserPlusIcon, QueueListIcon, ArrowLeftIcon, PauseCircleIcon } from '@heroicons/react/24/outline';
import { tryAdvanceClientSignedToHandlerSet } from '../lib/advanceClientSignedToHandlerSet';
import { convertToNIS } from '../lib/currencyConversion';
import { fetchStageNames, getStageName, getStageColour, getSoftStageBadgeStyle } from '../lib/stageUtils';
import { isDepartmentManagerBonusesRole, isHandlerBonusesRole } from '../lib/employeeLeadReporting';
import LeadDetailsModal from '../components/LeadDetailsModal';
import AssignMultipleLeadsModal from '../components/AssignMultipleLeadsModal';
import HandlerManagementSidebar, {
  HandlerManagementMobileTabs,
  type HandlerPageTab,
} from '../components/HandlerManagementSidebar';
import { PIPELINE_SUMMARY_GRADIENTS } from '../components/PipelineSummaryCards';
import HandlerPipelineView from '../components/pipeline/HandlerPipelineView';
import RetentionHandlerPipelineView from '../components/pipeline/RetentionHandlerPipelineView';
import ClientSupportPipelineView from '../components/pipeline/ClientSupportPipelineView';
import type { PipelineViewAs } from '../lib/resolvePipelineIdentity';
import { pipelineViewIdentityKey } from '../lib/pipelineLiveCache';
import {
  PIPELINE_CELL_STYLE,
  PIPELINE_TABLE_CLASS,
  PIPELINE_TABLE_SHELL,
  PIPELINE_THEAD_CLASS,
  pipelineRowClassName,
} from '../components/pipeline/pipelineUi';
import {
  emptyHandlerLeadRefs,
  emptyHandlerPeriodMetrics,
  fetchApplicantsByLead,
  fetchDueInRangeByLead,
  fetchHandlerContributionRates,
  fetchHandlerMonthlyCosts,
  handlerPeriodCostNis,
  receivedCountTone,
  contributionTone,
  costSharePctTone,
  handlerContributionTargetNis,
  CONTRIBUTION_TARGET_MARKUP,
  COST_SHARE_TARGET_PCT,
  COST_SHARE_WATCH_CEILING_PCT,
  RECEIVED_TARGET,
  RECEIVED_WATCH_FLOOR,
  type HandlerMetricTone,
  fetchLeadsReachingStageInRange,
  handlerPeriodMetrics,
  isDefaultHandlerPeriod,
  lastThirtyDaysRange,
  type HandlerLeadRefs,
  type HandlerPeriodRange,
} from '../lib/handlerPeriodMetrics';
import {
  calculateLegacyLeadFullAmount,
  calculateNewLeadFullAmount,
} from '../utils/salesContributionCalculator';
import {
  classifyHandlerBucket,
  classifyRetentionBucket,
  classifySupportBucket,
  emptyHandlerBucketCounts,
  readPipelineActiveType,
} from '../lib/handlerCaseBuckets';
import { fetchAllPagedRows, fetchAllRowsForLeadIds } from '../lib/invoicedInstallments';

/** Handler Nominated / Handler Set: the stage that records a case arriving on a handler's desk. */
const HANDLER_RECEIVED_STAGE = 105;
/** Client signed agreement. */
const CLIENT_SIGNED_STAGE = 60;

interface Handler {
  id: number;
  display_name: string;
  official_name?: string;
  department?: string;
  bonuses_role?: string | null;
  /** False for an employee who has left: they can still hold cases that need reassigning. */
  is_active?: boolean;
  newCasesCount: number;
  activeCasesCount: number;
  nonActiveCount?: number;
  closedCasesCount?: number;
  inProcessCount?: number;
  applicationsSentCount?: number;
  /** Cases that reached Handler Set inside the selected period. */
  receivedCount?: number;
  /** Value of those of their cases signed inside the period, in NIS. */
  signedInRangeNis?: number;
  /** Handler-pool contribution for the period, in NIS. */
  contributionNis?: number;
  /** Applicants across every case they currently hold, any date. */
  applicantsTotal?: number;
  /** Gross salary over the period, which is what Contribution has to cover. 0 when none on file. */
  periodCostNis?: number;
  dueAmount?: number;
  firstPaymentDue?: number;
  intermediatePaymentDue?: number;
  finalPaymentDueGermany?: number;
  finalPaymentDueAustria?: number;
}

interface UnassignedLead {
  id: string | number;
  name: string;
  lead_number?: string;
  stage: number | string;
  stage_name?: string;
  category?: string;
  topic?: string;
  total?: number;
  currency_id?: number;
  currency?: string;
  isLegacy: boolean;
  applicantsCount?: number;
  signed_date?: string;
  created_at?: string;  // fallback for new leads when no leads_leadstage records
  cdate?: string;      // fallback for legacy leads when no leads_leadstage records
}

interface NextPayment {
  lead_id: string | number;
  contact_name: string;
  category?: string;
  due_date: string;
  date?: string;
  value: number;
  currency_id?: number;
  currency?: string;
  isLegacy: boolean;
}

interface HandlerManagementPageData {
  handlers: Handler[];
  retentionHandlers: Handler[];
  /** Employees holding cases as client support (`client_support_id`). */
  supportHandlers: Handler[];
  handlerPoolCount: number;
  unassignedLeads: UnassignedLead[];
  nextPayments: NextPayment[];
  loadedAt: number | null;
}

/** The lead column that puts a case on an employee's table. */
type HandlerRoleField = 'case_handler_id' | 'retainer_handler_id' | 'client_support_id';

type HandlerSortColumn = 'due' | 'signed' | 'contribution' | 'received' | 'applicants' | 'newCases' | 'activeCases' | 'nonActive' | 'inProcess' | 'applicationsSent' | 'totalCases' | 'closedCases';

/** Reading colours for the period figures: on target, short of it, or a problem. */
const METRIC_TONE_CLASS: Record<HandlerMetricTone, string> = {
  good: 'text-emerald-600',
  watch: 'text-orange-500',
  bad: 'text-rose-600',
  unknown: 'text-gray-900',
};

/** Pill fill for the salary share beside the contribution. */
const METRIC_TONE_BADGE_CLASS: Record<HandlerMetricTone, string> = {
  good: 'bg-emerald-50 text-emerald-700',
  watch: 'bg-orange-50 text-orange-700',
  bad: 'bg-rose-50 text-rose-700',
  unknown: 'bg-gray-50 text-gray-600',
};

/**
 * The employee's cost as a share of their contribution for the period — payroll over billing, the
 * way the dashboard states it.
 *
 * `null` when there is no salary or no contribution to divide, since a share of nothing says nothing.
 */
function handlerCostSharePct(handler: Handler): number | null {
  const cost = handler.periodCostNis || 0;
  const contribution = handler.contributionNis || 0;
  if (!(cost > 0) || !(contribution > 0)) return null;
  return Math.round((cost / contribution) * 100);
}

const summarizeHandlerTeam = (list: Handler[]) => {
  const teamSize = list.length;
  const newCases = list.reduce((sum, handler) => sum + (handler.newCasesCount || 0), 0);
  const activeCases = list.reduce((sum, handler) => sum + (handler.activeCasesCount || 0), 0);
  const nonActive = list.reduce((sum, handler) => sum + (handler.nonActiveCount || 0), 0);
  const due = list.reduce((sum, handler) => sum + (handler.dueAmount || 0), 0);
  return { teamSize, newCases, activeCases, nonActive, due };
};

const formatCompactIls = (value: number) => {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `₪${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `₪${(value / 1_000).toFixed(1)}K`;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'ILS',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
};

// Module-level cache for table data - persists across SPA navigation, clears on page refresh
// Bump CACHE_VERSION when data structure changes to invalidate stale cache
// 7: handler rows carry whether the employee is still active, and leavers with cases are included.
// 8: handler rows carry the period columns (received, signed, contribution, applicants).
// 9: case counts come from the shared bucket rules, so they match the pipeline tabs.
// 10: handler rows carry their salary cost for the period, which colours Contribution.
// 11: client support rows (client_support_id) are loaded as a third table.
const CACHE_VERSION = 11;
/** The cached rows belong to one period, so a different range has to be refetched. */
let handlerManagementCache:
  | (HandlerManagementPageData & { _v?: number; _periodKey?: string })
  | null = null;

const periodCacheKey = (range: HandlerPeriodRange) => `${range.from}..${range.to}`;

const HandlerManagementPage: React.FC = () => {
  const debugHandlerRenderStart = performance.now();
  // #region agent log
  const debugHandlerSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugHandlerRenderStart);
    const first = debugHandlerSlowLogs.current === 0;
    if ((first || ms > 80) && debugHandlerSlowLogs.current < 8) {
      debugHandlerSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H22',location:'HandlerManagementPage.tsx:render',message:'handler management render',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  const navigate = useNavigate();
  const isUnassignedHandlerValue = (value: string | null | undefined): boolean => {
    if (!value) return true;
    const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, ' ');
    return normalized === '' || normalized === '---' || normalized === '--' || normalized === 'not assigned';
  };
  /*
   * The period the Received / Signed / Contribution columns are measured over. Defaults to the last
   * 30 days, which is the window the Due column has always read, so the table opens unchanged.
   */
  const periodDefaults = lastThirtyDaysRange();
  const [periodFrom, setPeriodFrom] = usePersistedState('handlerManagement_periodFrom', periodDefaults.from, { storage: 'sessionStorage' });
  const [periodTo, setPeriodTo] = usePersistedState('handlerManagement_periodTo', periodDefaults.to, { storage: 'sessionStorage' });
  const periodRange = useMemo<HandlerPeriodRange>(
    () => ({ from: periodFrom, to: periodTo }),
    [periodFrom, periodTo],
  );

  const [pageData, setPageData] = useState<HandlerManagementPageData>(() => {
    if (
      handlerManagementCache?.loadedAt &&
      handlerManagementCache?._v === CACHE_VERSION &&
      handlerManagementCache?._periodKey === periodCacheKey({ from: periodFrom, to: periodTo })
    ) {
      return handlerManagementCache;
    }
    return { handlers: [], retentionHandlers: [], supportHandlers: [], handlerPoolCount: 0, unassignedLeads: [], nextPayments: [], loadedAt: null };
  });
  const handlers = pageData.handlers;
  const retentionHandlers = pageData.retentionHandlers;
  const supportHandlers = pageData.supportHandlers || [];
  const handlerPoolCount = pageData.handlerPoolCount;
  const unassignedLeads = pageData.unassignedLeads;
  const nextPayments = pageData.nextPayments;
  const [loading, setLoading] = useState(true);
  /**
   * A refetch that keeps the page on screen. Changing the period only changes table figures, so it
   * must not drop the filter bar and scroll position behind the full-page spinner.
   */
  const [refreshing, setRefreshing] = useState(false);
  const [assigningLeadId, setAssigningLeadId] = useState<string | number | null>(null);
  const [selectedHandlerId, setSelectedHandlerId] = useState<number | null>(null);
  const [employees, setEmployees] = useState<Map<number, { id: number; display_name: string; photo_url?: string; photo?: string }>>(new Map());
  const [viewMode, setViewMode] = usePersistedState<'boxes' | 'table'>('handlerManagement_viewMode', 'table', { storage: 'sessionStorage' });
  const [activeTab, setActiveTab] = usePersistedState<HandlerPageTab>('handlerManagement_activeTab', 'dashboard', { storage: 'sessionStorage' });
  const [handlerPipelineViewAs, setHandlerPipelineViewAs] = useState<PipelineViewAs | null>(null);
  const [retentionPipelineViewAs, setRetentionPipelineViewAs] = useState<PipelineViewAs | null>(null);
  const [clientSupportPipelineViewAs, setClientSupportPipelineViewAs] =
    useState<PipelineViewAs | null>(null);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [selectedLeadForAssign, setSelectedLeadForAssign] = useState<string | number | null>(null);
  const [employeeSearchQuery, setEmployeeSearchQuery] = useState('');
  const [pageEmployeeSearchQuery, setPageEmployeeSearchQuery] = usePersistedState('handlerManagement_pageEmployeeSearchQuery', '', { storage: 'sessionStorage' });
  /** The name list under the search bar, open from the moment the bar is clicked. */
  const [employeeSearchOpen, setEmployeeSearchOpen] = useState(false);
  /** Searching employees still on staff, or the leavers who still hold cases. */
  const [employeeStateTab, setEmployeeStateTab] = useState<'active' | 'inactive'>('active');
  const [selectedDepartment, setSelectedDepartment] = usePersistedState('handlerManagement_selectedDepartment', '', { storage: 'sessionStorage' });
  const [sortColumn, setSortColumn] = usePersistedState<HandlerSortColumn | null>('handlerManagement_sortColumn', null, { storage: 'sessionStorage' });
  const [sortDirection, setSortDirection] = usePersistedState<'asc' | 'desc'>('handlerManagement_sortDirection', 'asc', { storage: 'sessionStorage' });
  const [retentionSortColumn, setRetentionSortColumn] = usePersistedState<HandlerSortColumn | null>('handlerManagement_retentionSortColumn', null, { storage: 'sessionStorage' });
  const [retentionSortDirection, setRetentionSortDirection] = usePersistedState<'asc' | 'desc'>('handlerManagement_retentionSortDirection', 'asc', { storage: 'sessionStorage' });
  const [supportSortColumn, setSupportSortColumn] = usePersistedState<HandlerSortColumn | null>('handlerManagement_supportSortColumn', null, { storage: 'sessionStorage' });
  const [supportSortDirection, setSupportSortDirection] = usePersistedState<'asc' | 'desc'>('handlerManagement_supportSortDirection', 'asc', { storage: 'sessionStorage' });
  const [selectedCategories, setSelectedCategories] = usePersistedState<string[]>('handlerManagement_selectedCategories', [], { storage: 'sessionStorage' });
  const [selectedStages, setSelectedStages] = usePersistedState<number[]>('handlerManagement_selectedStages', [], { storage: 'sessionStorage' });
  const [categorySearch, setCategorySearch] = useState<string>('');
  const [stageSearch, setStageSearch] = useState<string>('');
  const [showCategoryDropdown, setShowCategoryDropdown] = useState<boolean>(false);
  const [showStageDropdown, setShowStageDropdown] = useState<boolean>(false);
  const [showLeadDetailsModal, setShowLeadDetailsModal] = useState(false);
  const [selectedLeadForModal, setSelectedLeadForModal] = useState<{ id: string | number; name: string } | null>(null);
  const [showAssignMultipleModal, setShowAssignMultipleModal] = useState(false);
  const [showNextPaymentsTable, setShowNextPaymentsTable] = usePersistedState('handlerManagement_showNextPaymentsTable', false, { storage: 'sessionStorage' });
  const [selectedLeads, setSelectedLeads] = useState<Set<string | number>>(new Set());
  const [showSelectedLeadsAssignBox, setShowSelectedLeadsAssignBox] = useState(false);
  const [selectedLeadsHandlerSearch, setSelectedLeadsHandlerSearch] = useState('');
  const [assigningSelectedLeads, setAssigningSelectedLeads] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [unassignedSortColumn, setUnassignedSortColumn] = usePersistedState<'signedDate' | 'total' | null>('handlerManagement_unassignedSortColumn', null, { storage: 'sessionStorage' });
  const [unassignedSortDirection, setUnassignedSortDirection] = usePersistedState<'asc' | 'desc'>('handlerManagement_unassignedSortDirection', 'asc', { storage: 'sessionStorage' });
  const unassignedLeadsRef = useRef<HTMLDivElement>(null);
  const handlersRef = useRef<HTMLDivElement>(null);
  const retentionHandlersRef = useRef<HTMLDivElement>(null);
  const nextPaymentsRef = useRef<HTMLDivElement>(null);

  // Initialize stage names cache on mount
  useEffect(() => {
    fetchStageNames().catch(error => {
      console.error('Error initializing stage names:', error);
    });
  }, []);

  // Fetch all employees for avatars
  useEffect(() => {
    const fetchEmployees = async () => {
      const { data, error } = await supabase
        .from('tenants_employee')
        .select('id, display_name, photo_url, photo');

      if (!error && data) {
        const employeeMap = new Map();
        data.forEach(emp => {
          employeeMap.set(emp.id, emp);
        });
        setEmployees(employeeMap);
      }
    };
    fetchEmployees();
  }, []);

  // Helper function to get employee by ID
  const getEmployeeById = (employeeId: number | string | null | undefined) => {
    if (!employeeId) return null;
    const id = typeof employeeId === 'string' ? parseInt(employeeId) : employeeId;
    return employees.get(id) || null;
  };

  // Helper function to get employee initials
  const getEmployeeInitials = (name: string) => {
    if (!name) return '--';
    return name
      .split(' ')
      .map(n => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  // Employee Avatar Component
  const EmployeeAvatar: React.FC<{
    employeeId: number | string | null | undefined;
    size?: 'xs' | 'sm' | 'md' | 'lg';
  }> = ({ employeeId, size = 'md' }) => {
    const [imageError, setImageError] = useState(false);
    const employee = getEmployeeById(employeeId);
    const sizeClasses = {
      xs: 'w-6 h-6 text-xs',
      sm: 'w-8 h-8 text-xs',
      md: 'w-12 h-12 text-sm',
      lg: 'w-16 h-16 text-base'
    };

    if (!employee) {
      return (
        <div className={`${sizeClasses[size]} rounded-full flex items-center justify-center bg-gray-200 text-gray-500 font-semibold`}>
          --
        </div>
      );
    }

    const photoUrl = employee.photo_url || employee.photo;
    const initials = getEmployeeInitials(employee.display_name);

    if (imageError || !photoUrl) {
      return (
        <div className={`${sizeClasses[size]} rounded-full flex items-center justify-center bg-green-100 text-green-700 font-semibold`}>
          {initials}
        </div>
      );
    }

    return (
      <img
        src={photoUrl}
        alt={employee.display_name}
        className={`${sizeClasses[size]} rounded-full object-cover`}
        onError={() => setImageError(true)}
        title={employee.display_name}
      />
    );
  };

  // Reloads on mount and whenever the period changes: the period columns are fetched, not derived.
  useEffect(() => {
    if (
      handlerManagementCache?.loadedAt &&
      handlerManagementCache?._v === CACHE_VERSION &&
      handlerManagementCache?._periodKey === periodCacheKey(periodRange)
    ) {
      setPageData(handlerManagementCache);
      setLoading(false);
      return;
    }
    handlerManagementCache = null;
    // Already showing a table, so a period change refreshes the rows in place.
    fetchData({ silent: pageData.loadedAt != null });
  }, [periodRange]);

  const fetchData = async ({ silent = false }: { silent?: boolean } = {}) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const [handlersResult, unassignedData, paymentsData] = await Promise.all([
        fetchHandlers(periodRange),
        fetchUnassignedLeads(),
        fetchNextPayments()
      ]);
      const newData: HandlerManagementPageData & { _v?: number; _periodKey?: string } = {
        handlers: handlersResult.handlers,
        retentionHandlers: handlersResult.retentionHandlers,
        supportHandlers: handlersResult.supportHandlers,
        handlerPoolCount: handlersResult.handlerPoolCount,
        unassignedLeads: unassignedData,
        nextPayments: paymentsData,
        loadedAt: Date.now(),
        _v: CACHE_VERSION,
        _periodKey: periodCacheKey(periodRange),
      };
      handlerManagementCache = newData;
      setPageData(newData);
    } catch (error) {
      console.error('Error fetching data:', error);
      toast.error('Failed to load data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const removeAssignedLeadsFromState = (leadIds: (string | number)[]) => {
    const leadIdSet = new Set(leadIds.map(id => String(id)));
    const newUnassignedLeads = unassignedLeads.filter(lead => !leadIdSet.has(String(lead.id)));
    const newNextPayments = nextPayments.filter(p => !leadIdSet.has(String(p.lead_id)));
    const newData: HandlerManagementPageData & { _v?: number; _periodKey?: string } = {
      handlers,
      retentionHandlers,
      supportHandlers,
      handlerPoolCount,
      unassignedLeads: newUnassignedLeads,
      nextPayments: newNextPayments,
      loadedAt: pageData.loadedAt,
      _v: CACHE_VERSION,
      _periodKey: periodCacheKey(periodRange),
    };
    handlerManagementCache = newData;
    setPageData(newData);
  };

  // Helper function to get stage ID from stage value
  const getStageId = (stage: string | number | null | undefined): number | null => {
    if (!stage) return null;
    if (typeof stage === 'number') return stage;
    const parsed = parseInt(String(stage), 10);
    return isNaN(parsed) ? null : parsed;
  };

  // Helper function to normalize order code (same as CollectionDueReportPage)
  const normalizeOrderCode = (order: string | number | null | undefined): string => {
    if (order === null || order === undefined) return '';
    const raw = order.toString().trim();
    if (!raw) return '';
    if (!Number.isNaN(Number(raw))) {
      return raw;
    }
    switch (raw.toLowerCase()) {
      case 'first payment':
        return '1';
      case 'intermediate payment':
        return '5';
      case 'final payment':
        return '9';
      case 'single payment':
        return '90';
      case 'expense (no vat)':
        return '99';
      default:
        return raw;
    }
  };

  const fetchHandlers = async (
    range: HandlerPeriodRange,
  ): Promise<{
    handlers: Handler[];
    retentionHandlers: Handler[];
    supportHandlers: Handler[];
    handlerPoolCount: number;
  }> => {
    try {
      /*
       * Which leads each row holds, filled while the rows are built and read afterwards by the
       * period pass. Keyed by role as well as handler: the same employee can appear in both tables
       * holding different cases.
       */
      const leadRefsByRow = new Map<string, HandlerLeadRefs>();
      const rowKey = (handlerId: number, roleField: string) => `${roleField}:${handlerId}`;
      const { data: bonusRoleEmployees } = await supabase
        .from('tenants_employee')
        .select('id, bonuses_role')
        .in('bonuses_role', ['h', 'dm']);
      const handlerPoolCount = (bonusRoleEmployees || []).filter((emp) =>
        isHandlerBonusesRole(emp.bonuses_role) || isDepartmentManagerBonusesRole(emp.bonuses_role)
      ).length;

      // First, fetch main category IDs for Germany and Austria
      const { data: germanyCategory, error: germanyError } = await supabase
        .from('misc_maincategory')
        .select('id, name')
        .eq('name', 'Germany')
        .maybeSingle();

      const { data: austriaCategory, error: austriaError } = await supabase
        .from('misc_maincategory')
        .select('id, name')
        .eq('name', 'Austria')
        .maybeSingle();

      const germanyMainCategoryId = germanyCategory?.id ? Number(germanyCategory.id) : null;
      const austriaMainCategoryId = austriaCategory?.id ? Number(austriaCategory.id) : null;

      // Fetch all staff employees from users table with tenants_employee join
      // Fetch departments separately to avoid nested join issues
      const { data: allEmployeesData, error: handlersError } = await supabase
        .from('users')
        .select(`
          id,
          full_name,
          email,
          employee_id,
          is_active,
          is_staff,
          tenants_employee!employee_id(
            id,
            display_name,
            official_name,
            department_id,
            bonuses_role
          )
        `)
        .not('employee_id', 'is', null)
        // Employees who have left are read as well: cases stay on them until someone reassigns
        // them, and the search bar's Inactive tab is how those are found.
        .eq('is_staff', true);

      if (handlersError) {
        console.error('❌ HandlerManagementPage - Error fetching handlers:', handlersError);
        console.error('❌ Error details:', {
          message: handlersError.message,
          code: handlersError.code,
          details: handlersError.details,
          hint: handlersError.hint
        });
        throw handlersError;
      }

      // Extract unique department IDs
      const departmentIds = new Set<number>();
      (allEmployeesData || []).forEach(user => {
        if (user.tenants_employee) {
          const employee = Array.isArray(user.tenants_employee)
            ? user.tenants_employee[0]
            : user.tenants_employee;
          if (employee?.department_id) {
            departmentIds.add(Number(employee.department_id));
          }
        }
      });

      // Fetch departments separately
      let departmentsMap = new Map<number, string>();
      if (departmentIds.size > 0) {
        const { data: departmentsData, error: deptError } = await supabase
          .from('tenant_departement')
          .select('id, name')
          .in('id', Array.from(departmentIds));

        if (!deptError && departmentsData) {
          departmentsMap = new Map(
            departmentsData.map(dept => [Number(dept.id), dept.name])
          );
        }
      }

      // Process employees data
      const handlersData = (allEmployeesData || [])
        .filter(user => user.tenants_employee && user.email)
        .map(user => {
          const employee = Array.isArray(user.tenants_employee)
            ? user.tenants_employee[0]
            : user.tenants_employee;
          const departmentId = employee?.department_id ? Number(employee.department_id) : null;
          return {
            id: Number(employee.id),
            display_name: employee.display_name,
            official_name: employee.official_name || null,
            // The pipeline matches the legacy `leads.handler` text column on this, so it is needed
            // here too for the two screens to see the same cases.
            full_name: user.full_name || null,
            department: departmentId ? (departmentsMap.get(departmentId) || 'Unknown') : 'Unknown',
            bonuses_role: employee.bonuses_role || null,
            is_active: user.is_active !== false,
          };
        })
        .sort((a, b) => a.display_name.localeCompare(b.display_name));

      // For each handler, count their assigned cases (separated into new and active)
      const buildHandlerRow = async (
        handler: (typeof handlersData)[number],
        roleField: HandlerRoleField,
      ): Promise<Handler> => {
          const handlerId = handler.id;

          const isRetentionRole = roleField === 'retainer_handler_id';
          const isSupportRole = roleField === 'client_support_id';

          /*
           * Deliberately the same lead set the pipeline loads for this employee, down to the
           * filters: the stage >= 60 and stage != 91 conditions this page used to add, and its
           * exclusion of inactive leads, are what made these totals disagree with the handler and
           * retention tabs. Inactive leads are now dropped by the shared classifier for the case
           * handler and kept for the retention handler, exactly as the two pipelines do it.
           *
           * The case-handler side also has to match on the legacy `handler` text column, since some
           * leads name their handler there and never got a `case_handler_id`.
           */
          const handlerNameMatches = [handler.full_name, handler.display_name, handler.official_name]
            .map((name) => String(name || '').trim())
            // A comma or bracket in a name would break the filter string PostgREST parses.
            .filter((name) => name.length > 0 && !/[,()]/.test(name));
          const newLeadFilter = isRetentionRole || isSupportRole
            ? (query: any) => query.eq(roleField, handlerId)
            : (query: any) => query.or(
                [
                  `case_handler_id.eq.${handlerId}`,
                  `handler.eq.${handlerId}`,
                  ...handlerNameMatches.map((name) => `handler.eq.${name}`),
                ].join(','),
              );
          /*
           * A plain select stops at the server's page (1,000 per table, 2,000 together). Page
           * through every match so New, Active, Non-active, Total and Closed are the real counts.
           */
          const newLeads = await fetchAllPagedRows<any>((from, to) =>
            newLeadFilter(
              supabase
                .from('leads')
                .select(`
                  id,
                  stage,
                  category_id,
                  case_handler_id,
                  retainer_handler_id,
                  active_handler_type,
                  retention_handler_started,
                  unactivated_at,
                  balance,
                  balance_currency,
                  proposal_total,
                  proposal_currency,
                  misc_category!fk_leads_category_id(id, name, parent_id, misc_maincategory!parent_id(id, name))
                `)
                .order('id', { ascending: true }),
            ).range(from, to),
          );

          const legacyLeads = await fetchAllPagedRows<any>((from, to) =>
            supabase
              .from('leads_lead')
              .select(`
                id,
                stage,
                total,
                total_base,
                currency_id,
                category_id,
                active_handler_type,
                retention_handler_started,
                status,
                accounting_currencies!leads_lead_currency_id_fkey(id, name, iso_code),
                misc_category!leads_lead_category_id_fkey(id, name, parent_id, misc_maincategory!parent_id(id, name))
              `)
              .eq(roleField, handlerId)
              .order('id', { ascending: true })
              .range(from, to),
          );

          // Lead ids and per-lead signed value, read later by the one period pass for the page.
          const periodRefs = emptyHandlerLeadRefs();
          (newLeads || []).forEach((lead) => {
            const id = String(lead.id);
            periodRefs.newLeadIds.push(id);
            periodRefs.signedNisByNewLeadId.set(id, calculateNewLeadFullAmount(lead));
          });
          (legacyLeads || []).forEach((lead) => {
            const id = Number(lead.id);
            if (!Number.isFinite(id)) return;
            periodRefs.legacyLeadIds.push(id);
            periodRefs.signedNisByLegacyLeadId.set(id, calculateLegacyLeadFullAmount(lead));
          });
          leadRefsByRow.set(rowKey(handlerId, roleField), periodRefs);

          // Bucketed by the rules the pipeline tabs use, from the one shared classifier.
          const parseActiveType = (raw: unknown): number => readPipelineActiveType(raw);
          const allLeads = [
            ...(newLeads || []).map(l => ({
              stage: l.stage,
              active_handler_type: parseActiveType((l as any).active_handler_type),
              started: (l as any).retention_handler_started === true,
              isInactive: (l as any).unactivated_at != null,
            })),
            ...(legacyLeads || []).map(l => ({
              stage: l.stage,
              active_handler_type: parseActiveType((l as any).active_handler_type),
              started: (l as any).retention_handler_started === true,
              isInactive: Number((l as any).status) === 10,
            })),
          ];

          const bucketCounts = emptyHandlerBucketCounts();
          // "In process" is the New bucket plus the Active cases that have not reached stage 150.
          let inProcessCount = 0;
          allLeads.forEach(lead => {
            const stageId = getStageId(lead.stage) ?? null;
            const bucket = isSupportRole
              ? classifySupportBucket(stageId, lead.active_handler_type, lead.isInactive)
              : isRetentionRole
                ? classifyRetentionBucket(stageId, lead.active_handler_type, lead.started)
                : classifyHandlerBucket(stageId, lead.active_handler_type, lead.isInactive);
            if (!bucket) return;
            bucketCounts[bucket] += 1;
            if (bucket === 'new' || (bucket === 'active' && stageId !== null && stageId < 150)) {
              inProcessCount += 1;
            }
          });
          const newCasesCount = bucketCounts.new;
          const activeCasesCount = bucketCounts.active;
          const nonActiveCount = bucketCounts.non_active;
          const closedCasesCount = bucketCounts.closed;

          // Calculate "Applications Sent" = Count distinct leads from leads_leadstage where stage >= 150
          let applicationsSentCount = 0;
          try {
            const handlerNewLeadIds = (newLeads || []).map(l => l.id).filter(Boolean);
            const handlerLegacyLeadIds = (legacyLeads || []).map(l => Number(l.id)).filter(id => !Number.isNaN(id));

            // For new leads - count distinct leads from leads_leadstage where stage >= 150
            if (handlerNewLeadIds.length > 0) {
              const newStageRecords = await fetchAllRowsForLeadIds<{ newlead_id?: string | null }>(
                handlerNewLeadIds,
                (chunk) =>
                  supabase
                    .from('leads_leadstage')
                    .select('newlead_id')
                    .in('newlead_id', chunk)
                    .gte('stage', 150),
                'newlead_id',
              );
              applicationsSentCount += new Set(newStageRecords.map(r => r.newlead_id).filter(Boolean)).size;
            }

            // For legacy leads - count distinct leads from leads_leadstage where stage >= 150
            if (handlerLegacyLeadIds.length > 0) {
              const legacyStageRecords = await fetchAllRowsForLeadIds<{ lead_id?: number | null }>(
                handlerLegacyLeadIds,
                (chunk) =>
                  supabase
                    .from('leads_leadstage')
                    .select('lead_id')
                    .in('lead_id', chunk)
                    .gte('stage', 150),
                'lead_id',
              );
              applicationsSentCount += new Set(legacyStageRecords.map(r => r.lead_id).filter(Boolean)).size;
            }
          } catch (error) {
            console.error(`Error calculating applications sent count for handler ${handlerId}:`, error);
          }

          // Calculate due amount for last 30 days (similar to CollectionDueReportPage)
          let dueAmount = 0;
          try {
            const today = new Date();
            const thirtyDaysAgo = new Date(today);
            thirtyDaysAgo.setDate(today.getDate() - 30);
            const fromDate = thirtyDaysAgo.toISOString().split('T')[0];
            const toDate = today.toISOString().split('T')[0];
            const fromDateTime = `${fromDate}T00:00:00`;
            const toDateTime = `${toDate}T23:59:59`;

            // Fetch new payment plans for this handler's leads (last 30 days)
            const { data: newPayments } = await supabase
              .from('payment_plans')
              .select('id, lead_id, value, currency, due_date, ready_to_pay, cancel_date')
              .eq('ready_to_pay', true)
              .not('due_date', 'is', null)
              .is('cancel_date', null)
              .gte('due_date', fromDateTime)
              .lte('due_date', toDateTime);

            // Get new lead IDs for this handler
            const handlerNewLeadIds = (newLeads || []).map(l => l.id).filter(Boolean);

            // Filter payments for this handler's leads
            const handlerNewPayments = (newPayments || []).filter(p =>
              handlerNewLeadIds.includes(p.lead_id)
            );

            // Calculate total for new payments
            handlerNewPayments.forEach(payment => {
              const value = Number(payment.value || 0);
              let currencyForConversion = payment.currency || 'NIS';
              if (currencyForConversion === '₪') currencyForConversion = 'NIS';
              else if (currencyForConversion === '€') currencyForConversion = 'EUR';
              else if (currencyForConversion === '$') currencyForConversion = 'USD';
              else if (currencyForConversion === '£') currencyForConversion = 'GBP';
              const valueInNIS = convertToNIS(value, currencyForConversion);
              dueAmount += valueInNIS;
            });

            // Fetch legacy payment plans for this handler's leads (last 30 days)
            const handlerLegacyLeadIds = (legacyLeads || []).map(l => l.id).filter(Boolean);

            if (handlerLegacyLeadIds.length > 0) {
              const { data: legacyPayments } = await supabase
                .from('finances_paymentplanrow')
                .select(`
                  id,
                  lead_id,
                  value,
                  value_base,
                  currency_id,
                  due_date,
                  cancel_date,
                  accounting_currencies!finances_paymentplanrow_currency_id_fkey(name, iso_code)
                `)
                .not('due_date', 'is', null)
                .is('cancel_date', null)
                .gte('due_date', fromDateTime)
                .lte('due_date', toDateTime)
                .in('lead_id', handlerLegacyLeadIds);

              // Calculate total for legacy payments
              (legacyPayments || []).forEach(payment => {
                const value = Number(payment.value || payment.value_base || 0);
                const accountingCurrency: any = payment.accounting_currencies
                  ? (Array.isArray(payment.accounting_currencies) ? payment.accounting_currencies[0] : payment.accounting_currencies)
                  : null;

                let currencyForConversion = 'NIS';
                if (accountingCurrency?.name) {
                  currencyForConversion = accountingCurrency.name;
                } else if (accountingCurrency?.iso_code) {
                  currencyForConversion = accountingCurrency.iso_code;
                } else if (payment.currency_id) {
                  switch (payment.currency_id) {
                    case 1: currencyForConversion = 'NIS'; break;
                    case 2: currencyForConversion = 'EUR'; break;
                    case 3: currencyForConversion = 'USD'; break;
                    case 4: currencyForConversion = 'GBP'; break;
                    default: currencyForConversion = 'NIS'; break;
                  }
                }

                const valueInNIS = convertToNIS(value, currencyForConversion);
                dueAmount += valueInNIS;
              });
            }
          } catch (error) {
            console.error(`Error calculating due amount for handler ${handlerId}:`, error);
          }

          // Calculate payment amounts by order and category (last 30 days)
          let firstPaymentDue = 0;
          let intermediatePaymentDue = 0;
          let finalPaymentDueGermany = 0;
          let finalPaymentDueAustria = 0;

          try {
            // Calculate date range for last 30 days (same as dueAmount calculation)
            const today = new Date();
            const thirtyDaysAgo = new Date(today);
            thirtyDaysAgo.setDate(today.getDate() - 30);
            const fromDate = thirtyDaysAgo.toISOString().split('T')[0];
            const toDate = today.toISOString().split('T')[0];
            const fromDateTime = `${fromDate}T00:00:00`;
            const toDateTime = `${toDate}T23:59:59`;

            const handlerNewLeadIds = (newLeads || []).map(l => l.id).filter(Boolean);
            const handlerLegacyLeadIds = (legacyLeads || []).map(l => l.id).filter(Boolean);

            // Fetch new payments for this handler's leads (last 30 days)
            const { data: allNewPayments } = await supabase
              .from('payment_plans')
              .select(`
                id,
                lead_id,
                value,
                currency,
                payment_order,
                due_date,
                ready_to_pay,
                cancel_date
              `)
              .eq('ready_to_pay', true)
              .not('due_date', 'is', null)
              .is('cancel_date', null)
              .gte('due_date', fromDateTime)
              .lte('due_date', toDateTime);

            const handlerNewPayments = (allNewPayments || []).filter(p =>
              handlerNewLeadIds.includes(p.lead_id)
            );

            // Process new payments (same as CollectionDueReportPage) - use joined category from newLeads
            handlerNewPayments.forEach(payment => {
              const lead = (newLeads || []).find(l => l.id == payment.lead_id);
              if (!lead) return;

              const value = Number(payment.value || 0);
              let currencyForConversion = payment.currency || 'NIS';
              if (currencyForConversion === '₪') currencyForConversion = 'NIS';
              else if (currencyForConversion === '€') currencyForConversion = 'EUR';
              else if (currencyForConversion === '$') currencyForConversion = 'USD';
              else if (currencyForConversion === '£') currencyForConversion = 'GBP';
              const valueInNIS = convertToNIS(value, currencyForConversion);

              // Use normalizeOrderCode to properly match orders (same as CollectionDueReportPage)
              const orderCode = normalizeOrderCode(payment.payment_order);

              // Get main category ID from lead (same as CollectionDueReportPage)
              let mainCategoryId: string | number | null = null;
              if (lead.misc_category) {
                const categoryRecord = Array.isArray(lead.misc_category) ? lead.misc_category[0] : lead.misc_category;
                if (categoryRecord?.misc_maincategory) {
                  const mainCategory = Array.isArray(categoryRecord.misc_maincategory)
                    ? categoryRecord.misc_maincategory[0]
                    : categoryRecord.misc_maincategory;
                  mainCategoryId = mainCategory?.id || null;
                } else if (categoryRecord?.parent_id) {
                  // Fallback: use parent_id if misc_maincategory join is not available
                  mainCategoryId = categoryRecord.parent_id;
                }
              }

              // Match by normalized order code (same as CollectionDueReportPage)
              if (orderCode === '1') {
                firstPaymentDue += valueInNIS;
              } else if (orderCode === '5') {
                intermediatePaymentDue += valueInNIS;
              } else if (orderCode === '9') {
                // Compare by main category ID (same as CollectionDueReportPage)
                if (mainCategoryId !== null && mainCategoryId !== undefined) {
                  const mainCategoryIdNum = typeof mainCategoryId === 'number' ? mainCategoryId : Number(mainCategoryId);
                  if (!isNaN(mainCategoryIdNum)) {
                    if (germanyMainCategoryId !== null && mainCategoryIdNum === germanyMainCategoryId) {
                      finalPaymentDueGermany += valueInNIS;
                    } else if (austriaMainCategoryId !== null && mainCategoryIdNum === austriaMainCategoryId) {
                      finalPaymentDueAustria += valueInNIS;
                    }
                  }
                }
              }
            });

            // Fetch legacy payments (last 30 days)
            if (handlerLegacyLeadIds.length > 0) {
              const { data: allLegacyPayments } = await supabase
                .from('finances_paymentplanrow')
                .select(`
                  id,
                  lead_id,
                  value,
                  value_base,
                  currency_id,
                  order,
                  due_date,
                  cancel_date,
                  accounting_currencies!finances_paymentplanrow_currency_id_fkey(name, iso_code)
                `)
                .not('due_date', 'is', null)
                .is('cancel_date', null)
                .gte('due_date', fromDateTime)
                .lte('due_date', toDateTime)
                .in('lead_id', handlerLegacyLeadIds);

              // Process legacy payments (same as CollectionDueReportPage) - use joined category from legacyLeads
              (allLegacyPayments || []).forEach(payment => {
                const lead = (legacyLeads || []).find(l => l.id == payment.lead_id);
                if (!lead) return;

                const value = Number(payment.value || payment.value_base || 0);
                const accountingCurrency: any = payment.accounting_currencies
                  ? (Array.isArray(payment.accounting_currencies) ? payment.accounting_currencies[0] : payment.accounting_currencies)
                  : null;

                let currencyForConversion = 'NIS';
                if (accountingCurrency?.name) {
                  currencyForConversion = accountingCurrency.name;
                } else if (accountingCurrency?.iso_code) {
                  currencyForConversion = accountingCurrency.iso_code;
                } else if (payment.currency_id) {
                  switch (payment.currency_id) {
                    case 1: currencyForConversion = 'NIS'; break;
                    case 2: currencyForConversion = 'EUR'; break;
                    case 3: currencyForConversion = 'USD'; break;
                    case 4: currencyForConversion = 'GBP'; break;
                    default: currencyForConversion = 'NIS'; break;
                  }
                }

                const valueInNIS = convertToNIS(value, currencyForConversion);

                // Use normalizeOrderCode to properly match orders (same as CollectionDueReportPage)
                const orderCode = normalizeOrderCode(payment.order);

                // Get main category ID from lead (same as CollectionDueReportPage)
                let mainCategoryId: string | number | null = null;
                if (lead.misc_category) {
                  const categoryRecord = Array.isArray(lead.misc_category) ? lead.misc_category[0] : lead.misc_category;
                  if (categoryRecord?.misc_maincategory) {
                    const mainCategory = Array.isArray(categoryRecord.misc_maincategory)
                      ? categoryRecord.misc_maincategory[0]
                      : categoryRecord.misc_maincategory;
                    mainCategoryId = mainCategory?.id || null;
                  } else if (categoryRecord?.parent_id) {
                    // Fallback: use parent_id if misc_maincategory join is not available
                    mainCategoryId = categoryRecord.parent_id;
                  }
                }

                // Match by normalized order code (same as CollectionDueReportPage)
                if (orderCode === '1') {
                  firstPaymentDue += valueInNIS;
                } else if (orderCode === '5') {
                  intermediatePaymentDue += valueInNIS;
                } else if (orderCode === '9') {
                  // Compare by main category ID (same as CollectionDueReportPage)
                  if (mainCategoryId !== null && mainCategoryId !== undefined) {
                    const mainCategoryIdNum = typeof mainCategoryId === 'number' ? mainCategoryId : Number(mainCategoryId);
                    if (!isNaN(mainCategoryIdNum)) {
                      if (germanyMainCategoryId !== null && mainCategoryIdNum === germanyMainCategoryId) {
                        finalPaymentDueGermany += valueInNIS;
                      } else if (austriaMainCategoryId !== null && mainCategoryIdNum === austriaMainCategoryId) {
                        finalPaymentDueAustria += valueInNIS;
                      }
                    }
                  }
                }
              });
            }
          } catch (error) {
            console.error(`Error calculating payment amounts by order for handler ${handlerId}:`, error);
          }

          return {
            ...handler,
            newCasesCount,
            activeCasesCount,
            nonActiveCount,
            closedCasesCount,
            inProcessCount,
            applicationsSentCount,
            dueAmount,
            firstPaymentDue,
            intermediatePaymentDue,
            finalPaymentDueGermany,
            finalPaymentDueAustria
          };
      };

      /*
       * Everyone still on staff gets a row, plus anyone who has left and still holds cases. The
       * other leavers are skipped on purpose: each row costs a handful of queries and they have
       * nothing to show.
       */
      const [newCaseHandlerRows, legacyCaseHandlerRows] = await Promise.all([
        fetchAllPagedRows<{ case_handler_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads')
            .select('case_handler_id')
            .not('case_handler_id', 'is', null)
            .gte('stage', 60)
            .neq('stage', 91)
            .is('unactivated_at', null)
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllPagedRows<{ case_handler_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads_lead')
            .select('case_handler_id')
            .not('case_handler_id', 'is', null)
            .gte('stage', 60)
            .neq('stage', 91)
            .or('status.eq.0,status.is.null')
            .order('id', { ascending: true })
            .range(from, to),
        ),
      ]);
      const caseHandlerIdSet = new Set<number>();
      [...newCaseHandlerRows, ...legacyCaseHandlerRows].forEach((row) => {
        const id = Number((row as { case_handler_id?: number | string | null }).case_handler_id);
        if (Number.isFinite(id) && id > 0) caseHandlerIdSet.add(id);
      });

      const handlersWithCounts = await Promise.all(
        handlersData
          .filter((handler) => handler.is_active || caseHandlerIdSet.has(handler.id))
          .map((handler) => buildHandlerRow(handler, 'case_handler_id')),
      );

      const [newRetentionRows, legacyRetentionRows] = await Promise.all([
        fetchAllPagedRows<{ retainer_handler_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads')
            .select('retainer_handler_id')
            .not('retainer_handler_id', 'is', null)
            .gte('stage', 60)
            .neq('stage', 91)
            .is('unactivated_at', null)
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllPagedRows<{ retainer_handler_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads_lead')
            .select('retainer_handler_id')
            .not('retainer_handler_id', 'is', null)
            .gte('stage', 60)
            .neq('stage', 91)
            .or('status.eq.0,status.is.null')
            .order('id', { ascending: true })
            .range(from, to),
        ),
      ]);
      const retentionIdSet = new Set<number>();
      [...newRetentionRows, ...legacyRetentionRows].forEach((row) => {
        const id = Number((row as { retainer_handler_id?: number | string | null }).retainer_handler_id);
        if (Number.isFinite(id) && id > 0) retentionIdSet.add(id);
      });

      /*
       * Client support is set on cases at every stage, so the ids are read in pages: a bare select
       * would stop at the first thousand leads and lose whole employees.
       */
      const [newSupportRows, legacySupportRows] = await Promise.all([
        fetchAllPagedRows<{ client_support_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads')
            .select('client_support_id')
            .not('client_support_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllPagedRows<{ client_support_id?: number | string | null }>((from, to) =>
          supabase
            .from('leads_lead')
            .select('client_support_id')
            .not('client_support_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to),
        ),
      ]);
      const supportIdSet = new Set<number>();
      [...newSupportRows, ...legacySupportRows].forEach((row) => {
        const id = Number(row.client_support_id);
        if (Number.isFinite(id) && id > 0) supportIdSet.add(id);
      });

      const handlersById = new Map(handlersData.map((handler) => [handler.id, handler]));
      const missingRetentionIds = [...retentionIdSet, ...supportIdSet].filter(
        (id) => !handlersById.has(id),
      );
      if (missingRetentionIds.length > 0) {
        const { data: extraEmployees } = await supabase
          .from('tenants_employee')
          .select('id, display_name, official_name, department_id, bonuses_role')
          .in('id', missingRetentionIds);
        const extraDeptIds = new Set<number>();
        (extraEmployees || []).forEach((emp) => {
          if (emp.department_id) extraDeptIds.add(Number(emp.department_id));
        });
        const unknownDeptIds = [...extraDeptIds].filter((id) => !departmentsMap.has(id));
        if (unknownDeptIds.length > 0) {
          const { data: extraDepartments } = await supabase
            .from('tenant_departement')
            .select('id, name')
            .in('id', unknownDeptIds);
          (extraDepartments || []).forEach((dept) => {
            departmentsMap.set(Number(dept.id), dept.name);
          });
        }
        (extraEmployees || []).forEach((emp) => {
          const departmentId = emp.department_id ? Number(emp.department_id) : null;
          handlersById.set(Number(emp.id), {
            id: Number(emp.id),
            display_name: emp.display_name,
            official_name: emp.official_name || null,
            // No staff user row, so no full name to match the legacy `leads.handler` column on.
            full_name: null,
            department: departmentId ? (departmentsMap.get(departmentId) || 'Unknown') : 'Unknown',
            bonuses_role: emp.bonuses_role || null,
            // Holds retainer cases but has no staff user row, so there is nothing saying they left.
            is_active: true,
          });
        });
      }

      const rowsForRole = async (ids: Set<number>, roleField: HandlerRoleField) => {
        const employees = [...ids]
          .map((id) => handlersById.get(id))
          .filter((handler): handler is (typeof handlersData)[number] => Boolean(handler));
        const rows = await Promise.all(
          employees.map((handler) => buildHandlerRow(handler, roleField)),
        );
        return rows
          .filter(
            (handler) =>
              (handler.newCasesCount || 0) +
                (handler.activeCasesCount || 0) +
                (handler.nonActiveCount || 0) >
              0,
          )
          .sort((a, b) => a.display_name.localeCompare(b.display_name));
      };

      const [retentionHandlersWithCounts, supportHandlersWithCounts] = await Promise.all([
        rowsForRole(retentionIdSet, 'retainer_handler_id'),
        rowsForRole(supportIdSet, 'client_support_id'),
      ]);

      /*
       * The period columns, in one pass for every row in both tables. Stage, payment and contact
       * rows are read firm-wide and split by lead id, so the cost does not grow with headcount.
       */
      const everyNewLeadId = new Set<string>();
      const everyLegacyLeadId = new Set<number>();
      leadRefsByRow.forEach((refs) => {
        refs.newLeadIds.forEach((id) => everyNewLeadId.add(id));
        refs.legacyLeadIds.forEach((id) => everyLegacyLeadId.add(id));
      });

      let periodInputs: Parameters<typeof handlerPeriodMetrics>[1] | null = null;
      try {
        const [received, signed, due, applicants, rates] = await Promise.all([
          fetchLeadsReachingStageInRange(HANDLER_RECEIVED_STAGE, range),
          fetchLeadsReachingStageInRange(CLIENT_SIGNED_STAGE, range),
          fetchDueInRangeByLead(range),
          fetchApplicantsByLead(Array.from(everyNewLeadId), Array.from(everyLegacyLeadId)),
          fetchHandlerContributionRates(),
        ]);
        periodInputs = { received, signed, due, applicants, rates };
      } catch (error) {
        // The established columns are worth showing on their own, so a failure here is not fatal.
        console.error('Error loading handler period metrics:', error);
      }

      // Gross salary per month, which the Contribution column is coloured against.
      let monthlyCosts = new Map<number, number>();
      try {
        const costIds = Array.from(
          new Set(
            [...handlersWithCounts, ...retentionHandlersWithCounts, ...supportHandlersWithCounts].map(
              (row) => row.id,
            ),
          ),
        );
        monthlyCosts = await fetchHandlerMonthlyCosts(costIds, range);
      } catch (error) {
        console.error('Error loading handler salary costs:', error);
      }

      const withPeriodMetrics = (rows: Handler[], roleField: string): Handler[] =>
        rows.map((row) => {
          const refs = leadRefsByRow.get(rowKey(row.id, roleField));
          const metrics =
            refs && periodInputs ? handlerPeriodMetrics(refs, periodInputs) : emptyHandlerPeriodMetrics();
          return {
            ...row,
            receivedCount: metrics.receivedCount,
            signedInRangeNis: metrics.signedNis,
            contributionNis: metrics.contributionNis,
            applicantsTotal: metrics.applicantsTotal,
            periodCostNis: handlerPeriodCostNis(monthlyCosts.get(row.id) || 0, range),
          };
        });

      return {
        handlers: withPeriodMetrics(handlersWithCounts, 'case_handler_id'),
        retentionHandlers: withPeriodMetrics(retentionHandlersWithCounts, 'retainer_handler_id'),
        supportHandlers: withPeriodMetrics(supportHandlersWithCounts, 'client_support_id'),
        handlerPoolCount,
      };
    } catch (error) {
      console.error('Error fetching handlers:', error);
      throw error;
    }
  };

  const fetchUnassignedLeads = async (): Promise<UnassignedLead[]> => {
    try {
      const unassigned: UnassignedLead[] = [];

      // Fetch new leads in stages >= 60 (exclude inactive: unactivated_at IS NULL, exclude stage 91)
      // We'll filter for unassigned leads client-side to properly check both handler text and case_handler_id
      const { data: newLeads, error: newLeadsError } = await supabase
        .from('leads')
        .select(`
          id,
          lead_number,
          manual_id,
          master_id,
          name,
          stage,
          balance,
          balance_currency,
          proposal_total,
          proposal_currency,
          currency_id,
          category,
          topic,
          category_id,
          handler,
          case_handler_id,
          created_at,
          accounting_currencies!leads_currency_id_fkey (id, name, iso_code),
          misc_category!category_id(
            id,
            name,
            parent_id,
            misc_maincategory!parent_id(id, name)
          )
        `)
        .gte('stage', 60)
        .neq('stage', 91) // Exclude stage 91 (Dropped/Spam/Irrelevant)
        .is('unactivated_at', null); // Only active leads (same as LeadSearchPage)

      if (newLeadsError) {
        console.error('Error fetching new unassigned leads:', newLeadsError);
      } else {
        // Filter unassigned leads first
        const filteredNewLeads = (newLeads || []).filter(lead => {
          const hasHandlerText = !isUnassignedHandlerValue(lead.handler);
          const hasHandlerId = lead.case_handler_id &&
            lead.case_handler_id !== null &&
            lead.case_handler_id !== undefined;
          return !hasHandlerText && !hasHandlerId;
        });

        // Calculate sublead suffixes for new leads (same logic as LeadSearchPage)
        const newSubLeadSuffixMap = new Map<string, number>();
        const newMasterIdsWithSubLeads = new Set<string>();
        const newLeadsWithMaster = filteredNewLeads.filter((l: any) => l.master_id);
        const newMasterIds = Array.from(new Set(newLeadsWithMaster.map((l: any) => l.master_id?.toString()).filter(Boolean)));

        for (const masterId of newMasterIds) {
          const sameMasterLeads = filteredNewLeads.filter((l: any) => l.master_id?.toString() === masterId);
          sameMasterLeads.sort((a: any, b: any) => {
            const aId = typeof a.id === 'string' ? parseInt(a.id) || 0 : (a.id || 0);
            const bId = typeof b.id === 'string' ? parseInt(b.id) || 0 : (b.id || 0);
            return aId - bId;
          });

          if (sameMasterLeads.length > 0) {
            newMasterIdsWithSubLeads.add(masterId);
          }

          sameMasterLeads.forEach((lead: any, index: number) => {
            const leadKey = lead.id?.toString();
            if (leadKey) {
              newSubLeadSuffixMap.set(leadKey, index + 2);
            }
          });
        }

        filteredNewLeads.forEach((lead: any) => {
          // Extract main category only
          let categoryDisplay = 'No Category';
          if (lead.misc_category) {
            const category = lead.misc_category;
            const mainRel = category.misc_maincategory;
            const mainCategory = Array.isArray(mainRel)
              ? mainRel[0]?.name
              : mainRel?.name;
            if (mainCategory) {
              categoryDisplay = mainCategory;
            } else {
              categoryDisplay = category.name || lead.category || 'No Category';
            }
          } else if (lead.category) {
            categoryDisplay = lead.category;
          }

          // Total/value logic (same as CalendarPage): balance first, then proposal_total
          let totalValue = 0;
          let totalCurrency = '₪';
          if (typeof lead.balance === 'number' && lead.balance > 0) {
            totalValue = lead.balance;
            const currencyRecord = lead.accounting_currencies
              ? (Array.isArray(lead.accounting_currencies) ? lead.accounting_currencies[0] : lead.accounting_currencies)
              : null;
            totalCurrency = currencyRecord
              ? (currencyRecord.name || currencyRecord.iso_code || '₪').trim() || '₪'
              : (lead.balance_currency || '₪');
          } else if (typeof lead.proposal_total === 'number' && lead.proposal_total > 0) {
            totalValue = lead.proposal_total;
            totalCurrency = lead.proposal_currency || lead.balance_currency || '₪';
          }

          // Format lead number with sublead handling (same logic as LeadSearchPage)
          let displayLeadNumber: string;
          const anyLead = lead as any;
          if (anyLead.master_id) {
            // It's a sublead - format as master_id/suffix
            if (anyLead.lead_number && String(anyLead.lead_number).includes('/')) {
              displayLeadNumber = anyLead.lead_number;
            } else {
              const leadKey = anyLead.id?.toString();
              const suffix = leadKey ? newSubLeadSuffixMap.get(leadKey) : undefined;
              const masterLead = filteredNewLeads.find((l: any) => l.id === anyLead.master_id);
              const masterLeadNumber = masterLead?.lead_number || anyLead.master_id?.toString() || '';
              displayLeadNumber = suffix ? `${masterLeadNumber}/${suffix}` : `${masterLeadNumber}/2`;
            }
          } else {
            // It's a master lead or standalone lead
            const baseNumber = anyLead.lead_number || anyLead.manual_id || anyLead.id?.toString?.() || '';
            const leadIdStr = anyLead.id?.toString();
            const hasSubLeads = leadIdStr && newMasterIdsWithSubLeads.has(leadIdStr);
            if (hasSubLeads && baseNumber && !baseNumber.includes('/')) {
              displayLeadNumber = `${baseNumber}/1`;
            } else {
              displayLeadNumber = baseNumber;
            }
          }

          unassigned.push({
            id: lead.id,
            name: lead.name || 'Unknown',
            lead_number: displayLeadNumber,
            stage: lead.stage,
            stage_name: getStageName(String(lead.stage)), // Use getStageName like Clients.tsx
            category: categoryDisplay,
            topic: lead.topic || 'N/A',
            total: totalValue,
            currency: totalCurrency,
            isLegacy: false
          });
        });
      }

      // Fetch legacy leads in stages >= 60 with no handler (exclude inactive: status = 0 OR status IS NULL, exclude stage 91)
      const { data: legacyLeads, error: legacyLeadsError } = await supabase
        .from('leads_lead')
        .select(`
          id,
          name,
          master_id,
          stage,
          total,
          total_base,
          currency_id,
          category,
          topic,
          category_id,
          cdate,
          accounting_currencies!leads_lead_currency_id_fkey (id, name, iso_code),
          misc_category!category_id(
            id,
            name,
            parent_id,
            misc_maincategory!parent_id(id, name)
          )
        `)
        .gte('stage', 60)
        .neq('stage', 91) // Exclude stage 91 (Dropped/Spam/Irrelevant)
        .is('case_handler_id', null)
        .or('status.eq.0,status.is.null'); // Only active leads (same as LeadSearchPage)

      if (legacyLeadsError) {
        console.error('Error fetching legacy unassigned leads:', legacyLeadsError);
      } else {
        // Calculate sublead suffixes for legacy leads (same logic as LeadSearchPage)
        const legacySubLeadSuffixMap = new Map<string, number>();
        const legacyMasterIdsWithSubLeads = new Set<string>();
        const legacyLeadsWithMaster = (legacyLeads || []).filter((l: any) => l.master_id);
        const legacyMasterIds = Array.from(new Set(legacyLeadsWithMaster.map((l: any) => l.master_id?.toString()).filter(Boolean)));

        for (const masterId of legacyMasterIds) {
          const sameMasterLeads = (legacyLeads || []).filter((l: any) => l.master_id?.toString() === masterId);
          sameMasterLeads.sort((a: any, b: any) => {
            const aId = typeof a.id === 'string' ? parseInt(a.id) || 0 : (a.id || 0);
            const bId = typeof b.id === 'string' ? parseInt(b.id) || 0 : (b.id || 0);
            return aId - bId;
          });

          if (sameMasterLeads.length > 0) {
            legacyMasterIdsWithSubLeads.add(masterId);
          }

          sameMasterLeads.forEach((lead: any, index: number) => {
            const leadKey = lead.id?.toString();
            if (leadKey) {
              legacySubLeadSuffixMap.set(leadKey, index + 2);
            }
          });
        }

        (legacyLeads || []).forEach((lead: any) => {
          // Extract main category only
          let categoryDisplay = 'No Category';
          if (lead.misc_category) {
            const category = lead.misc_category;
            const mainRel = category.misc_maincategory;
            const mainCategory = Array.isArray(mainRel)
              ? mainRel[0]?.name
              : mainRel?.name;
            if (mainCategory) {
              categoryDisplay = mainCategory;
            } else {
              categoryDisplay = category.name || lead.category || 'No Category';
            }
          } else if (lead.category) {
            categoryDisplay = lead.category;
          }

          // Total/value logic (same as CalendarPage): if currency_id is 1 (NIS), use total_base; otherwise use total
          let totalValue = 0;
          let totalCurrency = '₪';
          const currencyId = lead.currency_id;
          let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
          if (!numericCurrencyId || isNaN(numericCurrencyId)) {
            numericCurrencyId = 1; // Default to NIS
          }
          if (numericCurrencyId === 1) {
            totalValue = parseFloat(lead.total_base || '0') || 0;
          } else {
            totalValue = parseFloat(lead.total || '0') || 0;
          }
          const currencyRecord = lead.accounting_currencies
            ? (Array.isArray(lead.accounting_currencies) ? lead.accounting_currencies[0] : lead.accounting_currencies)
            : null;
          if (currencyRecord) {
            const isoCode = (currencyRecord.iso_code || '').toUpperCase();
            if (isoCode === 'ILS' || isoCode === 'NIS') totalCurrency = '₪';
            else if (isoCode === 'USD') totalCurrency = '$';
            else if (isoCode === 'EUR') totalCurrency = '€';
            else if (isoCode === 'GBP') totalCurrency = '£';
            else totalCurrency = (currencyRecord.name || currencyRecord.iso_code || '₪').trim() || '₪';
          } else if (lead.currency_id) {
            const cid = Number(lead.currency_id);
            if (cid === 1) totalCurrency = '₪';
            else if (cid === 2) totalCurrency = '€';
            else if (cid === 3) totalCurrency = '$';
            else if (cid === 4) totalCurrency = '£';
          }

          // Format lead number with sublead handling (same logic as LeadSearchPage)
          let displayLeadNumber: string;
          const legacyLeadAny = lead;
          const masterId = legacyLeadAny.master_id;
          const leadId = String(lead.id);

          if (masterId && String(masterId).trim() !== '') {
            // It's a sublead - format as masterId/suffix
            const leadKey = lead.id?.toString();
            const suffix = leadKey ? legacySubLeadSuffixMap.get(leadKey) : undefined;
            if (suffix !== undefined) {
              displayLeadNumber = `${masterId}/${suffix}`;
            } else {
              displayLeadNumber = `${masterId}/?`;
            }
          } else {
            // It's a master lead or standalone lead
            const leadIdStr = lead.id?.toString();
            const hasSubLeads = leadIdStr && legacyMasterIdsWithSubLeads.has(leadIdStr);
            displayLeadNumber = hasSubLeads ? `${leadId}/1` : leadId;
          }

          // Add "C" prefix for legacy leads with stage "100" (Success) - same as LeadSearchPage
          if (lead.stage === 100 || lead.stage === '100') {
            displayLeadNumber = `C${displayLeadNumber}`;
          }

          unassigned.push({
            id: `legacy_${lead.id}`,
            name: lead.name || 'Unknown',
            lead_number: displayLeadNumber,
            stage: lead.stage,
            stage_name: getStageName(String(lead.stage)), // Use getStageName like Clients.tsx
            category: categoryDisplay,
            topic: lead.topic || 'N/A',
            total: totalValue,
            currency: totalCurrency,
            isLegacy: true,
            cdate: lead.cdate
          });
        });
      }

      // Fetch applicants count for all leads (batch fetch for efficiency)
      const newLeadIds = unassigned.filter(lead => !lead.isLegacy).map(lead => lead.id);
      const legacyLeadIds = unassigned.filter(lead => lead.isLegacy).map(lead => {
        const id = typeof lead.id === 'string' && lead.id.startsWith('legacy_')
          ? lead.id.replace('legacy_', '')
          : lead.id;
        return typeof id === 'string' ? parseInt(id) : id;
      }).filter((id): id is number => typeof id === 'number');

      // Batch fetch contacts for new leads
      const newLeadsContactsMap = new Map<string | number, number>();
      if (newLeadIds.length > 0) {
        const { data: newContactsData, error: newContactsError } = await supabase
          .from('contacts')
          .select('lead_id')
          .in('lead_id', newLeadIds);

        if (!newContactsError && newContactsData) {
          newContactsData.forEach(contact => {
            if (contact.lead_id) {
              newLeadsContactsMap.set(contact.lead_id, (newLeadsContactsMap.get(contact.lead_id) || 0) + 1);
            }
          });
        }
      }

      // Batch fetch contacts for legacy leads via lead_leadcontact
      const legacyLeadsContactsMap = new Map<number, number>();
      if (legacyLeadIds.length > 0) {
        const { data: leadContactsData, error: leadContactsError } = await supabase
          .from('lead_leadcontact')
          .select('lead_id')
          .in('lead_id', legacyLeadIds);

        if (!leadContactsError && leadContactsData) {
          leadContactsData.forEach(lc => {
            const leadId = typeof lc.lead_id === 'number' ? lc.lead_id : parseInt(String(lc.lead_id));
            if (!isNaN(leadId)) {
              legacyLeadsContactsMap.set(leadId, (legacyLeadsContactsMap.get(leadId) || 0) + 1);
            }
          });
        }
      }

      // Fetch signed dates from leads_leadstage (stage 60 = Client signed agreement)
      // Use the date column from leads_leadstage. Fallback: if no stage 60, use date of latest stage record.
      const newLeadsSignedDatesMap = new Map<string | number, string>();
      if (newLeadIds.length > 0) {
        const { data: newSignedStages, error: newSignedStagesError } = await supabase
          .from('leads_leadstage')
          .select('newlead_id, date')
          .eq('stage', 60)
          .in('newlead_id', newLeadIds);

        if (!newSignedStagesError && newSignedStages) {
          newSignedStages.forEach(stage => {
            if (stage.newlead_id && stage.date) {
              const signedDate = stage.date;
              const existingDate = newLeadsSignedDatesMap.get(stage.newlead_id);
              if (!existingDate || new Date(signedDate) > new Date(existingDate)) {
                newLeadsSignedDatesMap.set(stage.newlead_id, signedDate);
              }
            }
          });
        }

        // Fallback: for leads without stage 60, use date of latest stage record
        const missingNewLeadIds = newLeadIds.filter(id => !newLeadsSignedDatesMap.has(id));
        if (missingNewLeadIds.length > 0) {
          const { data: allNewStages } = await supabase
            .from('leads_leadstage')
            .select('newlead_id, date, cdate')
            .in('newlead_id', missingNewLeadIds);

          (allNewStages || []).forEach(stage => {
            if (stage.newlead_id) {
              const recordDate = stage.date || stage.cdate;
              if (recordDate) {
                const existingDate = newLeadsSignedDatesMap.get(stage.newlead_id);
                if (!existingDate || new Date(recordDate) > new Date(existingDate)) {
                  newLeadsSignedDatesMap.set(stage.newlead_id, recordDate);
                }
              }
            }
          });
        }
      }

      // Fetch signed dates for legacy leads from leads_leadstage (stage 60 = Client signed agreement)
      // Use the date column. Fallback: if no stage 60, use date of latest stage record.
      const legacyLeadsSignedDatesMap = new Map<number, string>();
      if (legacyLeadIds.length > 0) {
        const { data: legacySignedStages, error: legacySignedStagesError } = await supabase
          .from('leads_leadstage')
          .select('lead_id, date')
          .eq('stage', 60)
          .in('lead_id', legacyLeadIds);

        if (!legacySignedStagesError && legacySignedStages) {
          legacySignedStages.forEach(stage => {
            if (stage.lead_id && stage.date) {
              const leadId = typeof stage.lead_id === 'number' ? stage.lead_id : parseInt(String(stage.lead_id));
              if (!isNaN(leadId)) {
                const signedDate = stage.date;
                const existingDate = legacyLeadsSignedDatesMap.get(leadId);
                if (!existingDate || new Date(signedDate) > new Date(existingDate)) {
                  legacyLeadsSignedDatesMap.set(leadId, signedDate);
                }
              }
            }
          });
        }

        // Fallback: for leads without stage 60, use date of latest stage record
        const missingLegacyLeadIds = legacyLeadIds.filter(id => !legacyLeadsSignedDatesMap.has(id));
        if (missingLegacyLeadIds.length > 0) {
          const { data: allLegacyStages } = await supabase
            .from('leads_leadstage')
            .select('lead_id, date, cdate')
            .in('lead_id', missingLegacyLeadIds);

          (allLegacyStages || []).forEach(stage => {
            if (stage.lead_id) {
              const leadId = typeof stage.lead_id === 'number' ? stage.lead_id : parseInt(String(stage.lead_id));
              if (!isNaN(leadId)) {
                const recordDate = stage.date || stage.cdate;
                if (recordDate) {
                  const existingDate = legacyLeadsSignedDatesMap.get(leadId);
                  if (!existingDate || new Date(recordDate) > new Date(existingDate)) {
                    legacyLeadsSignedDatesMap.set(leadId, recordDate);
                  }
                }
              }
            }
          });
        }
      }

      // Map applicants count and signed dates to each lead
      const leadsWithApplicants = unassigned.map(lead => {
        let applicantsCount = 0;
        let signedDate: string | undefined;

        if (!lead.isLegacy) {
          applicantsCount = newLeadsContactsMap.get(lead.id) || 0;
          signedDate = newLeadsSignedDatesMap.get(lead.id) ?? newLeadsSignedDatesMap.get(String(lead.id));
          // Fallback: if no leads_leadstage records, use created_at from leads table
          if (!signedDate && lead.created_at) {
            signedDate = lead.created_at;
          }
        } else {
          const legacyId = typeof lead.id === 'string' && lead.id.startsWith('legacy_')
            ? parseInt(lead.id.replace('legacy_', ''))
            : (typeof lead.id === 'number' ? lead.id : parseInt(String(lead.id)));
          if (!isNaN(legacyId)) {
            applicantsCount = legacyLeadsContactsMap.get(legacyId) || 0;
            signedDate = legacyLeadsSignedDatesMap.get(legacyId) ?? legacyLeadsSignedDatesMap.get(Number(legacyId));
            // Fallback: if no leads_leadstage records, use cdate from leads_lead table
            if (!signedDate && lead.cdate) {
              signedDate = lead.cdate;
            }
          }
        }

        return {
          ...lead,
          applicantsCount,
          signed_date: signedDate
        };
      });

      return leadsWithApplicants;
    } catch (error) {
      console.error('Error fetching unassigned leads:', error);
      throw error;
    }
  };

  const fetchNextPayments = async (): Promise<NextPayment[]> => {
    try {
      const payments: NextPayment[] = [];

      // Get all unassigned lead IDs (both new and legacy)
      const unassignedNewLeadIds: string[] = [];
      const unassignedLegacyLeadIds: number[] = [];

      // Fetch new leads with no handler (exclude inactive: unactivated_at IS NULL, exclude stage 91)
      const { data: newLeads } = await supabase
        .from('leads')
        .select('id, name, lead_number, handler, case_handler_id')
        .gte('stage', 60)
        .neq('stage', 91) // Exclude stage 91 (Dropped/Spam/Irrelevant)
        .is('unactivated_at', null) // Only active leads
        .or('handler.is.null,handler.eq.---,handler.eq.--,handler.eq.,handler.eq.Not assigned,handler.eq.not_assigned,case_handler_id.is.null');

      (newLeads || []).forEach(lead => {
        const hasHandler = !isUnassignedHandlerValue(lead.handler);
        const hasHandlerId = lead.case_handler_id && lead.case_handler_id !== null;

        if (!hasHandler && !hasHandlerId) {
          unassignedNewLeadIds.push(lead.id);
        }
      });

      // Fetch legacy leads with no handler (exclude inactive: status = 0 OR status IS NULL, exclude stage 91)
      const { data: legacyLeads } = await supabase
        .from('leads_lead')
        .select('id, name')
        .gte('stage', 60)
        .neq('stage', 91) // Exclude stage 91 (Dropped/Spam/Irrelevant)
        .is('case_handler_id', null)
        .or('status.eq.0,status.is.null'); // Only active leads

      (legacyLeads || []).forEach(lead => {
        unassignedLegacyLeadIds.push(lead.id);
      });

      // Fetch next payments for new leads (only future dates)
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayStr = today.toISOString().split('T')[0];

      if (unassignedNewLeadIds.length > 0) {
        const { data: newPayments, error: newPaymentsError } = await supabase
          .from('payment_plans')
          .select('lead_id, due_date, value, currency')
          .in('lead_id', unassignedNewLeadIds)
          .is('cancel_date', null)
          .is('paid', false)
          .not('due_date', 'is', null)
          .gte('due_date', todayStr) // Only future dates
          .order('due_date', { ascending: true });

        if (!newPaymentsError && newPayments) {
          // Fetch leads with category information
          const { data: leadsWithCategory } = await supabase
            .from('leads')
            .select(`
              id,
              category,
              category_id,
              misc_category!category_id(
                id,
                name,
                parent_id,
                misc_maincategory!parent_id(id, name)
              )
            `)
            .in('id', unassignedNewLeadIds);

          // Fetch contacts for new leads (use lead_leadcontact to get main contact)
          const contactsByLead = new Map<string, string>();
          const { data: leadContacts, error: leadContactsError } = await supabase
            .from('lead_leadcontact')
            .select('newlead_id, main, leads_contact:contact_id(name)')
            .eq('main', 'true')
            .in('newlead_id', unassignedNewLeadIds);

          if (!leadContactsError && leadContacts) {
            leadContacts.forEach((entry: any) => {
              const leadId = entry.newlead_id?.toString();
              const contactName = entry.leads_contact?.name;
              if (leadId && contactName) {
                contactsByLead.set(leadId, contactName);
              }
            });
          }

          // Fallback: if no main contact found, fetch from contacts table
          if (contactsByLead.size === 0) {
            const { data: contacts, error: contactsError } = await supabase
              .from('contacts')
              .select('id, name, lead_id')
              .in('lead_id', unassignedNewLeadIds)
              .eq('is_persecuted', false);

            if (!contactsError && contacts) {
              contacts.forEach((contact: any) => {
                if (contact.lead_id && contact.name) {
                  if (!contactsByLead.has(contact.lead_id)) {
                    contactsByLead.set(contact.lead_id, contact.name);
                  }
                }
              });
            }
          }

          // Get unique leads with their next payment (filter out past dates)
          const leadPaymentMap = new Map<string, NextPayment>();
          newPayments.forEach(payment => {
            const leadId = payment.lead_id;
            // Double-check that due_date is in the future
            if (payment.due_date) {
              const dueDate = new Date(payment.due_date);
              if (dueDate < today) {
                return; // Skip past dates
              }
            }
            if (!leadPaymentMap.has(leadId)) {
              const lead = leadsWithCategory?.find(l => l.id === leadId);

              // Format category display (same pattern as unassigned leads)
              let categoryDisplay = lead?.category || 'No Category';
              if (lead?.misc_category) {
                const category = lead.misc_category;
                const mainRel = category.misc_maincategory;
                const mainCategory = Array.isArray(mainRel)
                  ? mainRel[0]?.name
                  : mainRel?.name;
                if (mainCategory) {
                  categoryDisplay = `${category.name} (${mainCategory})`;
                } else {
                  categoryDisplay = category.name || lead.category || 'No Category';
                }
              }

              const contactName = contactsByLead.get(leadId) || 'No Contact';

              leadPaymentMap.set(leadId, {
                lead_id: leadId,
                contact_name: contactName,
                category: categoryDisplay,
                due_date: payment.due_date,
                value: payment.value || 0,
                currency: payment.currency || 'NIS',
                isLegacy: false
              });
            }
          });
          payments.push(...Array.from(leadPaymentMap.values()));
        }
      }

      // Fetch next payments for legacy leads (only future dates)
      if (unassignedLegacyLeadIds.length > 0) {
        const { data: legacyPayments, error: legacyPaymentsError } = await supabase
          .from('finances_paymentplanrow')
          .select(`
            lead_id,
            client_id,
            date,
            due_date,
            value,
            currency_id,
            accounting_currencies!finances_paymentplanrow_currency_id_fkey(name, iso_code)
          `)
          .in('lead_id', unassignedLegacyLeadIds)
          .is('cancel_date', null)
          .is('actual_date', null)
          .not('date', 'is', null)
          .gte('date', todayStr) // Only future dates (using date field for legacy)
          .order('date', { ascending: true });

        if (!legacyPaymentsError && legacyPayments) {
          // Fetch leads with category information
          const { data: leadsWithCategory } = await supabase
            .from('leads_lead')
            .select(`
              id,
              category,
              category_id,
              misc_category!category_id(
                id,
                name,
                parent_id,
                misc_maincategory!parent_id(id, name)
              )
            `)
            .in('id', unassignedLegacyLeadIds);

          // Fetch contacts for legacy leads (client_id in finances_paymentplanrow is contact_id)
          const contactIds = Array.from(new Set(legacyPayments.map(p => p.client_id).filter(Boolean))).map(id => Number(id)).filter(id => !Number.isNaN(id));
          const contactMap = new Map<number, string>();
          if (contactIds.length > 0) {
            const { data: contacts, error: contactsError } = await supabase
              .from('leads_contact')
              .select('id, name')
              .in('id', contactIds);

            if (!contactsError && contacts) {
              contacts.forEach((contact: any) => {
                if (contact.id && contact.name) {
                  contactMap.set(Number(contact.id), contact.name);
                }
              });
            }
          }

          // Get unique leads with their next payment (filter out past dates)
          const leadPaymentMap = new Map<number, NextPayment>();
          legacyPayments.forEach(payment => {
            const leadId = payment.lead_id;
            // Use due_date if available, otherwise use date field
            const paymentDate = payment.due_date || payment.date;
            if (paymentDate) {
              const dueDate = new Date(paymentDate);
              if (dueDate < today) {
                return; // Skip past dates
              }
            }
            if (!leadPaymentMap.has(leadId)) {
              const lead = leadsWithCategory?.find(l => l.id === leadId);

              // Format category display (same pattern as unassigned leads)
              let categoryDisplay = lead?.category || 'No Category';
              if (lead?.misc_category) {
                const category = lead.misc_category;
                const mainRel = category.misc_maincategory;
                const mainCategory = Array.isArray(mainRel)
                  ? mainRel[0]?.name
                  : mainRel?.name;
                if (mainCategory) {
                  categoryDisplay = `${category.name} (${mainCategory})`;
                } else {
                  categoryDisplay = category.name || lead.category || 'No Category';
                }
              }

              // Get contact name from client_id
              const contactId = payment.client_id ? Number(payment.client_id) : null;
              const contactName = contactId && !Number.isNaN(contactId) ? contactMap.get(contactId) : null;

              const currency = (payment.accounting_currencies as any)?.iso_code || 'NIS';
              leadPaymentMap.set(leadId, {
                lead_id: `legacy_${leadId}`,
                contact_name: contactName || 'No Contact',
                category: categoryDisplay,
                date: payment.date,
                due_date: payment.due_date || payment.date,
                value: payment.value || 0,
                currency_id: payment.currency_id,
                currency: currency,
                isLegacy: true
              });
            }
          });
          payments.push(...Array.from(leadPaymentMap.values()));
        }
      }

      // Sort by due date
      payments.sort((a, b) => {
        const dateA = new Date(a.due_date || a.date || '').getTime();
        const dateB = new Date(b.due_date || b.date || '').getTime();
        return dateA - dateB;
      });

      return payments;
    } catch (error) {
      console.error('Error fetching next payments:', error);
      throw error;
    }
  };

  const assignHandler = async (leadId: string | number, handlerId: number) => {
    setAssigningLeadId(leadId);
    try {
      const handler = handlers.find(h => h.id === handlerId);
      if (!handler) {
        toast.error('Handler not found');
        return;
      }

      const handlerName = handler.display_name || handler.official_name || '';
      const isLegacy = typeof leadId === 'string' && leadId.startsWith('legacy_');

      if (isLegacy) {
        // Update legacy lead
        const legacyId = parseInt(leadId.toString().replace('legacy_', ''));
        const { error } = await supabase
          .from('leads_lead')
          .update({ case_handler_id: handlerId })
          .eq('id', legacyId);

        if (error) throw error;
      } else {
        // Update new lead
        const { error } = await supabase
          .from('leads')
          .update({
            handler: handlerName,
            case_handler_id: handlerId
          })
          .eq('id', leadId);

        if (error) throw error;
      }

      await tryAdvanceClientSignedToHandlerSet({ leadId, isLegacy });

      toast.success(`Handler ${handlerName} assigned successfully!`);

      removeAssignedLeadsFromState([leadId]);
    } catch (error) {
      console.error('Error assigning handler:', error);
      toast.error('Failed to assign handler');
    } finally {
      setAssigningLeadId(null);
      setSelectedHandlerId(null);
    }
  };

  // Helper function to build client route (similar to CalendarPage.tsx)
  const buildClientRoute = (lead: UnassignedLead): string => {
    if (!lead) return '/clients';

    // For legacy leads
    if (lead.isLegacy) {
      const legacyId = typeof lead.id === 'string' && lead.id.startsWith('legacy_')
        ? lead.id.replace('legacy_', '')
        : lead.id;
      const isSubLead = lead.lead_number && lead.lead_number.includes('/');

      if (isSubLead) {
        // Legacy sublead: use numeric ID in path, formatted lead_number in query
        return `/clients/${encodeURIComponent(legacyId)}?lead=${encodeURIComponent(lead.lead_number || '')}`;
      } else {
        // Legacy master lead: use numeric ID
        return `/clients/${encodeURIComponent(legacyId)}`;
      }
    }
    // For new leads
    else if (lead.lead_number) {
      const isSubLead = lead.lead_number.includes('/');
      if (isSubLead) {
        // Sublead: extract base from lead_number
        const baseLeadNumber = lead.lead_number.split('/')[0];
        return `/clients/${encodeURIComponent(baseLeadNumber)}?lead=${encodeURIComponent(lead.lead_number)}`;
      } else {
        // Regular new lead: use lead_number
        return `/clients/${encodeURIComponent(lead.lead_number)}`;
      }
    }

    // Fallback: use id if lead_number is not available
    return `/clients/${encodeURIComponent(lead.id)}`;
  };

  const handleViewClient = (lead: UnassignedLead, event?: React.MouseEvent) => {
    const isNewTab = event?.metaKey || event?.ctrlKey;
    const navigationUrl = buildClientRoute(lead);

    if (isNewTab) {
      // Open in new tab
      window.open(navigationUrl, '_blank');
      return;
    }

    // Normal navigation in same tab
    navigate(navigationUrl);
  };

  const formatCurrency = (value: number, currency: string = 'NIS') => {
    // Normalize currency to ISO code (same as CalendarPage)
    let normalizedCurrency = (currency || 'NIS').trim();
    if (normalizedCurrency === '₪' || normalizedCurrency === 'NIS' || normalizedCurrency === 'nis' || normalizedCurrency === 'ILS') {
      normalizedCurrency = 'ILS';
    } else if (normalizedCurrency === '$' || normalizedCurrency === 'USD') {
      normalizedCurrency = 'USD';
    } else if (normalizedCurrency === '€' || normalizedCurrency === 'EUR') {
      normalizedCurrency = 'EUR';
    } else if (normalizedCurrency === '£' || normalizedCurrency === 'GBP') {
      normalizedCurrency = 'GBP';
    } else if (normalizedCurrency.length !== 3) {
      normalizedCurrency = 'ILS';
    }

    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: normalizedCurrency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
      }).format(value);
    } catch (error) {
      // Fallback if currency code is still invalid
      return `${normalizedCurrency} ${value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
    }
  };

  /** Says what the contribution colour is judged against, including when there is no salary to use. */
  const contributionCostTitle = (handler: Handler) => {
    const cost = handler.periodCostNis || 0;
    if (!(cost > 0)) return 'No salary on file for this period, so nothing to compare the contribution with';
    const target = handlerContributionTargetNis(cost);
    return `Needs ${formatCurrency(target, 'NIS')} to be green: ${formatCurrency(cost, 'NIS')} of gross salary for this period with ${Math.round(
      CONTRIBUTION_TARGET_MARKUP * 100,
    )}% on top`;
  };

  /** Cost as a share of contribution, beside the contribution it is a share of. */
  const renderCostShareBadge = (handler: Handler) => {
    const pct = handlerCostSharePct(handler);
    if (pct == null) return null;
    return (
      <span
        className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
          METRIC_TONE_BADGE_CLASS[costSharePctTone(pct)]
        }`}
        title={`${formatCurrency(handler.periodCostNis || 0, 'NIS')} of gross salary is ${pct}% of this contribution. Up to ${COST_SHARE_TARGET_PCT}% is on target, up to ${COST_SHARE_WATCH_CEILING_PCT}% a warning.`}
      >
        {pct}%
      </span>
    );
  };

  const renderStageBadge = (stage: number | string | null | undefined, stageName?: string) => {
    const stageStr = String(stage ?? '');
    const name = stageName || getStageName(stageStr) || stageStr || 'No Stage';
    const soft = getSoftStageBadgeStyle(getStageColour(stageStr), stageStr);
    return (
      <span
        className="inline-flex max-w-[11rem] truncate rounded-full px-2.5 py-1 text-xs font-semibold"
        style={{ backgroundColor: soft.backgroundColor, color: soft.color }}
        title={name}
      >
        {name}
      </span>
    );
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  };

  // Helper function to toggle category selection
  const toggleCategorySelection = (category: string) => {
    const currentCategories = selectedCategories || [];
    if (currentCategories.includes(category)) {
      setSelectedCategories(currentCategories.filter(c => c !== category));
    } else {
      setSelectedCategories([...currentCategories, category]);
    }
  };

  // Helper function to toggle stage selection
  const toggleStageSelection = (stageId: number) => {
    const currentStages = selectedStages || [];
    if (currentStages.includes(stageId)) {
      setSelectedStages(currentStages.filter(s => s !== stageId));
    } else {
      setSelectedStages([...currentStages, stageId]);
    }
  };

  // Get unique categories and stages for filters
  const uniqueCategories = Array.from(new Set(unassignedLeads.map(lead => lead.category).filter((cat): cat is string => Boolean(cat)))).sort();
  const uniqueStages = Array.from(new Set(unassignedLeads.map(lead => {
    const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
    return isNaN(stageId) ? null : stageId;
  }).filter((id): id is number => id !== null))).sort((a, b) => a - b);

  // Filter categories and stages based on search
  const filteredCategories = uniqueCategories.filter((cat): cat is string =>
    cat !== undefined && cat !== null && cat.toLowerCase().includes(categorySearch.toLowerCase())
  );

  const filteredStages = uniqueStages.filter(stageId => {
    const stageName = getStageName(String(stageId));
    return stageName.toLowerCase().includes(stageSearch.toLowerCase()) ||
      String(stageId).includes(stageSearch);
  });

  const handlerOpenCases = (handler: Handler) =>
    (handler.newCasesCount || 0) + (handler.activeCasesCount || 0) + (handler.nonActiveCount || 0);

  const isActiveHandler = (handler: Handler) => handler.is_active !== false;
  /** Employees still on staff, which is who every assignment list may offer. */
  const activeHandlers = handlers.filter(isActiveHandler);

  const handlersWithCases = activeHandlers.filter((handler) => handlerOpenCases(handler) > 0);
  const retentionHandlersWithCases = retentionHandlers
    .filter(isActiveHandler)
    .filter((handler) => handlerOpenCases(handler) > 0);
  /** Leavers who still hold cases, listed under the search bar's Inactive tab. */
  const inactiveHandlersWithCases = handlers
    .filter((handler) => !isActiveHandler(handler))
    .filter((handler) => handlerOpenCases(handler) > 0);
  const inactiveRetentionHandlersWithCases = retentionHandlers
    .filter((handler) => !isActiveHandler(handler))
    .filter((handler) => handlerOpenCases(handler) > 0);
  const supportHandlersWithCases = supportHandlers
    .filter(isActiveHandler)
    .filter((handler) => handlerOpenCases(handler) > 0);
  const inactiveSupportHandlersWithCases = supportHandlers
    .filter((handler) => !isActiveHandler(handler))
    .filter((handler) => handlerOpenCases(handler) > 0);

  const sortHandlerList = (
    list: Handler[],
    column: HandlerSortColumn | null,
    direction: 'asc' | 'desc',
  ) => {
    if (!column) return list;
    return [...list].sort((a, b) => {
      let valueA = 0;
      let valueB = 0;
      switch (column) {
        case 'due':
          valueA = a.dueAmount || 0;
          valueB = b.dueAmount || 0;
          break;
        case 'signed':
          valueA = a.signedInRangeNis || 0;
          valueB = b.signedInRangeNis || 0;
          break;
        case 'contribution':
          valueA = a.contributionNis || 0;
          valueB = b.contributionNis || 0;
          break;
        case 'received':
          valueA = a.receivedCount || 0;
          valueB = b.receivedCount || 0;
          break;
        case 'applicants':
          valueA = a.applicantsTotal || 0;
          valueB = b.applicantsTotal || 0;
          break;
        case 'newCases':
          valueA = a.newCasesCount;
          valueB = b.newCasesCount;
          break;
        case 'activeCases':
          valueA = a.activeCasesCount;
          valueB = b.activeCasesCount;
          break;
        case 'nonActive':
          valueA = a.nonActiveCount || 0;
          valueB = b.nonActiveCount || 0;
          break;
        case 'inProcess':
          valueA = a.inProcessCount || 0;
          valueB = b.inProcessCount || 0;
          break;
        case 'applicationsSent':
          valueA = a.applicationsSentCount || 0;
          valueB = b.applicationsSentCount || 0;
          break;
        case 'totalCases':
          valueA = handlerOpenCases(a);
          valueB = handlerOpenCases(b);
          break;
        case 'closedCases':
          valueA = a.closedCasesCount || 0;
          valueB = b.closedCasesCount || 0;
          break;
        default:
          return 0;
      }
      return direction === 'asc' ? valueA - valueB : valueB - valueA;
    });
  };

  const matchesPageHandlerFilter = (handler: Handler) => {
    if (selectedDepartment && handler.department !== selectedDepartment) return false;
    if (!pageEmployeeSearchQuery.trim()) return true;
    const query = pageEmployeeSearchQuery.toLowerCase();
    return handler.display_name.toLowerCase().includes(query) ||
      Boolean(handler.department && handler.department.toLowerCase().includes(query));
  };

  // Get unique departments from handlers who have cases
  const uniqueDepartments = Array.from(new Set([
    ...handlersWithCases.map(h => h.department),
    ...retentionHandlersWithCases.map(h => h.department),
    // So the filter still works on the Inactive tab, where a department may have only leavers.
    ...inactiveHandlersWithCases.map(h => h.department),
    ...inactiveRetentionHandlersWithCases.map(h => h.department),
    ...supportHandlersWithCases.map(h => h.department),
    ...inactiveSupportHandlersWithCases.map(h => h.department),
  ].filter(Boolean))).sort();

  /** Which employees the search bar looks through: those on staff, or the leavers. */
  const searchedHandlers =
    employeeStateTab === 'inactive' ? inactiveHandlersWithCases : handlersWithCases;
  const searchedRetentionHandlers =
    employeeStateTab === 'inactive' ? inactiveRetentionHandlersWithCases : retentionHandlersWithCases;
  const searchedSupportHandlers =
    employeeStateTab === 'inactive' ? inactiveSupportHandlersWithCases : supportHandlersWithCases;

  const filteredHandlersForPage = sortHandlerList(
    searchedHandlers.filter(matchesPageHandlerFilter),
    sortColumn,
    sortDirection,
  );

  const filteredRetentionHandlersForPage = sortHandlerList(
    searchedRetentionHandlers.filter(matchesPageHandlerFilter),
    retentionSortColumn,
    retentionSortDirection,
  );

  const filteredSupportHandlersForPage = sortHandlerList(
    searchedSupportHandlers.filter(matchesPageHandlerFilter),
    supportSortColumn,
    supportSortDirection,
  );

  /**
   * The names the search bar offers, which are the rows it can actually narrow to — so a name in
   * the list never leads to an empty page. Typing narrows the list; clicking a name searches it.
   */
  const employeeSearchOptions = (() => {
    const pool =
      activeTab === 'retention'
        ? searchedRetentionHandlers
        : activeTab === 'client_support'
          ? searchedSupportHandlers
          : searchedHandlers;
    const query = pageEmployeeSearchQuery.trim().toLowerCase();
    const scoped = selectedDepartment
      ? pool.filter((handler) => handler.department === selectedDepartment)
      : pool;
    const matching = query
      ? scoped.filter(
          (handler) =>
            handler.display_name.toLowerCase().includes(query) ||
            Boolean(handler.department && handler.department.toLowerCase().includes(query)),
        )
      : scoped;
    return [...matching].sort((a, b) => a.display_name.localeCompare(b.display_name));
  })();

  const handleSort = (column: HandlerSortColumn) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  };

  const handleRetentionSort = (column: HandlerSortColumn) => {
    if (retentionSortColumn === column) {
      setRetentionSortDirection(retentionSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setRetentionSortColumn(column);
      setRetentionSortDirection('asc');
    }
  };

  const handleSupportSort = (column: HandlerSortColumn) => {
    if (supportSortColumn === column) {
      setSupportSortDirection(supportSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSupportSortColumn(column);
      setSupportSortDirection('asc');
    }
  };

  const applySupportTeamSort = (column: HandlerSortColumn) => {
    if (supportSortColumn === column) {
      setSupportSortDirection(supportSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSupportSortColumn(column);
      setSupportSortDirection('desc');
    }
  };

  const applyHandlerTeamSort = (column: HandlerSortColumn) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('desc');
    }
  };

  const applyRetentionTeamSort = (column: HandlerSortColumn) => {
    if (retentionSortColumn === column) {
      setRetentionSortDirection(retentionSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setRetentionSortColumn(column);
      setRetentionSortDirection('desc');
    }
  };

  /**
   * The employee table, shared by the handler, retention and client support tabs. They show the
   * same figures about the same cases, so they are one table with its own sort state each.
   */
  const renderHandlerRowsTable = (params: {
    rows: Handler[];
    sortColumn: HandlerSortColumn | null;
    sortDirection: 'asc' | 'desc';
    onSort: (column: HandlerSortColumn) => void;
    onRowClick?: (handler: Handler) => void;
  }) => {
    const { rows, sortColumn: column, sortDirection: direction, onSort, onRowClick } = params;
    const sortArrow = (key: HandlerSortColumn) =>
      column === key ? <span className="ml-1">{direction === 'asc' ? '▲' : '▼'}</span> : null;
    const sortableHeader = (key: HandlerSortColumn, label: string, title?: string, muted = false) => (
      <th
        className={`cursor-pointer select-none px-2 py-3 text-left font-semibold ${muted ? '!text-gray-400' : ''}`}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          onSort(key);
        }}
      >
        {label} {sortArrow(key)}
      </th>
    );

    return (
      <div className={PIPELINE_TABLE_SHELL}>
        <table className={PIPELINE_TABLE_CLASS}>
          <thead className={PIPELINE_THEAD_CLASS}>
            <tr>
              <th className="px-2 py-3 text-left font-semibold">Employee</th>
              <th className="px-2 py-3 text-left font-semibold">Department</th>
              {sortableHeader('due', 'Due')}
              {sortableHeader(
                'signed',
                'Signed',
                'Value of the cases they hold that were signed in the period',
              )}
              {sortableHeader(
                'contribution',
                'Contribution',
                'Handler pool: due in the period, normalised, at handler % of the Handlers department share. Green once it clears their gross salary for the period plus 40%. The pill is that salary as a share of this contribution.',
              )}
              {sortableHeader(
                'received',
                'Received',
                `Cases that reached Handler Set between ${periodFrom} and ${periodTo}`,
              )}
              {sortableHeader(
                'applicants',
                'Applicants',
                'Applicants across every case they currently hold',
              )}
              {sortableHeader('newCases', 'New Cases')}
              {sortableHeader('activeCases', 'Active Cases')}
              {sortableHeader('nonActive', 'Non-active')}
              {sortableHeader('totalCases', 'Total Cases')}
              {sortableHeader('closedCases', 'Closed Cases', undefined, true)}
            </tr>
          </thead>
          <tbody>
            {rows.map((handler) => (
              <tr
                key={handler.id}
                className={pipelineRowClassName()}
                onClick={onRowClick ? () => onRowClick(handler) : undefined}
              >
                <td className="px-2 py-3.5">
                  <div className="flex items-center gap-3">
                    <EmployeeAvatar employeeId={handler.id} size="md" />
                    <span className="font-semibold text-gray-900">{handler.display_name}</span>
                  </div>
                </td>
                <td className="px-2 py-3.5 text-sm text-gray-700">{handler.department || 'Unknown'}</td>
                <td className="px-2 py-3.5 text-sm font-semibold text-gray-900">
                  {formatCurrency(handler.dueAmount || 0, 'NIS')}
                </td>
                <td className="px-2 py-3.5 text-sm text-gray-400">
                  {formatCurrency(handler.signedInRangeNis || 0, 'NIS')}
                </td>
                <td className="px-2 py-3.5 text-sm" title={contributionCostTitle(handler)}>
                  {(() => {
                    const tone = contributionTone(
                      handler.contributionNis || 0,
                      handler.periodCostNis || 0,
                    );
                    return (
                      <div className="flex items-center gap-2">
                        <span className={`font-semibold ${METRIC_TONE_CLASS[tone]}`}>
                          {formatCurrency(handler.contributionNis || 0, 'NIS')}
                        </span>
                        {renderCostShareBadge(handler)}
                      </div>
                    );
                  })()}
                </td>
                <td
                  className={`px-2 py-3.5 text-sm font-semibold ${
                    METRIC_TONE_CLASS[receivedCountTone(handler.receivedCount || 0)]
                  }`}
                  title={`${RECEIVED_TARGET} or more is on target, ${RECEIVED_WATCH_FLOOR}–${RECEIVED_TARGET - 1} is short of it`}
                >
                  {handler.receivedCount || 0}
                </td>
                <td className="px-2 py-3.5 text-sm text-gray-900">{handler.applicantsTotal || 0}</td>
                <td className="px-2 py-3.5 text-sm text-gray-900">{handler.newCasesCount}</td>
                <td className="px-2 py-3.5 text-sm text-gray-900">{handler.activeCasesCount}</td>
                <td className="px-2 py-3.5 text-sm text-gray-900">{handler.nonActiveCount || 0}</td>
                <td className="px-2 py-3.5 text-sm font-semibold text-gray-900">
                  {handlerOpenCases(handler)}
                </td>
                <td className="px-2 py-3.5 text-sm font-semibold text-gray-400">
                  {handler.closedCasesCount || 0}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderTeamSummary = (
    list: Handler[],
    variant: 'handlers' | 'retention' | 'client_support',
    currentSort: HandlerSortColumn | null,
    onSort: (column: HandlerSortColumn) => void,
  ) => {
    const summary = summarizeHandlerTeam(list);
    const filteredView = Boolean(selectedDepartment || pageEmployeeSearchQuery.trim());
    const cards: Array<{
      key: string;
      value: React.ReactNode;
      label: string;
      hint: string;
      icon: typeof UserGroupIcon;
      gradient: string;
      sort: HandlerSortColumn | null;
    }> = [
      {
        key: 'handlers',
        value: summary.teamSize,
        label:
          variant === 'retention'
            ? 'Completion Coordinators'
            : variant === 'client_support'
              ? 'Case Monitoring Coordinators'
              : 'Handlers',
        hint: filteredView
          ? 'In the current search or department filter'
          : variant === 'retention'
            ? 'Retention handlers with open cases'
            : variant === 'client_support'
              ? 'Client support with open cases'
              : 'Handlers with open cases',
        icon: UserGroupIcon,
        gradient: PIPELINE_SUMMARY_GRADIENTS.missed_interaction,
        sort: null,
      },
      {
        key: 'active',
        value: summary.activeCases,
        label: 'Active Cases',
        hint: summary.teamSize > 0
          ? `Avg ${(summary.activeCases / summary.teamSize).toFixed(1)} per person`
          : 'Cases currently in work',
        icon: BriefcaseIcon,
        gradient: PIPELINE_SUMMARY_GRADIENTS.upcoming_meeting,
        sort: 'activeCases',
      },
      {
        key: 'new',
        value: summary.newCases,
        label: 'New Cases',
        hint:
          variant === 'retention'
            ? 'Newly assigned to retention'
            : variant === 'client_support'
              ? 'Cases not yet past handler set'
              : 'Waiting for first handler action',
        icon: DocumentTextIcon,
        gradient: PIPELINE_SUMMARY_GRADIENTS.lost_interaction,
        sort: 'newCases',
      },
      {
        key: 'nonActive',
        value: summary.nonActive,
        label: 'Non-active',
        hint: 'Parked cases that still sit on a handler',
        icon: PauseCircleIcon,
        gradient: PIPELINE_SUMMARY_GRADIENTS.high_value,
        sort: 'nonActive',
      },
      {
        key: 'due',
        value: formatCompactIls(summary.due),
        label: 'Due (30 days)',
        hint: 'Ready-to-pay amounts in the last 30 days',
        icon: CurrencyDollarIcon,
        gradient: 'bg-gradient-to-tr from-violet-600 via-purple-600 to-indigo-500',
        sort: 'due',
      },
    ];

    return (
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map((card) => {
          const Icon = card.icon;
          const active = card.sort != null && currentSort === card.sort;
          return (
            <button
              key={card.key}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (card.sort) onSort(card.sort);
              }}
              className={`${card.gradient} flex flex-col overflow-hidden rounded-2xl text-left text-white shadow-xl transition-all duration-300 ${
                card.sort ? 'hover:scale-105 hover:shadow-2xl' : 'cursor-default'
              } ${active ? 'ring-4 ring-white/70 scale-[1.02]' : ''}`}
            >
              <div className="p-5 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <p className={`${typeof card.value === 'number' ? 'text-5xl' : 'text-3xl'} font-bold leading-none`}>
                    {card.value}
                  </p>
                  <div className="-mt-1 shrink-0 rounded-full bg-white/20 p-3.5">
                    <Icon className="h-9 w-9" />
                  </div>
                </div>
                <div className="mt-3 min-w-0">
                  <p className="text-lg font-semibold text-white/90">{card.label}</p>
                  <p className="mt-0.5 truncate text-xs text-white/80" title={card.hint}>
                    {card.hint}
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  // Filter handlers based on modal search query. Only employees still on staff can take a case.
  const filteredHandlersForModal = activeHandlers.filter(handler => {
    if (!employeeSearchQuery.trim()) return true;
    const query = employeeSearchQuery.toLowerCase();
    return handler.display_name.toLowerCase().includes(query) ||
      (handler.department && handler.department.toLowerCase().includes(query));
  });

  const handleAssignClick = (leadId: string | number) => {
    setSelectedLeadForAssign(leadId);
    setEmployeeSearchQuery('');
    setShowAssignModal(true);
  };

  const handleAssignConfirm = (handlerId: number) => {
    if (selectedLeadForAssign) {
      assignHandler(selectedLeadForAssign, handlerId);
      setShowAssignModal(false);
      setSelectedLeadForAssign(null);
      setEmployeeSearchQuery('');
    }
  };

  const openEmployeePipeline = async (
    handler: Handler,
    target: 'handler' | 'retention' | 'client_support',
  ) => {
    const { data } = await supabase
      .from('users')
      .select('id, full_name')
      .eq('employee_id', handler.id)
      .maybeSingle();
    const viewAs: PipelineViewAs = {
      employeeId: handler.id,
      displayName: handler.display_name,
      fullName: String(data?.full_name || handler.official_name || handler.display_name),
      userId: data?.id ? String(data.id) : null,
      photoUrl: null,
    };
    if (target === 'handler') setHandlerPipelineViewAs(viewAs);
    else if (target === 'retention') setRetentionPipelineViewAs(viewAs);
    else setClientSupportPipelineViewAs(viewAs);
  };

  const showingHandlerPipeline = activeTab === 'handlers' && handlerPipelineViewAs != null;
  const showingRetentionPipeline = activeTab === 'retention' && retentionPipelineViewAs != null;
  const showingClientSupportPipeline =
    activeTab === 'client_support' && clientSupportPipelineViewAs != null;

  const scrollToUnassignedLeads = () => {
    unassignedLeadsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const handleUnassignedSort = (column: 'signedDate' | 'total') => {
    setUnassignedSortColumn(prev => {
      if (prev === column) {
        setUnassignedSortDirection(d => d === 'asc' ? 'desc' : 'asc');
        return column;
      }
      setUnassignedSortDirection('asc');
      return column;
    });
  };

  const scrollToHandlers = () => {
    const el = handlersRef.current;
    if (!el) return;
    const scrollParent = el.closest('main');
    if (scrollParent) {
      const rect = el.getBoundingClientRect();
      const scrollTop = scrollParent.scrollTop + rect.top - 16;
      scrollParent.scrollTo({ top: Math.max(0, scrollTop), behavior: 'smooth' });
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const scrollToNextPayments = () => {
    nextPaymentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (loading) {
    return (
      <div className="flex min-h-full w-full bg-[#f3f4f6]">
        <HandlerManagementSidebar activeTab={activeTab} onChange={setActiveTab} />
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <span className="loading loading-spinner loading-lg text-primary"></span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full w-full bg-[#f3f4f6]">
      <HandlerManagementSidebar
        activeTab={activeTab}
        onChange={(tab) => {
          if (tab === activeTab && tab === 'handlers') setHandlerPipelineViewAs(null);
          if (tab === activeTab && tab === 'retention') setRetentionPipelineViewAs(null);
          if (tab === activeTab && tab === 'client_support') setClientSupportPipelineViewAs(null);
          setActiveTab(tab);
        }}
      />
      <div className="min-w-0 flex-1 px-2 py-6 sm:px-3">
      <HandlerManagementMobileTabs
        activeTab={activeTab}
        onChange={(tab) => {
          if (tab === activeTab && tab === 'handlers') setHandlerPipelineViewAs(null);
          if (tab === activeTab && tab === 'retention') setRetentionPipelineViewAs(null);
          if (tab === activeTab && tab === 'client_support') setClientSupportPipelineViewAs(null);
          setActiveTab(tab);
        }}
      />
      {activeTab === 'dashboard' && (
      <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <UserGroupIcon className="w-8 h-8 text-primary" />
            Handler Management
          </h1>
          <p className="mt-1 text-sm text-gray-500">Manage handlers and assign leads</p>
        </div>
        <button
          type="button"
          onClick={() => {
            handlerManagementCache = null;
            fetchData();
          }}
          disabled={loading}
          className="btn btn-ghost btn-sm gap-1 self-start md:self-auto"
          title="Refresh data"
        >
          <ArrowPathIcon className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>
      )}

      {/* Employee Search Bar and Department Filter */}
      {(activeTab === 'handlers' || activeTab === 'retention' || activeTab === 'client_support') &&
        !showingHandlerPipeline &&
        !showingRetentionPipeline &&
        !showingClientSupportPipeline && (
      <div
        className={`mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between ${
          pageEmployeeSearchQuery.trim()
            ? 'sticky top-0 z-10 bg-[#f3f4f6] py-4 -mx-2 px-2 sm:-mx-3 sm:px-3'
            : ''
        }`}
      >
        <div
          className={`flex w-full min-w-0 max-w-xl items-end gap-2 ${
            employeeSearchOpen ? 'relative z-30' : ''
          }`}
        >
          <div className="relative min-w-0 flex-1">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Search employees
            </label>
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-[2.15rem] z-10 h-4 w-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search by name or department..."
              className="input input-bordered w-full rounded-xl border-gray-200 bg-white !pl-9 text-sm"
              value={pageEmployeeSearchQuery}
              onChange={(e) => {
                setPageEmployeeSearchQuery(e.target.value);
                if (!employeeSearchOpen) setEmployeeSearchOpen(true);
              }}
              onFocus={() => setEmployeeSearchOpen(true)}
              onClick={() => setEmployeeSearchOpen(true)}
            />
            {employeeSearchOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setEmployeeSearchOpen(false)} />
                {/* overscroll-contain: reaching the end of the list must not scroll the page. */}
                <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
                  {pageEmployeeSearchQuery.trim() && (
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-gray-500 hover:bg-gray-50"
                      onClick={() => {
                        setPageEmployeeSearchQuery('');
                        setEmployeeSearchOpen(false);
                      }}
                    >
                      <XMarkIcon className="h-3.5 w-3.5" />
                      Clear search
                    </button>
                  )}
                  {employeeSearchOptions.length === 0 ? (
                    <p className="px-3 py-6 text-center text-sm text-gray-500">
                      {employeeStateTab === 'inactive'
                        ? 'No employees who have left are holding cases here.'
                        : 'No employees found'}
                    </p>
                  ) : (
                    employeeSearchOptions.map((handler) => (
                      <button
                        key={handler.id}
                        type="button"
                        className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-gray-50"
                        onClick={() => {
                          setPageEmployeeSearchQuery(handler.display_name);
                          setEmployeeSearchOpen(false);
                        }}
                      >
                        <EmployeeAvatar employeeId={handler.id} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-gray-900">
                            {handler.display_name}
                          </span>
                          {handler.department && (
                            <span className="block truncate text-xs text-gray-500">{handler.department}</span>
                          )}
                        </span>
                        <span className="shrink-0 text-xs font-semibold text-gray-500">
                          {handlerOpenCases(handler)} case{handlerOpenCases(handler) === 1 ? '' : 's'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
          {(employeeSearchOpen || employeeStateTab === 'inactive') && (
            /*
             * Sits after the click-catcher in the DOM and above it in the stack, so choosing a tab
             * reaches the button instead of closing the name list. It stays on screen while the
             * Inactive tab is chosen, so the results below are never unexplained.
             */
            <div className="relative z-40 inline-flex shrink-0 items-center gap-1 rounded-full bg-gray-200/70 p-1">
              {(['active', 'inactive'] as const).map((state) => (
                <button
                  key={state}
                  type="button"
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize transition ${
                    employeeStateTab === state
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-500 hover:text-gray-800'
                  }`}
                  // Keeps the bar focused, so the name list stays open.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setEmployeeStateTab(state);
                    setEmployeeSearchOpen(true);
                  }}
                >
                  {state}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex w-full flex-col items-stretch gap-2 md:w-auto md:flex-row md:items-end">
          <div className="w-full md:w-64">
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Department
            </label>
            <select
              className="select select-bordered w-full rounded-xl border-gray-200 bg-white text-sm"
              value={selectedDepartment}
              onChange={(e) => setSelectedDepartment(e.target.value)}
            >
              <option value="">All Departments</option>
              {uniqueDepartments.map(dept => (
                <option key={dept} value={dept}>{dept}</option>
              ))}
            </select>
          </div>
          {/* Drives Received, Signed and Contribution. Due keeps its own last-30-days reading. */}
          <div className="w-full md:w-auto">
            <label className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Received / signed period
              {refreshing && (
                <span className="inline-flex items-center gap-1 normal-case tracking-normal text-primary">
                  <span className="loading loading-spinner loading-xs" />
                  Updating
                </span>
              )}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                className="input input-bordered w-full rounded-xl border-gray-200 bg-white text-sm md:w-[9.5rem]"
                value={periodFrom}
                max={periodTo}
                onChange={(e) => setPeriodFrom(e.target.value)}
                aria-label="Period from"
              />
              <span className="text-xs text-gray-400">to</span>
              <input
                type="date"
                className="input input-bordered w-full rounded-xl border-gray-200 bg-white text-sm md:w-[9.5rem]"
                value={periodTo}
                min={periodFrom}
                onChange={(e) => setPeriodTo(e.target.value)}
                aria-label="Period to"
              />
              {!isDefaultHandlerPeriod(periodRange) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-xs shrink-0"
                  title="Back to the last 30 days"
                  onClick={() => {
                    const reset = lastThirtyDaysRange();
                    setPeriodFrom(reset.from);
                    setPeriodTo(reset.to);
                  }}
                >
                  Last 30d
                </button>
              )}
            </div>
          </div>
          {activeTab === 'handlers' && (
            <div className="inline-flex shrink-0 items-center gap-1 self-end rounded-full bg-gray-200/70 p-1">
              <button
                type="button"
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                  viewMode === 'boxes' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
                }`}
                onClick={() => setViewMode('boxes')}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Squares2X2Icon className="h-4 w-4" />
                  Boxes
                </span>
              </button>
              <button
                type="button"
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                  viewMode === 'table' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
                }`}
                onClick={() => setViewMode('table')}
              >
                <span className="inline-flex items-center gap-1.5">
                  <Bars3Icon className="h-4 w-4" />
                  Table
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
      )}

      {activeTab === 'dashboard' && (
      <>
      {/* Summary Boxes */}
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => setActiveTab('handlers')}
          className={`${PIPELINE_SUMMARY_GRADIENTS.missed_interaction} flex flex-col rounded-2xl p-5 text-left text-white shadow-xl transition-all duration-300 hover:scale-105 hover:shadow-2xl`}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-5xl font-bold leading-none">{handlerPoolCount}</p>
            <div className="-mt-1 shrink-0 rounded-full bg-white/20 p-3.5">
              <UserGroupIcon className="h-9 w-9" />
            </div>
          </div>
          <div className="mt-3 min-w-0">
            <p className="text-base font-medium text-white/90">Total Handlers</p>
            <p className="mt-0.5 truncate text-xs text-white/80">Employees with bonus roles H and DM</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('handlers')}
          className={`${PIPELINE_SUMMARY_GRADIENTS.upcoming_meeting} flex flex-col rounded-2xl p-5 text-left text-white shadow-xl transition-all duration-300 hover:scale-105 hover:shadow-2xl`}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-5xl font-bold leading-none">
              {handlersWithCases.reduce((sum, h) => sum + h.newCasesCount + h.activeCasesCount, 0)}
            </p>
            <div className="-mt-1 shrink-0 rounded-full bg-white/20 p-3.5">
              <BriefcaseIcon className="h-9 w-9" />
            </div>
          </div>
          <div className="mt-3 min-w-0">
            <p className="text-base font-medium text-white/90">Total Cases</p>
            <p className="mt-0.5 truncate text-xs text-white/80">New + active cases across handlers</p>
          </div>
        </button>

        <button
          type="button"
          onClick={scrollToUnassignedLeads}
          className={`${PIPELINE_SUMMARY_GRADIENTS.lost_interaction} flex flex-col rounded-2xl p-5 text-left text-white shadow-xl transition-all duration-300 hover:scale-105 hover:shadow-2xl`}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-5xl font-bold leading-none">{unassignedLeads.length}</p>
            <div className="-mt-1 shrink-0 rounded-full bg-white/20 p-3.5">
              <DocumentTextIcon className="h-9 w-9" />
            </div>
          </div>
          <div className="mt-3 min-w-0">
            <p className="text-base font-medium text-white/90">Unassigned Leads</p>
            <p className="mt-0.5 truncate text-xs text-white/80">Signed leads waiting for a handler</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowNextPaymentsTable(!showNextPaymentsTable);
            if (!showNextPaymentsTable) {
              setTimeout(() => {
                nextPaymentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 100);
            }
          }}
          className={`${PIPELINE_SUMMARY_GRADIENTS.high_value} flex flex-col rounded-2xl p-5 text-left text-white shadow-xl transition-all duration-300 hover:scale-105 hover:shadow-2xl ${
            showNextPaymentsTable ? 'ring-4 ring-white/70 scale-[1.02]' : ''
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-5xl font-bold leading-none">{nextPayments.length}</p>
            <div className="-mt-1 shrink-0 rounded-full bg-white/20 p-3.5">
              <CurrencyDollarIcon className="h-9 w-9" />
            </div>
          </div>
          <div className="mt-3 min-w-0">
            <p className="text-base font-medium text-white/90">Upcoming Payments</p>
            <p className="mt-0.5 truncate text-xs text-white/80">Next payments on unassigned leads</p>
          </div>
        </button>
      </div>

      {/* Unassigned Leads */}
      <div ref={unassignedLeadsRef} className="mb-8">
        <h2 className="mb-4 text-xl font-bold text-gray-900">Unassigned Leads</h2>

        {/* Filters */}
        {unassignedLeads.length > 0 && (
          <div className="relative z-20 mb-4 flex flex-wrap gap-4">
            {/* Category Filter */}
            <div className={`relative min-w-[200px] flex-1 ${showCategoryDropdown ? 'z-30' : ''}`}>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Main Category</label>
              <div
                className="flex min-h-[42px] w-full cursor-text flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 focus-within:outline-none focus-within:ring-2 focus-within:ring-primary/30"
                onClick={() => setShowCategoryDropdown(true)}
              >
                {selectedCategories && selectedCategories.length > 0 ? (
                  selectedCategories.map((category) => (
                    <div
                      key={category}
                      className="badge badge-primary badge-sm flex items-center gap-1"
                    >
                      <span>{category}</span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleCategorySelection(category);
                        }}
                        className="ml-1 hover:bg-primary-focus rounded-full p-0.5"
                      >
                        <XMarkIcon className="w-3 h-3" />
                      </button>
                    </div>
                  ))
                ) : null}
                <input
                  type="text"
                  className="flex-1 min-w-[120px] bg-transparent border-none outline-none text-sm py-0"
                  placeholder="Search or select main categories..."
                  value={categorySearch}
                  onChange={(e) => {
                    setCategorySearch(e.target.value);
                    if (!showCategoryDropdown) setShowCategoryDropdown(true);
                  }}
                  onFocus={() => setShowCategoryDropdown(true)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
              {showCategoryDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setShowCategoryDropdown(false)}
                  />
                  <div className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
                    <div
                      className="px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedCategories([]);
                        setCategorySearch('');
                      }}
                    >
                      Clear All
                    </div>
                    <div className="border-t border-gray-200 my-1"></div>
                    {filteredCategories.map((cat) => {
                      const isSelected = selectedCategories?.includes(cat) || false;
                      return (
                        <div
                          key={cat}
                          className="px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm flex items-center gap-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCategorySelection(cat);
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleCategorySelection(cat)}
                            onClick={(e) => e.stopPropagation()}
                            className="checkbox checkbox-sm checkbox-primary"
                          />
                          <span className={isSelected ? 'font-semibold' : ''}>{cat}</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Stage Filter */}
            <div className={`relative min-w-[200px] flex-1 ${showStageDropdown ? 'z-30' : ''}`}>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-gray-500">Stage</label>
              <div
                className="flex min-h-[42px] w-full cursor-text flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 focus-within:outline-none focus-within:ring-2 focus-within:ring-primary/30"
                onClick={() => setShowStageDropdown(true)}
              >
                {selectedStages && selectedStages.length > 0 ? (
                  selectedStages.map((stageId) => {
                    const stageName = getStageName(String(stageId));
                    return (
                      <div
                        key={stageId}
                        className="badge badge-primary badge-sm flex items-center gap-1 max-w-full"
                      >
                        <span className="truncate text-xs">{stageName} ({stageId})</span>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleStageSelection(stageId);
                          }}
                          className="ml-1 hover:bg-primary-focus rounded-full p-0.5 flex-shrink-0"
                        >
                          <XMarkIcon className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                ) : null}
                <input
                  type="text"
                  className="flex-1 min-w-[120px] bg-transparent border-none outline-none text-sm py-0"
                  placeholder="Search or select stages..."
                  value={stageSearch}
                  onChange={(e) => {
                    setStageSearch(e.target.value);
                    if (!showStageDropdown) setShowStageDropdown(true);
                  }}
                  onFocus={() => setShowStageDropdown(true)}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
              {showStageDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setShowStageDropdown(false)}
                  />
                  <div className="absolute z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg">
                    <div
                      className="px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedStages([]);
                        setStageSearch('');
                      }}
                    >
                      Clear All
                    </div>
                    <div className="border-t border-gray-200 my-1"></div>
                    {filteredStages.map((stageId) => {
                      const isSelected = selectedStages?.includes(stageId) || false;
                      const stageName = getStageName(String(stageId));
                      return (
                        <div
                          key={stageId}
                          className="px-4 py-2 cursor-pointer hover:bg-gray-100 text-sm flex items-center gap-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleStageSelection(stageId);
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleStageSelection(stageId)}
                            onClick={(e) => e.stopPropagation()}
                            className="checkbox checkbox-sm checkbox-primary"
                          />
                          <span className={isSelected ? 'font-semibold' : ''}>{stageName} ({stageId})</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Assign Buttons */}
            <div className="flex items-end gap-2">
              <button
                className="btn btn-primary !rounded-full gap-2"
                onClick={() => {
                  if (!isSelectionMode) {
                    setIsSelectionMode(true);
                    setSelectedLeads(new Set());
                  } else {
                    if (selectedLeads.size === 0) {
                      setIsSelectionMode(false);
                      setSelectedLeads(new Set());
                      return;
                    }
                    setShowSelectedLeadsAssignBox(true);
                  }
                }}
              >
                <UserPlusIcon className="h-5 w-5" />
                {isSelectionMode
                  ? selectedLeads.size > 0
                    ? `Assign Selected Leads (${selectedLeads.size})`
                    : 'Cancel Selection'
                  : 'Assign Selected Leads'
                }
              </button>
              {isSelectionMode && (
                <button
                  className="btn btn-circle btn-outline"
                  onClick={() => {
                    setIsSelectionMode(false);
                    setSelectedLeads(new Set());
                  }}
                  title="Cancel Selection"
                >
                  <XMarkIcon className="w-5 h-5" />
                </button>
              )}
              <button
                className="btn !rounded-full gap-2 !border-gray-200 !bg-white !text-gray-800 hover:!bg-gray-50"
                onClick={() => {
                  const filteredLeads = unassignedLeads.filter(lead => {
                    const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
                    const stageMatch = selectedStages.length === 0 || (() => {
                      const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
                      return !isNaN(stageId) && selectedStages.includes(stageId);
                    })();
                    return categoryMatch && stageMatch;
                  });

                  if (filteredLeads.length === 0) {
                    toast.error('No leads to assign. Please adjust your filters.');
                    return;
                  }

                  setShowAssignMultipleModal(true);
                }}
                disabled={unassignedLeads.length === 0}
              >
                <QueueListIcon className="h-5 w-5" />
                Assign Multiple Leads
              </button>
            </div>
          </div>
        )}

        {/* Filtered Leads Count */}
        {unassignedLeads.length > 0 && (
          <div className="mb-4 text-sm text-gray-600">
            Showing {unassignedLeads.filter(lead => {
              const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
              const stageMatch = selectedStages.length === 0 || (() => {
                const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
                return !isNaN(stageId) && selectedStages.includes(stageId);
              })();
              return categoryMatch && stageMatch;
            }).length} of {unassignedLeads.length} leads
          </div>
        )}

        {unassignedLeads.length === 0 ? (
          <div className={PIPELINE_TABLE_SHELL}>
            <table className={PIPELINE_TABLE_CLASS}>
              <tbody>
                <tr>
                  <td className="bg-white px-4 py-12 text-center text-sm text-gray-500" style={PIPELINE_CELL_STYLE}>
                    No unassigned leads found
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className={PIPELINE_TABLE_SHELL}>
            <table className={PIPELINE_TABLE_CLASS}>
              <thead className={PIPELINE_THEAD_CLASS}>
                <tr>
                  {isSelectionMode && (
                    <th className="px-2 py-3 text-left font-semibold">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-sm"
                        checked={selectedLeads.size > 0 && selectedLeads.size === unassignedLeads.filter(lead => {
                          const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
                          const stageMatch = selectedStages.length === 0 || (() => {
                            const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
                            return !isNaN(stageId) && selectedStages.includes(stageId);
                          })();
                          return categoryMatch && stageMatch;
                        }).length}
                        onChange={(e) => {
                          if (e.target.checked) {
                            const filtered = unassignedLeads.filter(lead => {
                              const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
                              const stageMatch = selectedStages.length === 0 || (() => {
                                const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
                                return !isNaN(stageId) && selectedStages.includes(stageId);
                              })();
                              return categoryMatch && stageMatch;
                            });
                            setSelectedLeads(new Set(filtered.map(l => l.id)));
                          } else {
                            setSelectedLeads(new Set());
                          }
                        }}
                      />
                    </th>
                  )}
                  <th className="px-2 py-3 text-left font-semibold">Lead</th>
                  <th className="px-2 py-3 text-left font-semibold">Contact</th>
                  <th className="px-2 py-3 text-left font-semibold">Category</th>
                  <th className="px-2 py-3 text-left font-semibold">Topic</th>
                  <th className="px-2 py-3 text-left font-semibold">Stage</th>
                  <th
                    className="cursor-pointer select-none px-2 py-3 text-left font-semibold"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleUnassignedSort('signedDate');
                    }}
                  >
                    Signed Date {unassignedSortColumn === 'signedDate' && <span className="ml-1">{unassignedSortDirection === 'asc' ? '▲' : '▼'}</span>}
                  </th>
                  <th className="px-2 py-3 text-left font-semibold">Applicants</th>
                  <th
                    className="cursor-pointer select-none px-2 py-3 text-left font-semibold"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleUnassignedSort('total');
                    }}
                  >
                    Total {unassignedSortColumn === 'total' && <span className="ml-1">{unassignedSortDirection === 'asc' ? '▲' : '▼'}</span>}
                  </th>
                  <th className="px-2 py-3 text-right font-semibold">Assign</th>
                </tr>
              </thead>
              <tbody>
                {unassignedLeads
                  .filter(lead => {
                    const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
                    const stageMatch = selectedStages.length === 0 || (() => {
                      const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
                      return !isNaN(stageId) && selectedStages.includes(stageId);
                    })();
                    return categoryMatch && stageMatch;
                  })
                  .sort((a, b) => {
                    if (!unassignedSortColumn) return 0;
                    const dir = unassignedSortDirection === 'asc' ? 1 : -1;
                    if (unassignedSortColumn === 'signedDate') {
                      const dateA = a.signed_date ? new Date(a.signed_date).getTime() : 0;
                      const dateB = b.signed_date ? new Date(b.signed_date).getTime() : 0;
                      return (dateA - dateB) * dir;
                    }
                    if (unassignedSortColumn === 'total') {
                      const toNIS = (amount: number, currency?: string) => {
                        let code = (currency || '₪').trim();
                        if (code === '₪' || code === 'NIS' || code === 'ILS') code = 'NIS';
                        else if (code === '$' || code === 'USD') code = 'USD';
                        else if (code === '€' || code === 'EUR') code = 'EUR';
                        else if (code === '£' || code === 'GBP') code = 'GBP';
                        return convertToNIS(amount || 0, code);
                      };
                      const nisA = toNIS(a.total || 0, a.currency);
                      const nisB = toNIS(b.total || 0, b.currency);
                      return (nisA - nisB) * dir;
                    }
                    return 0;
                  })
                  .map(lead => (
                  <tr
                    key={lead.id}
                    className={pipelineRowClassName(selectedLeads.has(lead.id))}
                    onClick={() => {
                      if (isSelectionMode) {
                        setSelectedLeads(prev => {
                          const next = new Set(prev);
                          if (next.has(lead.id)) next.delete(lead.id);
                          else next.add(lead.id);
                          return next;
                        });
                      } else {
                        handleViewClient(lead);
                      }
                    }}
                  >
                    {isSelectionMode && (
                      <td className="px-2 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          className="checkbox checkbox-sm"
                          checked={selectedLeads.has(lead.id)}
                          onChange={() => {
                            setSelectedLeads(prev => {
                              const next = new Set(prev);
                              if (next.has(lead.id)) next.delete(lead.id);
                              else next.add(lead.id);
                              return next;
                            });
                          }}
                        />
                      </td>
                    )}
                    <td className="px-2 py-3.5 font-mono text-sm text-gray-700">{lead.lead_number || lead.id}</td>
                    <td className="px-2 py-3.5 font-semibold text-gray-900">{lead.name}</td>
                    <td className="px-2 py-3.5 text-sm text-gray-700">{lead.category || '—'}</td>
                    <td className="px-2 py-3.5 text-sm text-gray-700">{lead.topic || '—'}</td>
                    <td className="px-2 py-3.5">{renderStageBadge(lead.stage, lead.stage_name)}</td>
                    <td className="px-2 py-3.5 text-sm text-gray-700">{lead.signed_date ? formatDate(lead.signed_date) : '—'}</td>
                    <td className="px-2 py-3.5 text-sm text-gray-700">{lead.applicantsCount ?? 0}</td>
                    <td className="px-2 py-3.5 text-sm font-semibold text-gray-900">{formatCurrency(lead.total || 0, lead.currency)}</td>
                    <td className="px-2 py-3.5 text-right">
                      <button
                        className="btn btn-ghost btn-sm !rounded-full"
                        disabled={assigningLeadId === lead.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAssignClick(lead.id);
                        }}
                      >
                        {assigningLeadId === lead.id ? (
                          <span className="loading loading-spinner loading-xs"></span>
                        ) : (
                          'Assign'
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </>
      )}

      {/* Handlers and Their Cases */}
      {activeTab === 'handlers' && showingHandlerPipeline && handlerPipelineViewAs ? (
      <div className="mb-8">
        <div className="mb-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setHandlerPipelineViewAs(null)}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            aria-label="Back to handlers"
            title="Back to handlers"
          >
            <ArrowLeftIcon className="h-5 w-5" />
            Back
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold text-gray-900">{handlerPipelineViewAs.displayName}</h2>
            <p className="text-sm text-gray-500">Handler pipeline</p>
          </div>
        </div>
        <HandlerPipelineView
          key={pipelineViewIdentityKey(handlerPipelineViewAs)}
          viewAs={handlerPipelineViewAs}
        />
      </div>
      ) : activeTab === 'handlers' ? (
      <div ref={handlersRef} className="mb-8">
        {renderTeamSummary(filteredHandlersForPage, 'handlers', sortColumn, applyHandlerTeamSort)}
        {viewMode === 'boxes' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredHandlersForPage.map(handler => (
              <div
                key={handler.id}
                className="flex cursor-pointer flex-col justify-between rounded-2xl border border-gray-100 bg-white p-5 shadow-md transition-all duration-200 hover:-translate-y-1 hover:shadow-xl"
                onClick={() => {
                  void openEmployeePipeline(handler, 'handler');
                }}
              >
                <div className="mb-3 flex items-center gap-3">
                  <EmployeeAvatar employeeId={handler.id} size="md" />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold text-gray-900">{handler.display_name}</h3>
                    <p className="text-xs text-gray-500">{handler.department || 'Unknown'}</p>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">New Cases</p>
                    <p className="text-xl font-bold text-gray-900">{handler.newCasesCount}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Active Cases</p>
                    <p className="text-xl font-bold text-gray-900">{handler.activeCasesCount}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Non-active</p>
                    <p className="text-xl font-bold text-gray-900">{handler.nonActiveCount || 0}</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4 border-t border-gray-100 pt-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">In Process</p>
                    <p className="text-lg font-bold text-gray-900">{handler.inProcessCount || 0}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Applications Sent</p>
                    <p className="text-lg font-bold text-gray-900">{handler.applicationsSentCount || 0}</p>
                  </div>
                </div>
                <div className="mt-3 border-t border-gray-100 pt-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Due (Last 30 Days)</p>
                  <p className="text-lg font-bold text-gray-900">{formatCurrency(handler.dueAmount || 0, 'NIS')}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          renderHandlerRowsTable({
            rows: filteredHandlersForPage,
            sortColumn: sortColumn,
            sortDirection: sortDirection,
            onSort: handleSort,
            onRowClick: (handler) => {
              void openEmployeePipeline(handler, 'handler');
            },
          })
        )}
      </div>
      ) : null}

      {/* Completion Coordinators and Their Cases */}
      {activeTab === 'retention' && showingRetentionPipeline && retentionPipelineViewAs ? (
      <div className="mb-8">
        <div className="mb-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setRetentionPipelineViewAs(null)}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            aria-label="Back to completion coordinators"
            title="Back to completion coordinators"
          >
            <ArrowLeftIcon className="h-5 w-5" />
            Back
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold text-gray-900">{retentionPipelineViewAs.displayName}</h2>
            <p className="text-sm text-gray-500">Completion coordinator pipeline</p>
          </div>
        </div>
        <RetentionHandlerPipelineView
          key={pipelineViewIdentityKey(retentionPipelineViewAs)}
          viewAs={retentionPipelineViewAs}
        />
      </div>
      ) : activeTab === 'retention' ? (
      <div ref={retentionHandlersRef} className="mb-8">
        {renderTeamSummary(filteredRetentionHandlersForPage, 'retention', retentionSortColumn, applyRetentionTeamSort)}
        {filteredRetentionHandlersForPage.length === 0 ? (
          <div className={PIPELINE_TABLE_SHELL}>
            <table className={PIPELINE_TABLE_CLASS}>
              <tbody>
                <tr>
                  <td className="bg-white px-4 py-12 text-center text-sm text-gray-500" style={PIPELINE_CELL_STYLE}>
                    No retention handlers with cases found
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : viewMode === 'boxes' ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredRetentionHandlersForPage.map(handler => (
              <div
                key={handler.id}
                className="flex cursor-pointer flex-col justify-between rounded-2xl border border-gray-100 bg-white p-5 shadow-md transition-all duration-200 hover:-translate-y-1 hover:shadow-xl"
                onClick={() => {
                  void openEmployeePipeline(handler, 'retention');
                }}
              >
                <div className="mb-3 flex items-center gap-3">
                  <EmployeeAvatar employeeId={handler.id} size="md" />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-semibold text-gray-900">{handler.display_name}</h3>
                    <p className="text-xs text-gray-500">{handler.department || 'Unknown'}</p>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">New Cases</p>
                    <p className="text-xl font-bold text-gray-900">{handler.newCasesCount}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Active Cases</p>
                    <p className="text-xl font-bold text-gray-900">{handler.activeCasesCount}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Non-active</p>
                    <p className="text-xl font-bold text-gray-900">{handler.nonActiveCount || 0}</p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4 border-t border-gray-100 pt-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">In Process</p>
                    <p className="text-lg font-bold text-gray-900">{handler.inProcessCount || 0}</p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Applications Sent</p>
                    <p className="text-lg font-bold text-gray-900">{handler.applicationsSentCount || 0}</p>
                  </div>
                </div>
                <div className="mt-3 border-t border-gray-100 pt-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Due (Last 30 Days)</p>
                  <p className="text-lg font-bold text-gray-900">{formatCurrency(handler.dueAmount || 0, 'NIS')}</p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          renderHandlerRowsTable({
            rows: filteredRetentionHandlersForPage,
            sortColumn: retentionSortColumn,
            sortDirection: retentionSortDirection,
            onSort: handleRetentionSort,
            onRowClick: (handler) => {
              void openEmployeePipeline(handler, 'retention');
            },
          })
        )}
      </div>
      ) : null}

      {/* Client Support and Their Cases */}
      {activeTab === 'client_support' && showingClientSupportPipeline && clientSupportPipelineViewAs ? (
      <div className="mb-8">
        <div className="mb-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setClientSupportPipelineViewAs(null)}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            aria-label="Back to case monitoring coordinators"
            title="Back to case monitoring coordinators"
          >
            <ArrowLeftIcon className="h-5 w-5" />
            Back
          </button>
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold text-gray-900">
              {clientSupportPipelineViewAs.displayName}
            </h2>
            <p className="text-sm text-gray-500">Case monitoring pipeline</p>
          </div>
        </div>
        <ClientSupportPipelineView
          key={pipelineViewIdentityKey(clientSupportPipelineViewAs)}
          viewAs={clientSupportPipelineViewAs}
        />
      </div>
      ) : activeTab === 'client_support' ? (
      <div className="mb-8">
        {renderTeamSummary(
          filteredSupportHandlersForPage,
          'client_support',
          supportSortColumn,
          applySupportTeamSort,
        )}
        {filteredSupportHandlersForPage.length === 0 ? (
          <div className={PIPELINE_TABLE_SHELL}>
            <table className={PIPELINE_TABLE_CLASS}>
              <tbody>
                <tr>
                  <td className="bg-white px-4 py-12 text-center text-sm text-gray-500" style={PIPELINE_CELL_STYLE}>
                    No case monitoring coordinators with cases found
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          renderHandlerRowsTable({
            rows: filteredSupportHandlersForPage,
            sortColumn: supportSortColumn,
            sortDirection: supportSortDirection,
            onSort: handleSupportSort,
            onRowClick: (handler) => {
              void openEmployeePipeline(handler, 'client_support');
            },
          })
        )}
      </div>
      ) : null}


      {/* Next Payments */}
      {activeTab === 'dashboard' && showNextPaymentsTable && (
        <div ref={nextPaymentsRef} className="mb-8">
          <h2 className="mb-4 text-xl font-bold text-gray-900">Next Payments (Unassigned Leads)</h2>
          <div className={PIPELINE_TABLE_SHELL}>
            <table className={PIPELINE_TABLE_CLASS}>
              <thead className={PIPELINE_THEAD_CLASS}>
                <tr>
                  <th className="px-2 py-3 text-left font-semibold">Contact</th>
                  <th className="px-2 py-3 text-left font-semibold">Category</th>
                  <th className="px-2 py-3 text-left font-semibold">Due Date</th>
                  <th className="px-2 py-3 text-left font-semibold">Amount</th>
                  <th className="px-2 py-3 text-right font-semibold">Assign Handler</th>
                </tr>
              </thead>
              <tbody>
                {nextPayments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="bg-white px-4 py-12 text-center text-sm text-gray-500" style={PIPELINE_CELL_STYLE}>
                      No upcoming payments found
                    </td>
                  </tr>
                ) : (
                  nextPayments.map((payment, index) => (
                    <tr key={`${payment.lead_id}-${index}`} className={pipelineRowClassName()}>
                      <td className="px-2 py-3.5">
                        <button
                          className="font-semibold text-gray-900 hover:underline"
                          onClick={(e) => {
                            const matchingLead = unassignedLeads.find(lead => lead.id === payment.lead_id);
                            const leadForRoute: UnassignedLead = {
                              id: payment.lead_id,
                              name: payment.contact_name,
                              lead_number: matchingLead?.lead_number || (payment.isLegacy ? payment.lead_id.toString().replace('legacy_', '') : payment.lead_id.toString()),
                              stage: 0,
                              isLegacy: payment.isLegacy
                            };
                            handleViewClient(leadForRoute, e);
                          }}
                        >
                          {payment.contact_name}
                        </button>
                      </td>
                      <td className="px-2 py-3.5 text-sm text-gray-700">{payment.category || '—'}</td>
                      <td className="px-2 py-3.5 text-sm text-gray-700">{formatDate(payment.due_date || payment.date || '')}</td>
                      <td className="px-2 py-3.5 text-sm font-semibold text-gray-900">{formatCurrency(payment.value, payment.currency)}</td>
                      <td className="px-2 py-3.5 text-right">
                        <button
                          className="btn btn-ghost btn-sm !rounded-full"
                          disabled={assigningLeadId === payment.lead_id}
                          onClick={() => handleAssignClick(payment.lead_id)}
                        >
                          {assigningLeadId === payment.lead_id ? (
                            <span className="loading loading-spinner loading-xs"></span>
                          ) : (
                            'Assign'
                          )}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Assign Handler Modal */}
      {showAssignModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="mx-4 flex max-h-[80vh] w-full max-w-[1400px] flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="p-6 border-b border-gray-200">
              <h3 className="text-xl font-bold text-gray-900">Assign Handler</h3>
              <p className="text-sm text-gray-600 mt-1">Search and select an employee to assign</p>
            </div>
            <div className="p-6 flex-1 overflow-y-auto">
              <div className="mb-4">
                <input
                  type="text"
                  placeholder="Search by name or department..."
                  className="input input-bordered w-full"
                  value={employeeSearchQuery}
                  onChange={(e) => setEmployeeSearchQuery(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {filteredHandlersForModal.length === 0 ? (
                  <p className="text-center text-gray-500 py-8">No employees found</p>
                ) : (
                  filteredHandlersForModal.map(handler => (
                    <button
                      key={handler.id}
                      onClick={() => handleAssignConfirm(handler.id)}
                      className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-gray-100 transition-colors text-left border border-gray-200"
                    >
                      <EmployeeAvatar employeeId={handler.id} size="md" />
                      <div className="flex-1 min-w-[150px]">
                        <p className="font-semibold text-gray-900">{handler.display_name}</p>
                        {handler.department && (
                          <p className="text-sm text-gray-500">{handler.department}</p>
                        )}
                      </div>
                      <div className="flex-shrink-0 flex items-center gap-4">
                        <div className="text-center min-w-[100px]">
                          <p className="text-xs text-gray-500">First Payment</p>
                          <p className="text-sm font-semibold text-gray-900">
                            {formatCurrency(handler.firstPaymentDue || 0, 'NIS')}
                          </p>
                        </div>
                        <div className="text-center min-w-[120px]">
                          <p className="text-xs text-gray-500">Intermediate Payment</p>
                          <p className="text-sm font-semibold text-gray-900">
                            {formatCurrency(handler.intermediatePaymentDue || 0, 'NIS')}
                          </p>
                        </div>
                        <div className="text-center min-w-[140px]">
                          <p className="text-xs text-gray-500">Final (Germany)</p>
                          <p className="text-sm font-semibold text-gray-900">
                            {formatCurrency(handler.finalPaymentDueGermany || 0, 'NIS')}
                          </p>
                        </div>
                        <div className="text-center min-w-[140px]">
                          <p className="text-xs text-gray-500">Final (Austria)</p>
                          <p className="text-sm font-semibold text-gray-900">
                            {formatCurrency(handler.finalPaymentDueAustria || 0, 'NIS')}
                          </p>
                        </div>
                        <div className="text-center min-w-[80px]">
                          <p className="text-xs text-gray-500">New Cases</p>
                          <p className="text-sm font-semibold text-gray-900">{handler.newCasesCount ?? 0}</p>
                        </div>
                        <div className="text-center min-w-[90px]">
                          <p className="text-xs text-gray-500">Active Cases</p>
                          <p className="text-sm font-semibold" style={{ color: 'rgb(25, 49, 31)' }}>
                            {handler.activeCasesCount ?? 0}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="p-6 border-t border-gray-200 flex justify-end gap-2">
              <button
                className="btn btn-outline"
                onClick={() => {
                  setShowAssignModal(false);
                  setSelectedLeadForAssign(null);
                  setEmployeeSearchQuery('');
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lead Details Modal */}
      <LeadDetailsModal
        isOpen={showLeadDetailsModal}
        onClose={() => {
          setShowLeadDetailsModal(false);
          setSelectedLeadForModal(null);
        }}
        leadId={selectedLeadForModal?.id || ''}
        leadName={selectedLeadForModal?.name}
      />

      {/* Assign Multiple Leads Modal */}
      <AssignMultipleLeadsModal
        isOpen={showAssignMultipleModal}
        onClose={() => setShowAssignMultipleModal(false)}
        leads={unassignedLeads.filter(lead => {
          const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
          const stageMatch = selectedStages.length === 0 || (() => {
            const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
            return !isNaN(stageId) && selectedStages.includes(stageId);
          })();
          return categoryMatch && stageMatch;
        })}
        handlers={activeHandlers}
        onAssignComplete={() => {
          const assignedLeadIds = unassignedLeads.filter(lead => {
            const categoryMatch = selectedCategories.length === 0 || (lead.category && selectedCategories.includes(lead.category));
            const stageMatch = selectedStages.length === 0 || (() => {
              const stageId = typeof lead.stage === 'number' ? lead.stage : Number(lead.stage);
              return !isNaN(stageId) && selectedStages.includes(stageId);
            })();
            return categoryMatch && stageMatch;
          }).map(l => l.id);
          removeAssignedLeadsFromState(assignedLeadIds);
        }}
      />

      {/* Floating Assign Selected Leads Box */}
      {showSelectedLeadsAssignBox && selectedLeads.size > 0 && (
        <>
          {/* Background Overlay */}
          <div
            className="fixed inset-0 bg-black bg-opacity-50 z-40"
            onClick={() => {
              setShowSelectedLeadsAssignBox(false);
              setSelectedLeadsHandlerSearch('');
              setIsSelectionMode(false);
              setSelectedLeads(new Set());
            }}
          />
          {/* Modal */}
          <div className="fixed top-20 right-4 z-50 flex max-h-[80vh] w-[1200px] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
          <div className="p-4 border-b border-gray-200 flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold text-gray-900">Assign Selected Leads</h3>
              <p className="text-sm text-gray-600 mt-1">{selectedLeads.size} lead{selectedLeads.size !== 1 ? 's' : ''} selected</p>
            </div>
            <button
              onClick={() => {
                setShowSelectedLeadsAssignBox(false);
                setSelectedLeadsHandlerSearch('');
                setIsSelectionMode(false);
                setSelectedLeads(new Set());
              }}
              className="btn btn-sm btn-circle btn-ghost"
            >
              <XMarkIcon className="w-5 h-5" />
            </button>
          </div>
          <div className="p-4 flex-1 overflow-y-auto">
            <div className="mb-4">
              <input
                type="text"
                placeholder="Search employee..."
                className="input input-bordered w-full"
                value={selectedLeadsHandlerSearch}
                onChange={(e) => setSelectedLeadsHandlerSearch(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {activeHandlers.filter(handler =>
                handler.display_name.toLowerCase().includes(selectedLeadsHandlerSearch.toLowerCase()) ||
                handler.department?.toLowerCase().includes(selectedLeadsHandlerSearch.toLowerCase())
              ).length === 0 ? (
                <p className="text-center text-gray-500 py-8">No employees found</p>
              ) : (
                activeHandlers
                  .filter(handler =>
                    handler.display_name.toLowerCase().includes(selectedLeadsHandlerSearch.toLowerCase()) ||
                    handler.department?.toLowerCase().includes(selectedLeadsHandlerSearch.toLowerCase())
                  )
                  .map(handler => (
                    <button
                      key={handler.id}
                      className="w-full p-3 hover:bg-gray-50 rounded-lg border border-gray-200 flex items-center gap-3 text-left"
                      onClick={async () => {
                        if (assigningSelectedLeads) return;

                        setAssigningSelectedLeads(true);
                        try {
                          const selectedLeadsArray = Array.from(selectedLeads);
                          const successfullyAssignedIds: (string | number)[] = [];
                          let errorCount = 0;

                          for (const leadId of selectedLeadsArray) {
                            try {
                              const lead = unassignedLeads.find(l => l.id === leadId);
                              if (!lead) {
                                errorCount++;
                                continue;
                              }

                              await assignHandler(leadId, handler.id);
                              successfullyAssignedIds.push(leadId);
                            } catch (error) {
                              console.error('Error assigning lead:', error);
                              errorCount++;
                            }
                          }

                          if (errorCount === 0) {
                            toast.success(`Successfully assigned ${successfullyAssignedIds.length} lead(s) to ${handler.display_name}`);
                          } else if (successfullyAssignedIds.length > 0) {
                            toast.success(`Assigned ${successfullyAssignedIds.length} lead(s), ${errorCount} failed`);
                          }

                          // Clear selection and close box
                          setSelectedLeads(new Set());
                          setShowSelectedLeadsAssignBox(false);
                          setSelectedLeadsHandlerSearch('');
                          setIsSelectionMode(false);
                        } catch (error: any) {
                          console.error('Error assigning leads:', error);
                          toast.error('Failed to assign leads');
                        } finally {
                          setAssigningSelectedLeads(false);
                        }
                      }}
                      disabled={assigningSelectedLeads}
                    >
                      <EmployeeAvatar employeeId={handler.id} size="md" />
                        <div className="flex-1 min-w-[150px]">
                        <p className="font-medium text-gray-900">{handler.display_name}</p>
                        {handler.department && (
                          <p className="text-sm text-gray-500">{handler.department}</p>
                        )}
                      </div>
                        <div className="flex-shrink-0 flex items-center gap-4">
                          <div className="text-center min-w-[100px]">
                            <p className="text-xs text-gray-500">First Payment</p>
                          <p className="text-sm font-semibold text-gray-900">
                              {formatCurrency(handler.firstPaymentDue || 0, 'NIS')}
                          </p>
                        </div>
                          <div className="text-center min-w-[120px]">
                            <p className="text-xs text-gray-500">Intermediate Payment</p>
                            <p className="text-sm font-semibold text-gray-900">
                              {formatCurrency(handler.intermediatePaymentDue || 0, 'NIS')}
                            </p>
                          </div>
                          <div className="text-center min-w-[140px]">
                            <p className="text-xs text-gray-500">Final (Germany)</p>
                            <p className="text-sm font-semibold text-gray-900">
                              {formatCurrency(handler.finalPaymentDueGermany || 0, 'NIS')}
                            </p>
                          </div>
                          <div className="text-center min-w-[140px]">
                            <p className="text-xs text-gray-500">Final (Austria)</p>
                            <p className="text-sm font-semibold text-gray-900">
                              {formatCurrency(handler.finalPaymentDueAustria || 0, 'NIS')}
                            </p>
                          </div>
                          <div className="text-center min-w-[80px]">
                          <p className="text-xs text-gray-500">New Cases</p>
                          <p className="text-sm font-semibold text-gray-900">{handler.newCasesCount ?? 0}</p>
                        </div>
                          <div className="text-center min-w-[90px]">
                          <p className="text-xs text-gray-500">Active Cases</p>
                          <p className="text-sm font-semibold" style={{ color: 'rgb(25, 49, 31)' }}>
                            {handler.activeCasesCount ?? 0}
                          </p>
                        </div>
                      </div>
                    </button>
                  ))
              )}
            </div>
          </div>
          {assigningSelectedLeads && (
            <div className="p-4 border-t border-gray-200 bg-gray-50">
              <div className="flex items-center justify-center gap-2 text-gray-600">
                <span className="loading loading-spinner loading-sm"></span>
                <span className="text-sm">Assigning leads...</span>
              </div>
            </div>
          )}
        </div>
        </>
      )}
      </div>
    </div>
  );
};

export default HandlerManagementPage;
