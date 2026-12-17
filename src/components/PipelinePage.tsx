import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { upsertEmailsKeepExistingLeadLinks } from '../lib/graphEmailSync';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { usePersistedFilters, usePersistedState } from '../hooks/usePersistedState';
import { AcademicCapIcon, MagnifyingGlassIcon, CalendarIcon, ChevronUpIcon, ChevronDownIcon, XMarkIcon, UserIcon, ChatBubbleLeftRightIcon, FolderIcon, ChartBarIcon, QuestionMarkCircleIcon, PhoneIcon, EnvelopeIcon, PaperClipIcon, PaperAirplaneIcon, FaceSmileIcon, CurrencyDollarIcon, EyeIcon, Squares2X2Icon, Bars3Icon, ArrowLeftIcon, ClockIcon, PencilSquareIcon, EllipsisVerticalIcon, DocumentTextIcon, CheckIcon, XCircleIcon, CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { FolderIcon as FolderIconSolid } from '@heroicons/react/24/solid';
import { FaWhatsapp } from 'react-icons/fa';
import { FileText, PencilLine } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import DocumentModal from './DocumentModal';
import SchedulerWhatsAppModal from './SchedulerWhatsAppModal';
import SchedulerEmailThreadModal from './SchedulerEmailThreadModal';
import EmailSentSuccessModal from './EmailSentSuccessModal';
import { ComposeBodyWithSignature } from './signature/ComposeSignaturePreview';
import { ComposeAttachmentPreviews } from './signature/ComposeAttachmentPreviews';
import { createPortal } from 'react-dom';
import { useMsal } from '@azure/msal-react';
import { loginRequest } from '../msalConfig';
import { InteractionRequiredAuthError, IPublicClientApplication, AccountInfo } from '@azure/msal-browser';
import { toast } from 'react-hot-toast';
import {
  getSoftStageBadgeStyle,
  getStageColour,
  getStageName,
  initializeStageNames,
  fetchStageNames,
  listLeadStages,
} from '../lib/stageUtils';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { getUSTimezoneFromPhone } from '../lib/timezoneHelpers';
import { convertToNIS } from '../lib/currencyConversion';
import { convertBodyToHtml } from '../lib/emailBodyHtml';
import CallOptionsModal from './CallOptionsModal';
import EditLeadDrawer from './EditLeadDrawer';
import { useRefetchOnVisible } from '../hooks/useRefetchOnVisible';
import { getMobileAwareCacheTtlMs } from '../lib/mobileCache';
import CasePipelineView, { type CasePipelineRoleTab } from './CasePipelineView';
import PipelineRoleTabs, { type PipelineRoleTab } from './pipeline/PipelineRoleTabs';
import {
  PIPELINE_TAB_LABELS,
  isMoreHandlingPipelineTab,
  moreHandlingPipelineByTab,
} from './pipeline/pipelineUi';
import ExpertPipelineView from './pipeline/ExpertPipelineView';
import HandlerPipelineView from './pipeline/HandlerPipelineView';
import RetentionHandlerPipelineView from './pipeline/RetentionHandlerPipelineView';
import ClientSupportPipelineView from './pipeline/ClientSupportPipelineView';
import PipelineFollowUpButton from './pipeline/PipelineFollowUpButton';
import { toPipelineFollowupLead } from './pipeline/PipelineFollowupAiCell';
import PipelineActionSidebar from './pipeline/PipelineActionSidebar';
import {
  PipelineRowPickCell,
  PipelineRowPickHeader,
} from './pipeline/PipelineRowPickCell';
import {
  applyPipelineBulkStageChange,
  hydratePipelineActionLead,
  toPipelineActionLead,
  type PipelineActionLead,
  type PipelineRailAction,
} from './pipeline/pipelineActions';
import { PipelineBulkStageBar, PipelineBulkStageSettings } from './pipeline/PipelineBulkStageControls';
import PipelineFollowupBar from './pipeline/PipelineFollowupBar';
import LeadFollowupAiDrawer from './LeadFollowupAiDrawer';
import type { Lead } from '../lib/supabase';
import PipelineEmployeePicker from './pipeline/PipelineEmployeePicker';
import PipelineLastInteractionsModal from './pipeline/PipelineLastInteractionsModal';
import type { PipelineViewAs } from '../lib/resolvePipelineIdentity';
import { leadRoutePath, openLeadFromRowClick } from '../lib/leadNavigation';
import { CLIENT_FINANCES_TAB } from '../lib/proformaClientNavigation';
import { PIPELINE_TABLE_SHELL } from './pipeline/pipelineUi';
import {
  createSnapshotStore,
  isKeepAlivePipelinePath,
  pipelineViewIdentityKey,
  useDebouncedCallback,
  useRealtimeTables,
  useScrollRestoration,
  useStickyAppScroll,
} from '../lib/pipelineLiveCache';
import PipelineSummaryCards from './PipelineSummaryCards';
import {
  matchesQuickFilter,
  summarizePipelineRows,
  type PipelineQuickFilter,
  type PipelineSummaryRow,
} from '../lib/pipelineSummary';
import { fetchPipelineLeadMetrics, type PipelineLeadMetrics } from '../lib/pipelineLeadMetrics';

interface LeadForPipeline {
  id: number | string;
  lead_number: string;
  name: string;
  created_at: string;
  expert?: string;
  manager?: string;
  scheduler?: string;
  closer?: string;
  topic?: string | null;
  category?: string | null;
  handler_notes?: { content: string }[];
  expert_notes?: { content: string }[];
  meetings: { meeting_date: string }[];
  onedrive_folder_link?: string | null;
  stage?: string;
  number_of_applicants_meeting?: number | null;
  potential_applicants_meeting?: number | null;
  balance?: number | null;
  balance_currency?: string | null;
  probability?: number | null;
  eligibility_status?: string | null;
  next_followup?: string | null;
  manual_interactions?: any[];
  email?: string | null;
  mobile?: string | null;
  phone?: string | null;
  comments?: { text: string; timestamp: string; user: string }[];
  label?: string | null;
  facts?: string | null;
  special_notes?: string | null;
  highlighted_by?: string[];
  // Legacy lead support
  lead_type?: 'legacy' | 'new';
  // Legacy lead specific fields
  meeting_manager_id?: string | null;
  meeting_lawyer_id?: string | null;
  category_id?: number | null;
  total?: number | null;
  meeting_total_currency_id?: number | null;
  expert_id?: string | null;
  expert_examination?: number | null;
  /** Expert display name from JOIN (when available); avoids client-side map lookup. */
  expert_name_from_join?: string | null;
  /** Expert profile photo URL from JOIN (tenants_employee.photo_url). */
  expert_photo_url?: string | null;
  language_id?: number | null;
  language?: string | null;
  latest_interaction?: string;
  country?: string | number | null;
  country_id?: number | null;
  source?: string | null;
  eligible?: boolean | null;
  tags?: string[] | null; // Array of tag names
}

const getCurrencySymbol = (currencyCode?: string | null) => {
  // Handle currency codes
  switch (currencyCode) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'ILS':
      return '₪';
    case 'NIS':
      return '₪';
    case 'GBP':
      return '£';
  }
  
  // Handle currency symbols (if the database stores symbols instead of codes)
  switch (currencyCode) {
    case '$':
      return '$';
    case '€':
      return '€';
    case '₪':
      return '₪';
    case '£':
      return '£';
  }
  
  return '$';
};

// Helper function to get employee display name from ID (copied from CalendarPage.tsx)
const getEmployeeDisplayName = (employeeId: string | number | null | undefined, allEmployees: any[]): string => {
  if (!employeeId || employeeId === '---' || employeeId === '--') return '--';
  
  // Convert to number if it's a string number
  const numericId = typeof employeeId === 'string' ? parseInt(employeeId) : employeeId;
  
  // Find employee in the loaded employees array
  // Convert both to string for comparison since employeeId might be bigint
  const employee = allEmployees.find((emp: any) => {
    const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
    return empId.toString() === numericId.toString();
  });
  
  if (!employee) {
    console.warn('⚠️ PipelinePage - Employee not found for ID:', employeeId, 'Available employees:', allEmployees.length);
  }
  
  return employee ? employee.display_name : employeeId.toString();
};

/** Text values that mean "no expert" in the DB/UI — must not show avatar/initials. */
function isUnsetExpertLabel(name: string | null | undefined): boolean {
  if (name == null) return true;
  const t = String(name).trim();
  if (!t) return true;
  const lower = t.toLowerCase();
  return (
    lower === '--' ||
    lower === '—' ||
    lower === '-' ||
    lower === '---' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === '(none)' ||
    lower === 'not assigned' ||
    lower === 'unassigned'
  );
}

// Helper function to get expert display name (prefer JOIN data when available)
const getExpertDisplayName = (lead: LeadForPipeline, allEmployees: any[]): string => {
  let candidate: string | null = null;
  if (lead.expert_name_from_join && !isUnsetExpertLabel(lead.expert_name_from_join)) {
    candidate = String(lead.expert_name_from_join).trim();
  } else if (lead.lead_type === 'legacy' && lead.expert_id) {
    const expertName = getEmployeeDisplayName(lead.expert_id, allEmployees);
    candidate = expertName !== lead.expert_id.toString() ? expertName : null;
  } else if (lead.expert_id) {
    const expertName = getEmployeeDisplayName(lead.expert_id, allEmployees);
    candidate = expertName !== lead.expert_id.toString() ? expertName : null;
  } else if (lead.expert) {
    if (isNaN(Number(lead.expert))) {
      candidate = String(lead.expert).trim();
    } else {
      candidate = getEmployeeDisplayName(lead.expert, allEmployees);
    }
  }
  if (candidate == null || isUnsetExpertLabel(candidate)) return '--';
  return candidate;
};

// Helper to get expert initials for avatar fallback
const getExpertInitials = (lead: LeadForPipeline, allEmployees: any[]): string => {
  const name = getExpertDisplayName(lead, allEmployees);
  if (!name || name === '--') return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

// True when lead has an assigned expert (show photo or initials); false = no avatar circle
const hasExpertAssigned = (lead: LeadForPipeline, allEmployees: any[]): boolean => {
  return getExpertDisplayName(lead, allEmployees) !== '--';
};

// Get expert photo URL from allEmployees by expert_id (when JOIN is not available)
const getExpertPhotoUrl = (lead: LeadForPipeline, allEmployees: any[]): string | null => {
  const id = lead.expert_id ?? (typeof lead.expert === 'number' || (typeof lead.expert === 'string' && /^\d+$/.test(lead.expert)) ? lead.expert : null);
  if (id == null) return null;
  const emp = allEmployees.find((e: any) => String(e.id) === String(id));
  return emp?.photo_url ?? null;
};

/** Non-empty URL only — avoids taking the <img> branch for "" / whitespace / broken stored values. */
function normalizeExpertPhotoUrl(url: string | null | undefined): string | null {
  if (url == null) return null;
  const t = String(url).trim();
  if (!t || t === 'null' || t === 'undefined') return null;
  return t;
}

/**
 * Photo when URL exists and loads; otherwise initials (no DaisyUI `avatar placeholder` — it draws an empty ring).
 * If DB has a URL but the file 404s, `onError` falls back to initials.
 */
const ExpertPipelineAvatar: React.FC<{ lead: LeadForPipeline; allEmployees: any[] }> = ({ lead, allEmployees }) => {
  const fromLead = normalizeExpertPhotoUrl(lead.expert_photo_url);
  const fromEmployee = normalizeExpertPhotoUrl(getExpertPhotoUrl(lead, allEmployees));
  const src = fromLead ?? fromEmployee;
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(src) && !imgFailed;

  if (showImage && src) {
    return (
      <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-base-200 ring-1 ring-base-200">
        <img
          src={src}
          alt=""
          className="h-full w-full object-cover"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary ring-1 ring-primary/25">
      {getExpertInitials(lead, allEmployees)}
    </div>
  );
};

// Helper function to get expert status icon and color (copied from CalendarPage.tsx)
// Helper function to get expert status icon (copied from Meetings.tsx)
const getExpertStatusIcon = (lead: LeadForPipeline) => {
  let status: string | number | null = null;
  const isLegacy = lead.lead_type === 'legacy';

  // Get the appropriate status based on lead type
  if (isLegacy) {
    status = lead.expert_examination ?? null;
  } else {
    status = lead.eligibility_status || null;
  }

  // For legacy leads with expert_examination
  if (isLegacy && status !== null) {
    const examStatus = Number(status);
    
    if (examStatus === 1) {
      return (
        <span className="w-7 h-7 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Not Feasible">
          <XCircleIcon className="w-4 h-4" />
        </span>
      );
    } else if (examStatus === 5) {
      return (
        <span className="w-7 h-7 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (further check)">
          <ExclamationTriangleIcon className="w-4 h-4" />
        </span>
      );
    } else if (examStatus === 8) {
      return (
        <span className="w-7 h-7 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (no check)">
          <CheckCircleIcon className="w-4 h-4" />
        </span>
      );
    }
  }

  // For new leads with eligibility_status
  if (!isLegacy && status) {
    const statusStr = String(status);
    
    if (statusStr === 'not_feasible') {
      return (
        <span className="w-7 h-7 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Not Feasible">
          <XCircleIcon className="w-4 h-4" />
        </span>
      );
    } else if (statusStr === 'feasible_no_check') {
      return (
        <span className="w-7 h-7 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (no check)">
          <CheckCircleIcon className="w-4 h-4" />
        </span>
      );
    } else if (statusStr === 'feasible_with_check') {
      return (
        <span className="w-7 h-7 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (with check)">
          <ExclamationTriangleIcon className="w-4 h-4" />
        </span>
      );
    }
  }

  // Default: Not checked
  return (
    <span className="w-7 h-7 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Expert opinion not checked">
      <QuestionMarkCircleIcon className="w-4 h-4" />
    </span>
  );
};

/** Avatar + expert opinion / examination badge pinned to the top-right of the image (only when an expert is assigned). */
const ExpertAvatarWithOpinionBadge: React.FC<{ lead: LeadForPipeline; allEmployees: any[] }> = ({ lead, allEmployees }) => (
  <div className="relative inline-flex h-10 w-10 shrink-0 align-middle">
    <ExpertPipelineAvatar lead={lead} allEmployees={allEmployees} />
    <div className="pointer-events-auto absolute -right-3 -top-3 z-10 origin-top-right scale-[0.92] drop-shadow-md">
      {getExpertStatusIcon(lead)}
    </div>
  </div>
);

// Removed LABEL_OPTIONS - now fetched from misc_leadtag table

/** Closer/Scheduler use this page; Manager/Helper use the case pipeline; Expert and Handler have their own views. */
type PipelineTab = PipelineRoleTab;

/**
 * Same in-memory snapshot the case pipeline uses: navigating away and back repaints the last
 * rows immediately while a silent refetch runs behind them. sessionStorage still backs full
 * page reloads; this only covers moving around inside the app.
 */
type PipelineLeadsSnapshot = {
  mode: 'closer' | 'scheduler';
  identityKey: string;
  leads: LeadForPipeline[];
};
const PIPELINE_LEADS_CACHE_VERSION = 2;
const PIPELINE_LEADS_STALE_MS = 3 * 60 * 1000;
/** One snapshot per mode, so switching Closer/Scheduler repaints instead of refetching. */
const pipelineLeadsStores: Record<
  'closer' | 'scheduler',
  ReturnType<typeof createSnapshotStore<PipelineLeadsSnapshot>>
> = {
  closer: createSnapshotStore<PipelineLeadsSnapshot>(PIPELINE_LEADS_CACHE_VERSION),
  scheduler: createSnapshotStore<PipelineLeadsSnapshot>(PIPELINE_LEADS_CACHE_VERSION),
};

/** Role default runs once per session so coming back does not yank the user off their last tab. */
let pipelineRoleDefaultApplied = false;

/**
 * Interaction/meeting metrics keyed by the row ids they were fetched for, so returning to a
 * mode reuses them instead of re-running the interaction queries.
 */
const pipelineMetricsCache: Record<
  'closer' | 'scheduler',
  { key: string; metrics: Map<string, PipelineLeadMetrics> } | null
> = { closer: null, scheduler: null };

/** Lead counts per mode, kept across tab switches so both tabs can show a number. */
const pipelineModeCounts: Record<'closer' | 'scheduler', number | null> = {
  closer: null,
  scheduler: null,
};

const PipelinePage: React.FC = () => {
  const debugPipelineRenderStart = performance.now();
  // #region agent log
  const debugPipelineSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugPipelineRenderStart);
    const first = debugPipelineSlowLogs.current === 0;
    if ((first || ms > 80) && debugPipelineSlowLogs.current < 8) {
      debugPipelineSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H21',location:'PipelinePage.tsx:render',message:'pipeline render',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  // Persist pipelineMode so it's restored when navigating back
  const [pipelineMode, setPipelineMode] = usePersistedState<'closer' | 'scheduler'>('pipelinePage_mode', 'closer', {
    storage: 'sessionStorage',
  });

  /**
   * The Manager and Helper tabs render the case pipeline instead of this page's own table.
   * `pipelineMode` stays on the last closer/scheduler choice so switching back does not refetch.
   */
  const [activeTab, setActiveTab] = usePersistedState<PipelineTab>('pipelinePage_tab', 'closer', {
    storage: 'sessionStorage',
  });
  const [caseRoleCounts, setCaseRoleCounts] = useState({ manager: 0, helper: 0 });
  const [extraRoleCounts, setExtraRoleCounts] = useState<Partial<Record<PipelineRoleTab, number | null>>>({
    expert: null,
    handler: null,
    retention: null,
    support: null,
  });
  const [viewAs, setViewAs] = usePersistedState<PipelineViewAs | null>(
    'pipelinePage_viewAs',
    null,
    { storage: 'sessionStorage' },
  );
  const signedInIdentityRef = useRef<{
    userId: string | null;
    employeeId: number | null;
    fullName: string;
  } | null>(null);
  const [modeCounts, setModeCounts] = useState(() => ({ ...pipelineModeCounts }));
  const isOwnPipelineTab = activeTab === 'closer' || activeTab === 'scheduler';
  const isCaseTab = activeTab === 'manager' || activeTab === 'helper';
  const { pathname } = useLocation();
  const pipelineVisible = isKeepAlivePipelinePath(pathname);

  /** Summary box selection, shared with the case pipeline's boxes. */
  const [quickFilter, setQuickFilter] = usePersistedState<PipelineQuickFilter>(
    'pipelinePage_quickFilter',
    null,
    { storage: 'sessionStorage' },
  );
  // Tagged with the row-id list they belong to, so a mode switch does not briefly show the
  // previous tab's interaction dates.
  const [metricsState, setMetricsState] = useState<{
    key: string;
    metrics: Map<string, PipelineLeadMetrics>;
  }>(() => ({ key: '', metrics: new Map() }));

  /** Follow-up editor (writes the logged-in user's own row in `follow_ups`). */
  const [editingFollowUpLead, setEditingFollowUpLead] = useState<LeadForPipeline | null>(null);
  const [followUpDraft, setFollowUpDraft] = useState('');
  const [savingFollowUp, setSavingFollowUp] = useState(false);
  const [interactionsFor, setInteractionsFor] = useState<LeadForPipeline | null>(null);

  const selectTab = useCallback(
    (tab: PipelineTab) => {
      setActiveTab(tab);
      if (tab === 'closer' || tab === 'scheduler') setPipelineMode(tab);
    },
    [setActiveTab, setPipelineMode],
  );

  const handleExpertCount = useCallback((count: number) => {
    setExtraRoleCounts((prev) => (prev.expert === count ? prev : { ...prev, expert: count }));
  }, []);

  const handleHandlerCount = useCallback((count: number) => {
    setExtraRoleCounts((prev) => (prev.handler === count ? prev : { ...prev, handler: count }));
  }, []);

  const handleRetentionCount = useCallback((count: number) => {
    setExtraRoleCounts((prev) => (prev.retention === count ? prev : { ...prev, retention: count }));
  }, []);

  const handleSupportCount = useCallback((count: number) => {
    setExtraRoleCounts((prev) => (prev.support === count ? prev : { ...prev, support: count }));
  }, []);

  const handleOwnedCount = useCallback((count: number) => {
    setExtraRoleCounts((prev) => {
      if (!isMoreHandlingPipelineTab(activeTab)) return prev;
      return prev[activeTab] === count ? prev : { ...prev, [activeTab]: count };
    });
  }, [activeTab]);
  
  // Helper to load persisted state for a key based on pipelineMode (needs mode as param for initial load)
  const loadPersistedStateForMode = <T,>(mode: string, baseKey: string, defaultValue: T): T => {
    try {
      const key = `persisted_state_filters_pipelinePage_${mode}_${baseKey}`;
      const persisted = sessionStorage.getItem(key);
      if (persisted) {
        return JSON.parse(persisted);
      }
    } catch (e) {
      // Ignore errors
    }
    return defaultValue;
  };

  // Helper to load persisted state for current pipelineMode
  const loadPersistedState = <T,>(baseKey: string, defaultValue: T): T => {
    return loadPersistedStateForMode(pipelineMode, baseKey, defaultValue);
  };

  // Helper to save persisted state for a key based on pipelineMode
  const savePersistedState = <T,>(baseKey: string, value: T) => {
    try {
      const key = `persisted_state_filters_pipelinePage_${pipelineMode}_${baseKey}`;
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // Ignore errors
    }
  };

  // Use regular useState for leads and manually sync with mode-specific persisted state
  // Initialize with persisted state for the current pipelineMode
  const [leads, setLeadsInternal] = useState<LeadForPipeline[]>(() => {
    const identityKey = pipelineViewIdentityKey(viewAs?.employeeId ? viewAs : null);
    const snapshot = pipelineLeadsStores[pipelineMode].get();
    if (snapshot && snapshot.identityKey === identityKey && snapshot.leads.length > 0) {
      return snapshot.leads;
    }
    if (viewAs?.employeeId) return [];
    return loadPersistedStateForMode(pipelineMode, 'leads', []);
  });
  
  // Initialize loading to false if we have persisted state (for faster initial render)
  const [isLoading, setIsLoading] = useState(() => {
    const identityKey = pipelineViewIdentityKey(viewAs?.employeeId ? viewAs : null);
    const snapshot = pipelineLeadsStores[pipelineMode].get();
    if (snapshot && snapshot.identityKey === identityKey && snapshot.leads.length > 0) return false;
    if (viewAs?.employeeId) return true;
    try {
      const persistedLeadsCloser = sessionStorage.getItem('persisted_state_filters_pipelinePage_closer_leads');
      const persistedLeadsScheduler = sessionStorage.getItem('persisted_state_filters_pipelinePage_scheduler_leads');
      const persistedLeads = persistedLeadsCloser || persistedLeadsScheduler;
      if (persistedLeads) {
        const parsed = JSON.parse(persistedLeads);
        if (parsed && Array.isArray(parsed) && parsed.length > 0) {
          return false;
        }
      }
    } catch (e) {
      // Ignore errors, default to loading
    }
    return true;
  });
  const leadsRef = useRef<LeadForPipeline[]>(leads);
  leadsRef.current = leads;
  
  // Wrapper for setLeads that also saves to persisted state
  const setLeads = useCallback((value: LeadForPipeline[] | ((prev: LeadForPipeline[]) => LeadForPipeline[])) => {
    setLeadsInternal((prev) => {
      const newLeads = typeof value === 'function' ? value(prev) : value;
      const identityKey = pipelineViewIdentityKey(viewAs?.employeeId ? viewAs : null);
      pipelineLeadsStores[pipelineMode].set({ mode: pipelineMode, identityKey, leads: newLeads });
      if (!viewAs?.employeeId) {
        try {
          const key = `persisted_state_filters_pipelinePage_${pipelineMode}_leads`;
          sessionStorage.setItem(key, JSON.stringify(newLeads));
        } catch (e) {
          // Ignore errors
        }
      }
      return newLeads;
    });
  }, [pipelineMode, viewAs]);

  const { hold: holdPipelineScroll, release: releasePipelineScroll } = useStickyAppScroll();
  useScrollRestoration(
    pipelineLeadsStores[pipelineMode],
    isLoading,
    pipelineVisible && isOwnPipelineTab,
  );

  // Sync leads when pipelineMode changes - but don't load from storage here,
  // the fetchLeads useEffect will handle it and always refetch on mode change

  // Use useState with manual persistence for mode-specific state
  // Initialize with persisted state for current pipelineMode
  const [searchQuery, setSearchQueryInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'searchQuery', ''));
  const [filterCreatedDateFrom, setFilterCreatedDateFromInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'dateFrom', ''));
  const [filterCreatedDateTo, setFilterCreatedDateToInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'dateTo', ''));
  const [filterBy, setFilterByInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'filterBy', 'all'));
  const [filterCountry, setFilterCountryInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'filterCountry', ''));
  const [filterLanguage, setFilterLanguageInternal] = useState<string>(() => loadPersistedStateForMode(pipelineMode, 'filterLanguage', ''));
  const [sortConfig, setSortConfigInternal] = useState<{
    column: 'created_at' | 'meeting_date' | 'stage' | 'offer' | 'probability' | 'total_applicants' | 'potential_applicants' | 'follow_up' | null;
    direction: 'asc' | 'desc';
  }>(() => loadPersistedStateForMode(pipelineMode, 'sortConfig', { column: null, direction: 'desc' }));

  // Wrappers that save to persisted state
  const setSearchQuery = useCallback((value: string | ((prev: string) => string)) => {
    setSearchQueryInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('searchQuery', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setFilterCreatedDateFrom = useCallback((value: string | ((prev: string) => string)) => {
    setFilterCreatedDateFromInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('dateFrom', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setFilterCreatedDateTo = useCallback((value: string | ((prev: string) => string)) => {
    setFilterCreatedDateToInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('dateTo', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setFilterBy = useCallback((value: string | ((prev: string) => string)) => {
    setFilterByInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('filterBy', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setFilterCountry = useCallback((value: string | ((prev: string) => string)) => {
    setFilterCountryInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('filterCountry', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setFilterLanguage = useCallback((value: string | ((prev: string) => string)) => {
    setFilterLanguageInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('filterLanguage', newValue);
      return newValue;
    });
  }, [pipelineMode]);
  
  const setSortConfig = useCallback((value: typeof sortConfig | ((prev: typeof sortConfig) => typeof sortConfig)) => {
    setSortConfigInternal((prev) => {
      const newValue = typeof value === 'function' ? value(prev) : value;
      savePersistedState('sortConfig', newValue);
      return newValue;
    });
  }, [pipelineMode]);

  // Sync filter state when pipelineMode changes (load from mode-specific storage)
  useEffect(() => {
    setSearchQueryInternal(loadPersistedStateForMode(pipelineMode, 'searchQuery', ''));
    setFilterCreatedDateFromInternal(loadPersistedStateForMode(pipelineMode, 'dateFrom', ''));
    setFilterCreatedDateToInternal(loadPersistedStateForMode(pipelineMode, 'dateTo', ''));
    setFilterByInternal(loadPersistedStateForMode(pipelineMode, 'filterBy', 'all'));
    setFilterCountryInternal(loadPersistedStateForMode(pipelineMode, 'filterCountry', ''));
    setFilterLanguageInternal(loadPersistedStateForMode(pipelineMode, 'filterLanguage', ''));
    setSortConfigInternal(loadPersistedStateForMode(pipelineMode, 'sortConfig', { column: null, direction: 'desc' }));
  }, [pipelineMode]);
  // Wrapper values to maintain compatibility with existing code
  const sortColumn = sortConfig.column;
  const sortDirection = sortConfig.direction;
  const [selectedLead, setSelectedLead] = useState<LeadForPipeline | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDocumentModalOpen, setIsDocumentModalOpen] = useState(false);
  const [contactDrawerOpen, setContactDrawerOpen] = useState(false);
  const [documentCount, setDocumentCount] = useState<number>(0);
  const [conversations, setConversations] = useState<any[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [contacts, setContacts] = useState<any[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  
  // State to store all categories and employees for name lookup (same as CalendarPage.tsx)
  const [allCategories, setAllCategories] = useState<any[]>([]);
  const [allEmployees, setAllEmployees] = useState<any[]>([]);
  
  // State for countries (for Country column with business hours indicator)
  const [allCountries, setAllCountries] = useState<any[]>([]);
  
  // State for languages (for Language column and filter)
  const [allLanguages, setAllLanguages] = useState<any[]>([]);
  
  // State for contact dropdown
  const [openContactDropdown, setOpenContactDropdown] = useState<string | number | null>(null);
  const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number } | null>({
    top: 0,
    left: 0,
  });
  
  // Refs for contact dropdown and main cards
  const contactButtonRefs = useRef<{ [key: string | number]: HTMLButtonElement | null }>({});
  const mainCardRefs = useRef<{ [key: string | number]: HTMLDivElement | null }>({});
  
  // State for row selection and action menu
  const [selectedRowId, setSelectedRowId] = useState<string | number | null>(null);
  const [showActionMenu, setShowActionMenu] = useState(false);
  
  // State for WhatsApp and Email modals (from contact dropdown)
  const [isContactWhatsAppModalOpen, setIsContactWhatsAppModalOpen] = useState(false);
  const [isContactEmailModalOpen, setIsContactEmailModalOpen] = useState(false);
  
  // Call options modal state
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [callPhoneNumber, setCallPhoneNumber] = useState<string>('');
  const [callLeadName, setCallLeadName] = useState<string>('');
  
  // Edit lead drawer state
  const [showEditLeadDrawer, setShowEditLeadDrawer] = useState(false);
  const [labelTags, setLabelTags] = useState<string[]>([]); // Tags from misc_leadtag for label dropdown
  
  const navigate = useNavigate();

  // Fetch countries (for Country column with business hours indicator)
  const fetchCountries = async () => {
    try {
      const { data: countriesData, error: countriesError } = await supabase
        .from('misc_country')
        .select('id, name, iso_code, name_he, timezone')
        .order('name', { ascending: true });
      
      if (!countriesError && countriesData) {
        console.log('🌍 Countries fetched:', {
          count: countriesData.length,
          sampleCountries: countriesData.slice(0, 5).map(c => ({ id: c.id, name: c.name }))
        });
        setAllCountries(countriesData);
        return countriesData;
      } else {
        console.error('❌ Error fetching countries:', countriesError);
        return [];
      }
    } catch (error) {
      console.error('❌ Error fetching countries:', error);
      return [];
    }
  };

  // Fetch languages (for Language column and filter)
  const fetchLanguages = async () => {
    try {
      const { data: languagesData, error: languagesError } = await supabase
        .from('misc_language')
        .select('id, name')
        .order('name', { ascending: true });
      
      if (!languagesError && languagesData) {
        setAllLanguages(languagesData);
        return languagesData;
      } else {
        console.error('❌ Error fetching languages:', languagesError);
        return [];
      }
    } catch (error) {
      console.error('❌ Error fetching languages:', error);
      return [];
    }
  };

  // Get language name
  const getLanguageName = (languageId: string | number | null | undefined, languageText?: string | null) => {
    // If we have language text directly (for new leads), return it
    // Check for null, undefined, empty string, or whitespace-only strings
    if (languageText !== null && languageText !== undefined && String(languageText).trim() !== '') {
      return String(languageText).trim();
    }
    
    // If we have language_id, look it up (for legacy leads)
    if (languageId && allLanguages && allLanguages.length > 0) {
      // Try to find by ID - handle both string and number comparisons
      const language = allLanguages.find((lang: any) => {
        const langId = lang.id;
        const searchId = languageId;
        
        // Handle UUID comparison (string to string)
        if (typeof langId === 'string' && typeof searchId === 'string') {
          return langId === searchId;
        }
        
        // Handle number comparison
        if (typeof langId === 'number' && typeof searchId === 'number') {
          return langId === searchId;
        }
        
        // Handle mixed types (convert to string for comparison)
        return String(langId) === String(searchId);
      });
      
      if (language && language.name) {
        return language.name;
      }
    }
    
    return 'N/A';
  };

  // Get country timezone
  const getCountryTimezone = (countryId: string | number | null | undefined, phone?: string | null, mobile?: string | null) => {
    if (!countryId || countryId === '---' || countryId === '--' || !allCountries || allCountries.length === 0) {
      return null;
    }
    
    // Special handling for US (country ID 249): use area code from phone number
    const countryIdNum = typeof countryId === 'string' ? parseInt(countryId, 10) : countryId;
    if (countryIdNum === 249 || countryId === 249) {
      // Try to get timezone from US area code
      const usTimezone = getUSTimezoneFromPhone(phone, mobile);
      if (usTimezone) {
        console.log(`🇺🇸 Using US area code timezone: ${usTimezone}`);
        return usTimezone;
      }
      // Fallback to default US timezone (Eastern)
      return 'America/New_York';
    }
    
    // Try to find by ID
    const countryById = allCountries.find((country: any) => country.id.toString() === countryId.toString());
    if (countryById && countryById.timezone) {
      return countryById.timezone;
    }
    
    // If not found by ID, try to find by name
    const countryByName = allCountries.find((country: any) => 
      country.name.toLowerCase().trim() === String(countryId).toLowerCase().trim()
    );
    if (countryByName && countryByName.timezone) {
      return countryByName.timezone;
    }
    
    return null;
  };

  // Get business hours info
  const getBusinessHoursInfo = (timezone: string | null) => {
    if (!timezone) return { isBusinessHours: false, localTime: null };
    
    try {
      const now = new Date();
      
      // Format the local time directly using the timezone
      const formattedTime = now.toLocaleString("en-US", {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
      
      // Get the hour in the target timezone using Intl.DateTimeFormat
      const hourFormatter = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hour: 'numeric',
        hour12: false
      });
      const hourParts = hourFormatter.formatToParts(now);
      const hour = parseInt(hourParts.find(part => part.type === 'hour')?.value || '0', 10);
      
      // Business hours: 8 AM to 8 PM (8:00 - 20:00)
      const isBusinessHours = hour >= 8 && hour < 20;
      
      return { isBusinessHours, localTime: formattedTime };
    } catch (error) {
      console.error('Error checking business hours for timezone:', timezone, error);
      return { isBusinessHours: false, localTime: null };
    }
  };

  // Get country name - handles both joined misc_country object and country_id
  const getCountryName = (countryId: string | number | null | undefined, miscCountry?: any) => {
    console.log('🌍 getCountryName called:', {
      countryId,
      countryIdType: typeof countryId,
      miscCountry,
      miscCountryName: miscCountry?.name,
      miscCountryType: typeof miscCountry,
      miscCountryIsNull: miscCountry === null,
      miscCountryIsUndefined: miscCountry === undefined,
      allCountriesLength: allCountries?.length || 0
    });
    
    // First, if we have the joined misc_country object, use it directly (like SchedulerToolPage)
    // Check for null explicitly since null is an object type in JavaScript
    if (miscCountry !== null && miscCountry !== undefined && typeof miscCountry === 'object' && miscCountry.name) {
      console.log('✅ Using misc_country.name:', miscCountry.name);
      return miscCountry.name;
    }
    
    // Fallback to lookup by country_id
    // Handle null, undefined, empty string, and invalid values explicitly
    if (countryId === null || countryId === undefined || countryId === '---' || countryId === '--' || countryId === '' || !allCountries || allCountries.length === 0) {
      console.log('🌍 No country data available, returning "--"', {
        countryId,
        countryIdType: typeof countryId,
        countryIdIsNull: countryId === null,
        countryIdIsUndefined: countryId === undefined,
        hasMiscCountry: miscCountry !== null && miscCountry !== undefined,
        miscCountryValue: miscCountry,
        allCountriesLength: allCountries?.length || 0
      });
      return '--';
    }
    
    // Try to find by ID
    const countryById = allCountries.find((country: any) => country.id.toString() === countryId.toString());
    if (countryById && countryById.name) {
      console.log('🌍 Found country by ID:', countryById.name);
      return countryById.name;
    }
    
    // If not found by ID, try to find by name
    const countryByName = allCountries.find((country: any) => 
      country.name.toLowerCase().trim() === String(countryId).toLowerCase().trim()
    );
    if (countryByName && countryByName.name) {
      console.log('🌍 Found country by name:', countryByName.name);
      return countryByName.name;
    }
    
    console.log('🌍 Country not found, returning countryId as string:', String(countryId));
    return String(countryId);
  };

  // Helper function to get category name from ID with main category (copied from Clients.tsx)
  const getCategoryName = (categoryId: string | number | null | undefined, fallbackCategory?: string) => {
    console.log('🔍 PipelinePage getCategoryName called with:', { 
      categoryId, 
      fallbackCategory, 
      allCategoriesLength: allCategories.length,
      sampleCategories: allCategories.slice(0, 3).map(cat => ({ id: cat.id, name: cat.name }))
    });
    
    if (!categoryId || categoryId === '---') {
      // If no category_id but we have a fallback category, try to find it in the loaded categories
      if (fallbackCategory && fallbackCategory.trim() !== '') {
        console.log('🔍 Looking for fallback category:', fallbackCategory);
        // Try to find the fallback category in the loaded categories
        const foundCategory = allCategories.find((cat: any) => 
          cat.name.toLowerCase().trim() === fallbackCategory.toLowerCase().trim()
        );
        
        if (foundCategory) {
          console.log('🔍 Found fallback category:', foundCategory);
          // Return category name with main category in parentheses
          if (foundCategory.misc_maincategory?.name) {
            return `${foundCategory.name} (${foundCategory.misc_maincategory.name})`;
          } else {
            return foundCategory.name; // Fallback if no main category
          }
        } else {
          console.log('🔍 Fallback category not found, using as-is:', fallbackCategory);
          return fallbackCategory; // Use as-is if not found in loaded categories
        }
      }
      console.log('🔍 No category_id and no fallback, returning empty string');
      return '';
    }
    
    // Find category in loaded categories
    const category = allCategories.find((cat: any) => cat.id.toString() === categoryId.toString());
    console.log('🔍 Category lookup result:', { categoryId, found: !!category, category });
    
    if (category) {
      // Return category name with main category in parentheses
      if (category.misc_maincategory?.name) {
        const result = `${category.name} (${category.misc_maincategory.name})`;
        console.log('🔍 Returning category with main category:', result);
        return result;
      } else {
        console.log('🔍 Returning category without main category:', category.name);
        return category.name; // Fallback if no main category
      }
    }
    
    console.log('🔍 Category not found, returning empty string for categoryId:', categoryId);
    return ''; // Return empty string instead of ID to show "Not specified"
  };

  const [newContact, setNewContact] = useState({
    method: 'email',
    date: '',
    time: '',
    length: '',
    content: '',
    observation: '',
  });
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [showCompose, setShowCompose] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeAttachments, setComposeAttachments] = useState<{ name: string; contentType: string; contentBytes: string }[]>([]);
  const [emails, setEmails] = useState<any[]>([]);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [downloadingAttachments, setDownloadingAttachments] = useState<Record<string, boolean>>({});
  const [activeEmailId, setActiveEmailId] = useState<string | null>(null);
  const [isWhatsAppOpen, setIsWhatsAppOpen] = useState(false);
  const [whatsAppInput, setWhatsAppInput] = useState('');
  // WhatsApp chat messages for the chat box (from selectedLead.manual_interactions)
  const whatsAppChatMessages = (selectedLead?.manual_interactions || [])
    .filter((i: any) => i.kind === 'whatsapp')
    .sort((a: any, b: any) => new Date(a.raw_date).getTime() - new Date(b.raw_date).getTime());
  const emailTemplates = [
    {
      name: 'Document Reminder',
      subject: 'Reminder: Required Documents for Your Application',
      body: `Dear {client_name},\n\nAs part of your application process, we kindly remind you to upload the required documents to your client portal.\n\nThis will help us proceed without delays. If you need assistance or are unsure which documents are still needed, please contact us.\n\nYou can upload documents here: {upload_link}\n\nThank you for your cooperation.`,
    },
    {
      name: 'Application Submission Confirmation',
      subject: 'Confirmation: Your Application Has Been Submitted',
      body: `Dear {client_name},\n\nWe're pleased to inform you that your application has been successfully submitted to the relevant authorities.\n\nYou will be notified once there are any updates or additional requirements. Please note that processing times may vary depending on the case.\n\nIf you have any questions or wish to discuss the next steps, feel free to contact your case manager.`,
    },
  ];
  const [sending, setSending] = useState(false);
  const [showEmailSentModal, setShowEmailSentModal] = useState(false);
  const [newComment, setNewComment] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [labelFilter, setLabelFilter] = useState(() => loadPersistedStateForMode(pipelineMode, 'labelFilter', ''));
  const [labelDropdownOpen, setLabelDropdownOpen] = useState<number | null>(null);
  const [labelSubmitting, setLabelSubmitting] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [expandedRows, setExpandedRows] = useState<Set<string | number>>(new Set());
  const [followupLead, setFollowupLead] = useState<Lead | null>(null);
  const [railLead, setRailLead] = useState<PipelineActionLead | null>(null);
  const [armedAction, setArmedAction] = useState<PipelineRailAction | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [bulkStageMode, setBulkStageMode] = useState(false);
  const [bulkSelectedLeads, setBulkSelectedLeads] = useState<PipelineActionLead[]>([]);
  const [bulkStageId, setBulkStageId] = useState('');
  const [bulkStageApplying, setBulkStageApplying] = useState(false);
  const [bulkStageOptions, setBulkStageOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [stageRefreshToken, setStageRefreshToken] = useState(0);
  const [followupSelectedLeads, setFollowupSelectedLeads] = useState<PipelineActionLead[]>([]);
  const [followupQueue, setFollowupQueue] = useState<PipelineActionLead[]>([]);
  const [followupQueueIndex, setFollowupQueueIndex] = useState(0);
  const [followupActiveLead, setFollowupActiveLead] = useState<PipelineActionLead | null>(null);
  const [followupStarting, setFollowupStarting] = useState(false);
  const followupQueueRef = useRef<PipelineActionLead[]>([]);
  const followupQueueIndexRef = useRef(0);
  const clearBulkStageMode = useCallback(() => {
    setBulkStageMode(false);
    setBulkSelectedLeads([]);
    setBulkStageId('');
    setBulkStageApplying(false);
  }, []);
  const clearFollowupSelection = useCallback(() => {
    setFollowupSelectedLeads([]);
    setFollowupQueue([]);
    setFollowupQueueIndex(0);
    setFollowupActiveLead(null);
    setFollowupStarting(false);
    followupQueueRef.current = [];
    followupQueueIndexRef.current = 0;
  }, []);
  // Card ("box") view is switched off for now: the toggle is commented out below and the table
  // is the only view. The card markup is kept so it can be turned back on.
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('list');
  const [showSignedAgreements, setShowSignedAgreements] = useState(
    () => loadPersistedStateForMode(pipelineMode, 'showSignedAgreements', false),
  );
  const [currentUserFullName, setCurrentUserFullName] = useState<string>('');
  const [currentUserEmployeeId, setCurrentUserEmployeeId] = useState<number | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null); // User ID from users table (for RLS)
  const [currentUserBonusRole, setCurrentUserBonusRole] = useState<string | null>(null);
  const [pipelineModeInitialized, setPipelineModeInitialized] = useState(false); // Track if default mode has been set
  /** True after users/employee resolution finishes (success or fallback) — drives default tab + fetch ordering. */
  const [pipelineIdentityReady, setPipelineIdentityReady] = useState(false);
  const [isSuperUser, setIsSuperUser] = useState(false);
  /** Use the persisted employee as soon as it exists so we never paint the signed-in user's cache first. */
  const viewAsForPipeline = viewAs?.employeeId ? viewAs : null;
  
  // State for editing fields in collapsible section
  const [editingFields, setEditingFields] = useState<Record<string | number, { facts?: boolean; special_notes?: boolean }>>({});
  const [editValues, setEditValues] = useState<Record<string | number, { facts?: string; special_notes?: string }>>({});
  const [editingComments, setEditingComments] = useState<Set<string | number>>(new Set());
  const [newCommentValues, setNewCommentValues] = useState<Record<string | number, string>>({});
  
  // Real summary statistics from database
  const [realSummaryStats, setRealSummaryStats] = useState<{
    contractsSigned: number;
    meetingsCreated: number;
    topCloserId: number | null;
    topCloserName: string;
    topCloserCount: number;
    topSchedulerId: number | null;
    topSchedulerName: string;
    topSchedulerCount: number;
    currentUserContractsSigned: number; // Current user's personal count (deduplicated)
    currentUserMeetingsCreated: number; // Current user's personal count (deduplicated)
  }>({
    contractsSigned: 0,
    meetingsCreated: 0,
    topCloserId: null,
    topCloserName: 'N/A',
    topCloserCount: 0,
    topSchedulerId: null,
    topSchedulerName: 'N/A',
    topSchedulerCount: 0,
    currentUserContractsSigned: 0,
    currentUserMeetingsCreated: 0
  });
  
  // Assignment modal state
  const [assignmentModalOpen, setAssignmentModalOpen] = useState(false);
  const [assignmentLeads, setAssignmentLeads] = useState<LeadForPipeline[]>([]);
  const [assignmentLoading, setAssignmentLoading] = useState(false);
  const [assigningLead, setAssigningLead] = useState<string | null>(null);
  
  // Assignment modal search and sort state
  const [assignmentSearchQuery, setAssignmentSearchQuery] = useState('');
  const [assignmentSortColumn, setAssignmentSortColumn] = useState<'created_at' | 'offer' | 'probability' | null>(null);
  const [assignmentSortDirection, setAssignmentSortDirection] = useState<'asc' | 'desc'>('desc');
  const [assignmentStageFilter, setAssignmentStageFilter] = useState<string>('');

  // Status filter state
  const [showUnassignedOnly, setShowUnassignedOnly] = useState(
    () => loadPersistedStateForMode(pipelineMode, 'showUnassignedOnly', false),
  );
  const [showLostInteractionsOnly, setShowLostInteractionsOnly] = useState(
    () => loadPersistedStateForMode(pipelineMode, 'showLostInteractionsOnly', false),
  );

  useEffect(() => {
    savePersistedState('labelFilter', labelFilter);
    savePersistedState('showUnassignedOnly', showUnassignedOnly);
    savePersistedState('showLostInteractionsOnly', showLostInteractionsOnly);
    savePersistedState('showSignedAgreements', showSignedAgreements);
  }, [labelFilter, showUnassignedOnly, showLostInteractionsOnly, showSignedAgreements, pipelineMode]);

  // My Stats modal state
  const [showMyStatsModal, setShowMyStatsModal] = useState(false);
  const [myStatsData, setMyStatsData] = useState<{
    total: number;
    dailyStats: Array<{ date: string; count: number }>;
  } | null>(null);
  const [loadingMyStats, setLoadingMyStats] = useState(false);

  // Fetch categories and employees on component mount (same as CalendarPage.tsx)
  useEffect(() => {
    const fetchCategoriesAndEmployees = async () => {
      try {
        // Fetch categories
        const { data: categoriesData, error: categoriesError } = await supabase
          .from('misc_category')
          .select(`
            id,
            name,
            parent_id,
            misc_maincategory!parent_id (
              id,
              name
            )
          `)
          .order('name', { ascending: true });
        
        if (categoriesError) {
          console.error('PipelinePage: Error fetching categories:', categoriesError);
        } else if (categoriesData) {
          setAllCategories(categoriesData);
        }

        // Fetch ALL employees directly from tenants_employee table
        // This ensures we have all employees, even those without user accounts
        const { data: employeesData, error: employeesError } = await supabase
          .from('tenants_employee')
          .select('id, display_name, official_name, bonuses_role, photo_url')
          .order('display_name', { ascending: true });
        
        if (!employeesError && employeesData) {
          console.log('📋 PipelinePage - Fetched employees:', employeesData.length);
          setAllEmployees(employeesData);
        } else {
          console.error('❌ PipelinePage - Error fetching employees:', employeesError);
        }
      } catch (err) {
        console.error('PipelinePage: Exception while fetching categories/employees:', err);
      }
    };

    fetchCategoriesAndEmployees();
  }, []);

  // Dynamically collect all unique stages from leads with proper stage names
  const stageOptions = useMemo(() => {
    const stages = new Set<string>();
    leads.forEach(lead => { 
      if (lead.stage) {
        const stageName = getStageName(lead.stage);
        stages.add(stageName);
      }
    });
    return Array.from(stages);
  }, [leads]);

  // Get stage options for assignment modal
  const assignmentStageOptions = useMemo(() => {
    const stages = new Set<string>();
    assignmentLeads.forEach(lead => { 
      if (lead.stage) {
        const stageName = getStageName(lead.stage);
        stages.add(stageName);
      }
    });
    return Array.from(stages).sort();
  }, [assignmentLeads]);

  // Helper function to check if a lead is a signed agreement or past that stage
  const isSignedAgreementLead = (lead: LeadForPipeline) => {
    const stageRaw = lead.stage != null ? String(lead.stage) : '';
    const stageName = stageRaw ? getStageName(stageRaw) : '';
    const stageLower = stageName.toLowerCase();

    // Check for signed agreement stages
    const isSignedAgreement = 
      stageLower.includes('client signed agreement') ||
      stageLower.includes('client signed') ||
      stageName === 'Client signed agreement' ||
      stageName === 'Client Signed Agreement' ||
      stageName === 'client signed agreement' ||
      stageName === 'client signed' ||
      stageLower.includes('signed agreement');
    
    // Check for stages that come after signed agreement (like success, completed, etc.)
    const isPastSignedAgreement = 
      stageLower.includes('success') ||
      stageLower.includes('completed') ||
      stageLower.includes('finished') ||
      stageLower.includes('done') ||
      stageLower.includes('closed') ||
      stageLower.includes('finalized') ||
      stageName === 'Success' ||
      stageName === 'Completed' ||
      stageName === 'Finished' ||
      stageName === 'Done' ||
      stageName === 'Closed' ||
      stageName === 'Finalized';
    
    return isSignedAgreement || isPastSignedAgreement;
  };

  // Helper function to check if a lead is unassigned
  const isUnassignedLead = (lead: LeadForPipeline) => {
    if (lead.lead_type === 'legacy') {
      // For legacy leads, check the ID fields
      if (pipelineMode === 'closer') {
        return !lead.expert_id || lead.expert_id === '';
      } else {
        return !lead.meeting_manager_id || lead.meeting_manager_id === '';
      }
    } else {
      // For new leads, check the name fields
      if (pipelineMode === 'closer') {
        return !lead.closer || lead.closer === '';
      } else {
        return !lead.scheduler || lead.scheduler === '';
      }
    }
  };

  // Helper function to check if a lead has lost interactions
  const hasLostInteractions = (lead: LeadForPipeline) => {
    const twoWeeksAgo = new Date();
    twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
    
    // If latest_interaction is available, use it for both new and legacy leads
    if (lead.latest_interaction) {
      const latestInteractionDate = new Date(lead.latest_interaction);
      const isRecent = latestInteractionDate >= twoWeeksAgo;
      return !isRecent;
    }
    
    // Fallback to manual_interactions for legacy leads
    if (lead.lead_type === 'legacy') {
      const hasRecentInteractions = lead.manual_interactions && lead.manual_interactions.some((interaction: any) => {
        if (!interaction.raw_date) return false;
        const interactionDate = new Date(interaction.raw_date);
        const isRecent = interactionDate >= twoWeeksAgo;
        return isRecent;
      });
      return !hasRecentInteractions;
    } else {
      // For new leads with no latest_interaction, assume lost interactions
      return true;
    }
  };

  // Helper function to fetch tags for all leads
  const fetchTagsForLeads = async (leads: LeadForPipeline[]) => {
      try {
        // Separate legacy and new leads
        const legacyLeadIds: number[] = [];
        const newLeadIds: string[] = [];
        
        leads.forEach(lead => {
          if (lead.lead_type === 'legacy') {
            const legacyId = typeof lead.id === 'string' ? parseInt(lead.id.replace('legacy_', '')) : lead.id;
            if (!isNaN(legacyId)) {
              legacyLeadIds.push(legacyId);
            }
          } else {
            if (typeof lead.id === 'string' && !lead.id.startsWith('legacy_')) {
              newLeadIds.push(lead.id);
            }
          }
        });

        // Fetch tags for legacy leads
        let legacyTagsMap = new Map<number, string[]>();
        if (legacyLeadIds.length > 0) {
          const { data: legacyTagsData } = await supabase
            .from('leads_lead_tags')
            .select(`
              lead_id,
              misc_leadtag (
                name
              )
            `)
            .in('lead_id', legacyLeadIds);
          
          if (legacyTagsData) {
            legacyTagsData.forEach(item => {
              if (item.misc_leadtag && item.lead_id) {
                const leadId = item.lead_id;
                const tagName = (item.misc_leadtag as any).name;
                
                if (!legacyTagsMap.has(leadId)) {
                  legacyTagsMap.set(leadId, []);
                }
                legacyTagsMap.get(leadId)!.push(tagName);
              }
            });
          }
        }

        // Fetch tags for new leads
        let newTagsMap = new Map<string, string[]>();
        if (newLeadIds.length > 0) {
          const { data: newTagsData } = await supabase
            .from('leads_lead_tags')
            .select(`
              newlead_id,
              misc_leadtag (
                name
              )
            `)
            .in('newlead_id', newLeadIds);
          
          if (newTagsData) {
            newTagsData.forEach(item => {
              if (item.misc_leadtag && item.newlead_id) {
                const leadId = item.newlead_id;
                const tagName = (item.misc_leadtag as any).name;
                
                if (!newTagsMap.has(leadId)) {
                  newTagsMap.set(leadId, []);
                }
                newTagsMap.get(leadId)!.push(tagName);
              }
            });
          }
        }

        // Attach tags to leads
        leads.forEach(lead => {
          if (lead.lead_type === 'legacy') {
            const legacyId = typeof lead.id === 'string' ? parseInt(lead.id.replace('legacy_', '')) : lead.id;
            if (!isNaN(legacyId)) {
              lead.tags = legacyTagsMap.get(legacyId) || [];
            }
          } else {
            if (typeof lead.id === 'string' && !lead.id.startsWith('legacy_')) {
              lead.tags = newTagsMap.get(lead.id) || [];
            }
          }
        });
      } catch (error) {
        console.error('Error fetching tags for leads:', error);
    }
  };

  // Define fetchLeads function outside useEffect so it can be reused
  /**
   * `silent` keeps the current rows on screen while refreshing behind them — used by realtime
   * and background revalidation so live updates never flash a spinner over the table.
   */
  const fetchLeads = async (options: { silent?: boolean } = {}) => {
    const { silent = false } = options;
    const keepVisible = silent || leadsRef.current.length > 0;
    // New `leads` rows filter by scheduler/closer display name — never query with an empty string.
    if (!currentUserFullName?.trim()) {
      console.warn('Pipeline: fetchLeads skipped until display name is loaded');
      setIsLoading(false);
      return;
    }

    if (!keepVisible) setIsLoading(true);
    
    // Add timeout to prevent hanging
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Fetch timeout after 30 seconds')), 30000);
    });
    
    try {
      await Promise.race([
        (async () => {
          // Initialize stage names cache first
          await initializeStageNames();
          
          // Fetch new leads using JOINs for efficient filtering
          let newLeadsQuery;
          
          // Define allowed stage IDs based on pipeline mode
          const allowedStageIds = pipelineMode === 'closer' 
            ? ['20', '21', '30', '40', '50', '55', '60'] // Closer: exclude stage 70 (payment request sent)
            : ['10', '11', '15', '20', '21', '30', '40']; // Scheduler: exclude stage 50 (Mtng sum+Agreement sent) and above
          
          if (currentUserEmployeeId) {
            if (pipelineMode === 'closer') {
              // Use direct employee name filtering (more reliable than complex JOINs)
              newLeadsQuery = supabase
                .from('leads')
                .select(`
                  id,
                  lead_number,
                  name,
                  created_at,
                  expert,
                  expert_id,
                  manager,
                  scheduler,
                  closer,
                  topic,
                  category,
                  category_id,
                  stage,
                  eligible,
                  eligibility_status,
                  number_of_applicants_meeting,
                  potential_applicants_meeting,
                  balance,
                  balance_currency,
                  probability,
                  email,
                  phone,
                  comments,
                  label,
                  latest_interaction,
                  country_id,
                  misc_country!country_id (
                    id,
                    name
                  ),
                  lead_stages!fk_leads_stage (
                    id,
                    name,
                    colour
                  ),
                  misc_category!fk_leads_category_id (
                    id,
                    name,
                    parent_id,
                    misc_maincategory!parent_id (
                      id,
                      name
                    )
                  ),
                  language,
                  source,
                  facts,
                  special_notes,
                  expert_notes,
                  handler_notes,
                  meetings (
                    meeting_date
                  )
                `)
                .eq('closer', currentUserFullName);
              
              // For closer pipeline, filter by stage and exclude inactive leads
              newLeadsQuery = newLeadsQuery
                .is('unactivated_at', null) // Only active leads (unactivated_at IS NULL)
                .neq('stage', 91) // Exclude inactive/dropped leads (stage 91)
                .in('stage', allowedStageIds);
            } else {
              // Use direct employee name filtering (more reliable than complex JOINs)
              newLeadsQuery = supabase
                .from('leads')
                .select(`
                  id,
                  lead_number,
                  name,
                  created_at,
                  expert,
                  expert_id,
                  manager,
                  scheduler,
                  closer,
                  topic,
                  category,
                  category_id,
                  stage,
                  eligible,
                  eligibility_status,
                  unactivated_at,
                  number_of_applicants_meeting,
                  potential_applicants_meeting,
                  balance,
                  balance_currency,
                  probability,
                  email,
                  phone,
                  comments,
                  label,
                  latest_interaction,
                  country_id,
                  misc_country!country_id (
                    id,
                    name
                  ),
                  lead_stages!fk_leads_stage (
                    id,
                    name,
                    colour
                  ),
                  misc_category!fk_leads_category_id (
                    id,
                    name,
                    parent_id,
                    misc_maincategory!parent_id (
                      id,
                      name
                    )
                  ),
                  language,
                  source,
                  facts,
                  special_notes,
                  expert_notes,
                  handler_notes,
                  meetings (
                    meeting_date
                  )
                `)
                .eq('scheduler', currentUserFullName)
                .is('unactivated_at', null); // Only active leads
              
              newLeadsQuery = newLeadsQuery
                .eq('eligible', true)
                .not('eligible', 'is', null) // Explicitly exclude null values
                .is('unactivated_at', null) // Only active leads (unactivated_at IS NULL)
                .neq('stage', 91) // Exclude inactive/dropped leads (stage 91)
                .in('stage', allowedStageIds);
            }
          } else {
            newLeadsQuery = supabase
              .from('leads')
              .select(`
                id,
                lead_number,
                name,
                created_at,
                expert,
                expert_id,
                manager,
                scheduler,
                closer,
                topic,
                category,
                category_id,
                stage,
                eligible,
                unactivated_at,
                number_of_applicants_meeting,
                potential_applicants_meeting,
                balance,
                balance_currency,
                proposal_total,
                currency_id,
                accounting_currencies!leads_currency_id_fkey (
                  id,
                  name,
                  iso_code
                ),
                probability,
                email,
                phone,
                comments,
                label,
                latest_interaction,
                country_id,
                misc_country!country_id (
                  id,
                  name
                ),
                lead_stages!fk_leads_stage (
                  id,
                  name,
                  colour
                ),
                misc_category!fk_leads_category_id (
                  id,
                  name,
                  parent_id,
                  misc_maincategory!parent_id (
                    id,
                    name
                  )
                ),
                language,
                source,
                meetings (
                  meeting_date
                )
              `);
            
            // Apply filter if user is logged in
            // For new leads: scheduler and closer are stored as strings (display names)
            // IMPORTANT: For scheduler/closer pipelines, we MUST filter by scheduler/closer name
              if (pipelineMode === 'closer') {
              if (currentUserFullName) {
                // Closer is stored as string (display name) for new leads
                newLeadsQuery = newLeadsQuery.eq('closer', currentUserFullName);
              } else {
                console.error('❌ Pipeline Error - No currentUserFullName for closer pipeline, cannot filter leads');
                // Set empty results if no user name
                newLeadsQuery = newLeadsQuery.eq('id', '__no_results__'); // Force no results
              }
              } else if (pipelineMode === 'scheduler') {
              if (currentUserFullName) {
                // Scheduler is stored as string (display name) for new leads
                newLeadsQuery = newLeadsQuery.eq('scheduler', currentUserFullName);
              } else {
                console.error('❌ Pipeline Error - No currentUserFullName for scheduler pipeline, cannot filter leads');
                // Set empty results if no user name
                newLeadsQuery = newLeadsQuery.eq('id', '__no_results__'); // Force no results
              }
            }
            
            // For scheduler pipeline, filter by eligible; for closer, no eligible filter
            if (pipelineMode === 'scheduler') {
              newLeadsQuery = newLeadsQuery
                .eq('eligible', true)
                .not('eligible', 'is', null); // Explicitly exclude null values
            }
            
            // Only show active leads (unactivated_at IS NULL) - apply to both scheduler and closer
            newLeadsQuery = newLeadsQuery
              .is('unactivated_at', null) // Only active leads (unactivated_at IS NULL)
              .neq('stage', 91) // Exclude inactive/dropped leads (stage 91)
              .in('stage', allowedStageIds);
          }
          
          const { data: newLeadsData, error: newLeadsError } = await newLeadsQuery.order('created_at', { ascending: false });

          if (newLeadsError) {
            console.error('❌ Pipeline Error - Error fetching new leads:', newLeadsError);
            throw newLeadsError;
          }

          // Fetch legacy leads - optimized for performance (run in parallel with new leads where possible)
          // Define allowed stage IDs based on pipeline mode
          const allowedLegacyStageIds = pipelineMode === 'closer'
            ? [20, 21, 30, 40, 50, 55, 60] // Closer: exclude stage 70 (payment request sent)
            : [10, 11, 15, 20, 21, 30, 40]; // Scheduler: exclude stage 50 (Mtng sum+Agreement sent) and above
          
          let legacyLeadsQuery = supabase
            .from('leads_lead')
            .select(`
              id,
              name,
              cdate,
              stage,
              closer_id,
              meeting_scheduler_id,
              expert_id,
              total,
              total_base,
              currency_id,
              probability,
              phone,
              email,
              next_followup,
              no_of_applicants,
              potential_applicants,
              comments,
              label,
              status,
              latest_interaction,
              category_id,
              topic,
              eligibile,
              language_id,
              description,
              special_notes,
              expert_notes,
              handler_notes,
              expert_examination,
              accounting_currencies!leads_lead_currency_id_fkey (
                id,
                name,
                iso_code
              ),
              lead_stages!fk_leads_lead_stage (
                id,
                name,
                colour
              ),
              misc_category!leads_lead_category_id_fkey (
                id,
                name,
                parent_id,
                misc_maincategory!parent_id (
                  id,
                  name
                )
              ),
              misc_language!leads_lead_language_id_fkey (
                id,
                name
              )
            `)
            .limit(1000)
            .or('status.eq.0,status.is.null'); // Fetch leads where status is 0 OR null (subleads may have null status)
          
          // Apply filter using employee ID (columns are now bigint)
          // For legacy leads: scheduler is stored in meeting_scheduler_id (bigint), closer is stored in closer_id (bigint)
          // IMPORTANT: For scheduler/closer pipelines, we MUST filter by employee ID
          if (pipelineMode === 'scheduler' || pipelineMode === 'closer') {
            if (!currentUserEmployeeId) {
              console.error('❌ Pipeline Error - No currentUserEmployeeId for', pipelineMode, 'pipeline, cannot filter legacy leads');
              // Force no results by filtering for non-existent ID
              legacyLeadsQuery = legacyLeadsQuery.eq('id', -999999);
            }
          }
          
          if (currentUserEmployeeId) {
            if (pipelineMode === 'closer') {
              // Closer is stored as employee ID (bigint) in closer_id for legacy leads
              legacyLeadsQuery = legacyLeadsQuery.eq('closer_id', currentUserEmployeeId);
            } else if (pipelineMode === 'scheduler') {
              // Scheduler is stored as employee ID (bigint) in meeting_scheduler_id for legacy leads
              legacyLeadsQuery = legacyLeadsQuery.eq('meeting_scheduler_id', currentUserEmployeeId);
            }
          }
          
          // Apply the filters
          // For closer pipeline, only filter by stage (no eligible filter)
          // For scheduler pipeline, filter by both eligible and stage
          if (pipelineMode === 'closer') {
            legacyLeadsQuery = legacyLeadsQuery.in('stage', allowedLegacyStageIds);
          } else {
            // Legacy leads use 'true'/'false' strings for eligibile field, not 'yes'/'no'
            // IMPORTANT: Must explicitly exclude null values and only get 'true'
            legacyLeadsQuery = legacyLeadsQuery
              .eq('eligibile', 'true') // Only fetch eligible legacy leads for scheduler
              .not('eligibile', 'is', null) // Explicitly exclude null values
              .in('stage', allowedLegacyStageIds);
          }
          
          const { data: legacyLeadsData, error: legacyLeadsError } = await legacyLeadsQuery.order('cdate', { ascending: false });

          if (legacyLeadsError) {
            console.error('Error fetching legacy leads:', legacyLeadsError);
            throw legacyLeadsError;
          }
          
          // Note: Category handling is now done via getCategoryName function using allCategories state
          // Note: Currency is now fetched via JOIN with accounting_currencies in the query above
          
          // Fetch follow-ups from follow_ups table for the current user BEFORE processing leads
          let followUpsMap = new Map<string, string>(); // Map lead_id -> follow-up date
          
          // Use currentUserId (from users table) for RLS compliance, fallback to userId if not available
          const followUpUserId = currentUserId || userId;
          
          // Fetch follow-ups for new and legacy leads in parallel
          const newLeadIds = newLeadsData?.map((lead: any) => lead.id) || [];
          const legacyLeadIds = legacyLeadsData?.map((lead: any) => lead.id) || [];
          
          // Fetch follow-ups for new and legacy leads in parallel (using conditional promises for type safety)
          if (followUpUserId) {
            const [newFollowupsResult, legacyFollowupsResult] = await Promise.all([
              // Fetch follow-ups for new leads
              newLeadIds.length > 0
                ? supabase
                    .from('follow_ups')
                    .select('new_lead_id, date')
                    .eq('user_id', followUpUserId)
                    .in('new_lead_id', newLeadIds)
                    .is('lead_id', null)
                : Promise.resolve({ data: [], error: null }),
              
              // Fetch follow-ups for legacy leads
              legacyLeadIds.length > 0
                ? supabase
                    .from('follow_ups')
                    .select('lead_id, date')
                    .eq('user_id', followUpUserId)
                    .in('lead_id', legacyLeadIds)
                    .is('new_lead_id', null)
                : Promise.resolve({ data: [], error: null })
            ]);
            
            // Process new leads follow-ups
            if (newFollowupsResult.data) {
              newFollowupsResult.data.forEach((fu: any) => {
                if (fu.new_lead_id && fu.date) {
                  try {
                    const dateObj = new Date(fu.date);
                    if (!isNaN(dateObj.getTime())) {
                      const dateStr = dateObj.toISOString().split('T')[0];
                      if (dateStr) {
                        followUpsMap.set(fu.new_lead_id, dateStr);
                      }
                    }
                  } catch (error) {
                    // Silent fail for date parsing errors
                  }
                }
              });
            }
            
            // Process legacy leads follow-ups
            if (legacyFollowupsResult.data) {
              legacyFollowupsResult.data.forEach((fu: any) => {
                if (fu.lead_id && fu.date) {
                  try {
                    const dateObj = new Date(fu.date);
                    if (!isNaN(dateObj.getTime())) {
                      const dateStr = dateObj.toISOString().split('T')[0];
                      if (dateStr) {
                        followUpsMap.set(`legacy_${fu.lead_id}`, dateStr);
                      }
                    }
                  } catch (error) {
                    // Silent fail for date parsing errors
                  }
                }
              });
            }
          }

          // Fetch legacy country from lead_leadcontact + leads_contact (main contact), like SchedulerToolPage
          const legacyCountryMap = new Map<string, string>();
          const legacyCountryIdMap = new Map<string, number | null>();
          if (legacyLeadIds.length > 0) {
            const { data: legacyCountryData } = await supabase
              .from('lead_leadcontact')
              .select(`
                lead_id,
                leads_contact (
                  country_id,
                  misc_country (
                    id,
                    name
                  )
                )
              `)
              .in('lead_id', legacyLeadIds)
              .eq('main', 'true');
            (legacyCountryData || []).forEach((item: any) => {
              const leadId = item.lead_id;
              const contact = item.leads_contact;
              if (contact && (contact as any).misc_country) {
                const mc = Array.isArray((contact as any).misc_country) ? (contact as any).misc_country[0] : (contact as any).misc_country;
                if (mc?.name) legacyCountryMap.set(String(leadId), mc.name);
                if (mc?.id != null) legacyCountryIdMap.set(String(leadId), Number(mc.id));
              } else if (contact && (contact as any).country_id != null) {
                legacyCountryIdMap.set(String(leadId), Number((contact as any).country_id));
              }
            });
          }

          // Helpers to read from joined relations (replacement for client-side map lookups)
          const stageNameFromJoin = (row: any): string | null => {
            const join = Array.isArray(row?.lead_stages) ? row.lead_stages[0] : row?.lead_stages;
            return join?.name ?? null;
          };
          const categoryNameFromJoin = (row: any): string | null => {
            const cat = Array.isArray(row?.misc_category) ? row.misc_category[0] : row?.misc_category;
            if (!cat?.name) return null;
            const main = Array.isArray(cat?.misc_maincategory) ? cat.misc_maincategory[0] : cat?.misc_maincategory;
            return main?.name ? `${cat.name} (${main.name})` : cat.name;
          };
          const expertFromJoin = (row: any): { name: string | null; photo_url: string | null } => {
            const emp = Array.isArray(row?.expert_emp) ? row.expert_emp[0] : row?.expert_emp;
            return {
              name: emp?.display_name ?? null,
              photo_url: emp?.photo_url ?? null
            };
          };
          const countryFromJoin = (row: any): string | null => {
            const c = Array.isArray(row?.misc_country) ? row.misc_country[0] : row?.misc_country;
            return c?.name ?? null;
          };
          const languageNameFromJoin = (row: any): string | null => {
            const lang = Array.isArray(row?.misc_language) ? row.misc_language[0] : row?.misc_language;
            return lang?.name ?? null;
          };

          // Process new leads with proper category handling
          // Filter out non-eligible, inactive, wrong scheduler, and wrong stage leads for scheduler pipeline (explicit check)
          const eligibleNewLeads = pipelineMode === 'scheduler' 
            ? (newLeadsData || []).filter((lead: any) => {
                const isEligible = lead.eligible === true;
                const isActive = lead.unactivated_at === null || lead.unactivated_at === undefined;
                const isCorrectScheduler = currentUserFullName ? lead.scheduler === currentUserFullName : true;
                const stageStr = String(lead.stage || '');
                const isCorrectStage = allowedStageIds.includes(stageStr);
                const shouldInclude = isEligible && isActive && isCorrectScheduler && isCorrectStage;
                return shouldInclude;
              })
            : pipelineMode === 'closer'
            ? (newLeadsData || []).filter((lead: any) => {
                // For closer mode, filter by active status, correct closer, and correct stage
                const isActive = lead.unactivated_at === null || lead.unactivated_at === undefined;
                const isCorrectCloser = currentUserFullName ? lead.closer === currentUserFullName : true;
                const stageStr = String(lead.stage || '');
                const isCorrectStage = allowedStageIds.includes(stageStr);
                return isActive && isCorrectCloser && isCorrectStage;
              })
            : (newLeadsData || []).filter((lead: any) => {
                // For other modes, still filter by active status and correct stage
                const isActive = lead.unactivated_at === null || lead.unactivated_at === undefined;
                const stageStr = String(lead.stage || '');
                const isCorrectStage = allowedStageIds.includes(stageStr);
                return isActive && isCorrectStage;
              });
          
          const processedNewLeads = eligibleNewLeads.map((lead: any) => {
            // Process currency data from joined table (same as SchedulerToolPage)
            // Always prioritize joined currency data over database balance_currency field
            let balanceCurrency = '₪'; // Default
            const currencyRecord = (lead as any).accounting_currencies
              ? (Array.isArray((lead as any).accounting_currencies) ? (lead as any).accounting_currencies[0] : (lead as any).accounting_currencies)
              : null;
            
            if (currencyRecord && currencyRecord.name) {
              // Use name directly - it contains the symbol (₪, $, €, £)
              balanceCurrency = currencyRecord.name;
            } else if ((lead as any).currency_id) {
              // If no joined currency data but we have currency_id, use fallback mapping
              const currencyId = Number((lead as any).currency_id);
              switch (currencyId) {
                case 1: balanceCurrency = '₪'; break;
                case 2: balanceCurrency = '€'; break;
                case 3: balanceCurrency = '$'; break;
                case 4: balanceCurrency = '£'; break;
                default: balanceCurrency = '₪';
              }
            } else if (lead.balance_currency) {
              // Last resort: use balance_currency from database if it exists
              // But convert codes to symbols if needed
              const dbCurrency = lead.balance_currency;
              if (dbCurrency === 'NIS' || dbCurrency === 'ILS') balanceCurrency = '₪';
              else if (dbCurrency === 'USD') balanceCurrency = '$';
              else if (dbCurrency === 'EUR') balanceCurrency = '€';
              else if (dbCurrency === 'GBP') balanceCurrency = '£';
              else if (dbCurrency === 'CAD') balanceCurrency = 'C$';
              else if (dbCurrency === 'AUD') balanceCurrency = 'A$';
              else if (dbCurrency === 'JPY') balanceCurrency = '¥';
              // If it's already a symbol, use it as is
              else if (['₪', '$', '€', '£', 'C$', 'A$', '¥'].includes(dbCurrency)) balanceCurrency = dbCurrency;
              else balanceCurrency = '₪'; // Unknown format, default to NIS
            }
            
            // For new leads, use balance or proposal_total (same as SchedulerToolPage)
            const balanceValue = lead.balance || lead.proposal_total || null;
            
            const expertJoin = expertFromJoin(lead);
            return {
              ...lead,
              category: categoryNameFromJoin(lead) ?? getCategoryName(lead.category_id, lead.category),
              expert_name_from_join: expertJoin.name ?? undefined,
              expert_photo_url: expertJoin.photo_url ?? undefined,
              meetings: lead.meetings || [], // Ensure meetings is always an array
              lead_type: 'new' as const,
              // New leads use language text column directly - preserve even if null/empty
              language: lead.language || null,
              language_id: null, // New leads don't use language_id
              next_followup: followUpsMap.get(lead.id) || null, // Get follow-up from follow_ups table
              // Preserve misc_country from JOIN (like SchedulerToolPage)
              misc_country: lead.misc_country || null,
              // Extract country name from JOIN (handles array or object)
              country: countryFromJoin(lead) ?? '',
              // Update balance and balance_currency with correct values
              balance: balanceValue,
              balance_currency: balanceCurrency,
              currency_id: (lead as any).currency_id // Preserve currency_id for calculations
            };
          });
          
          // Process legacy leads
          // Filter out non-eligible, inactive, wrong scheduler, and wrong stage leads for scheduler pipeline (explicit check)
          // Legacy leads use 'eligibile' field (TEXT column) with string values 'true'/'false' in leads_lead table
          // Legacy leads: status 0 = Active, status 10 = Not active
          const eligibleLegacyLeads = pipelineMode === 'scheduler'
            ? (legacyLeadsData || []).filter((lead: any) => {
                // Strict check: eligibile must be exactly 'true' (case-insensitive after trimming)
                const eligibileValue = lead.eligibile === null || lead.eligibile === undefined 
                  ? '' 
                  : String(lead.eligibile).toLowerCase().trim();
                const isEligible = eligibileValue === 'true';
                const isActive = lead.status === 0 || lead.status === null; // Status 0 = Active, null = sublead (also active)
                const isCorrectScheduler = currentUserEmployeeId ? Number(lead.meeting_scheduler_id) === Number(currentUserEmployeeId) : true;
                const stageNum = Number(lead.stage);
                const isCorrectStage = allowedLegacyStageIds.includes(stageNum);
                const shouldInclude = isEligible && isActive && isCorrectScheduler && isCorrectStage;
                return shouldInclude;
              })
              : pipelineMode === 'closer'
            ? (legacyLeadsData || []).filter((lead: any) => {
                // For closer mode, filter by active status (status 0 or null), correct closer, and correct stage
                const isActive = lead.status === 0 || lead.status === null;
                const isCorrectCloser = currentUserEmployeeId ? Number(lead.closer_id) === Number(currentUserEmployeeId) : true;
                const stageNum = Number(lead.stage);
                const isCorrectStage = allowedLegacyStageIds.includes(stageNum);
                return isActive && isCorrectCloser && isCorrectStage;
              })
            : (legacyLeadsData || []).filter((lead: any) => {
                // For other modes, still filter by active status (status 0 or null) and correct stage
                const isActive = lead.status === 0 || lead.status === null;
                const stageNum = Number(lead.stage);
                const isCorrectStage = allowedLegacyStageIds.includes(stageNum);
                return isActive && isCorrectStage;
              });
          
          const processedLegacyLeads = eligibleLegacyLeads.map(lead => {
            // Extract currency data from joined table (same as SchedulerToolPage)
            const currencyRecord = (lead as any).accounting_currencies
              ? (Array.isArray((lead as any).accounting_currencies) ? (lead as any).accounting_currencies[0] : (lead as any).accounting_currencies)
              : null;
            
            // Get currency symbol from joined accounting_currencies.name (contains symbol like ₪, $, €, £)
            let balanceCurrency = '₪'; // Default
            if (currencyRecord && currencyRecord.name) {
              balanceCurrency = currencyRecord.name;
            } else if (lead.currency_id) {
              // Fallback: if no joined data, use currency_id mapping
              const currencyId = Number(lead.currency_id);
              switch (currencyId) {
                case 1: balanceCurrency = '₪'; break;
                case 2: balanceCurrency = '€'; break;
                case 3: balanceCurrency = '$'; break;
                case 4: balanceCurrency = '£'; break;
                default: balanceCurrency = '₪';
              }
            }
            
            // For legacy leads: if currency_id is 1 (NIS/ILS), use total_base; otherwise use total (same as SchedulerToolPage)
            let balanceValue: number | null = null;
            const currencyId = lead.currency_id;
            let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
            if (!numericCurrencyId || isNaN(numericCurrencyId)) {
              numericCurrencyId = 1; // Default to NIS
            }
            if (numericCurrencyId === 1) {
              balanceValue = lead.total_base ?? null;
            } else {
              balanceValue = lead.total ?? null;
            }
            
            const expertJoin = expertFromJoin(lead);
            return {
              id: `legacy_${lead.id}`,
              lead_number: lead.id?.toString() || '',
              name: lead.name || '',
              created_at: lead.cdate || new Date().toISOString(),
              expert: lead.expert_id || null, // Use expert_id for legacy leads (not closer_id)
              expert_name_from_join: expertJoin.name ?? undefined,
              expert_photo_url: expertJoin.photo_url ?? undefined,
              topic: null, // Legacy leads don't have topic field
              category: categoryNameFromJoin(lead) ?? getCategoryName(lead.category_id),
              handler_notes: (lead as any).handler_notes || [],
              expert_notes: (lead as any).expert_notes || [],
              meetings: [], // Legacy leads don't have meetings relationship
              onedrive_folder_link: null,
              stage: lead.stage?.toString() || '',
              number_of_applicants_meeting: lead.no_of_applicants,
              potential_applicants_meeting: lead.potential_applicants,
              balance: balanceValue,
              balance_currency: balanceCurrency,
              probability: typeof lead.probability === 'string' ? parseFloat(lead.probability) : lead.probability,
              eligibility_status: null,
              next_followup: followUpsMap.get(`legacy_${lead.id}`) || null, // Get follow-up from follow_ups table
              manual_interactions: [],
              email: lead.email,
              mobile: null,
              phone: lead.phone,
              comments: lead.comments || [],
              label: lead.label || null,
              facts: (lead as any).description || null, // Legacy leads use description instead of facts
              special_notes: (lead as any).special_notes || null,
              highlighted_by: [],
              latest_interaction: lead.latest_interaction,
              lead_type: 'legacy' as const,
              // Legacy specific fields
              meeting_scheduler_id: lead.meeting_scheduler_id, // Preserve scheduler ID for filtering
              meeting_manager_id: lead.meeting_scheduler_id, // Use meeting_scheduler_id as manager
              meeting_lawyer_id: null,
              category_id: lead.category_id, // Preserve the original category_id
              total: lead.total,
              total_base: lead.total_base, // Preserve total_base for currency calculations
              meeting_total_currency_id: null,
              expert_id: lead.expert_id || null, // Use expert_id from database (not closer_id)
              closer_id: lead.closer_id, // Preserve closer_id for closer pipeline filtering
              language_id: lead.language_id || null,
              language: languageNameFromJoin(lead) ?? null, // From JOIN or fallback to getLanguageName in UI
              country_id: legacyCountryIdMap.get(String(lead.id)) ?? null,
              country: legacyCountryMap.get(String(lead.id)) ?? null,
              currency_id: lead.currency_id // Preserve currency_id for calculations
            };
          });

          // Combine and sort all leads by creation date
          const allLeads = [...processedNewLeads, ...processedLegacyLeads].sort((a, b) => 
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );


          // Set leads immediately, fetch tags asynchronously (non-blocking)
          holdPipelineScroll();
          setLeads(allLeads as LeadForPipeline[]);
          
          // Fetch tags in background without blocking UI
          fetchTagsForLeads(allLeads).then(() => {
            // Update leads with tags after fetching (preserve existing leads state)
            holdPipelineScroll();
            setLeads((currentLeads) => {
              const leadsMap = new Map(currentLeads.map(lead => [lead.id, lead]));
              // Tags are already set in fetchTagsForLeads via direct mutation, but trigger re-render
              return [...currentLeads];
            });
            releasePipelineScroll();
          }).catch((error) => {
            console.error('Error fetching tags:', error);
            // Continue without tags if fetch fails
          });
        })(),
        timeoutPromise
      ]);
    } catch (error) {
      console.error('Error fetching leads for pipeline page:', error);
      // Keep the rows already on screen rather than emptying the table behind the user's back.
      if (!keepVisible) setLeads([]);
    }
    holdPipelineScroll();
    setIsLoading(false);
    pipelineLastFetchedAtRef.current = Date.now();
    releasePipelineScroll();
  };

  // Stable refs for realtime-triggered refreshes (avoid subscription churn).
  const pipelineLastFetchedAtRef = useRef(0);
  const fetchLeadsRef = useRef(fetchLeads);
  useEffect(() => {
    fetchLeadsRef.current = fetchLeads;
  }, [fetchLeads]);

  // Fetch countries and languages on mount
  useEffect(() => {
    fetchCountries();
    fetchLanguages();
  }, []);

  // Ensure drawer NEVER opens when document modal is open
  useEffect(() => {
    if (isDocumentModalOpen) {
      setDrawerOpen(false);
    }
  }, [isDocumentModalOpen]);

  // Label filter dropdown: all tags from misc_leadtag
  useEffect(() => {
    const fetchLabelTags = async () => {
      try {
        const { data: tagsData, error: tagsError } = await supabase
          .from('misc_leadtag')
          .select('name')
          .eq('active', true)
          .order('name', { ascending: true });

        if (tagsError) {
          console.error('Error fetching label tags:', tagsError);
        } else if (tagsData) {
          setLabelTags(tagsData.map(t => t.name));
        }
      } catch (error) {
        console.error('Error fetching label tags:', error);
      }
    };
    fetchLabelTags();
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (openContactDropdown) {
        const target = event.target as HTMLElement;
        // Check if click is on the dropdown menu itself or the contact button
        const dropdownMenu = document.getElementById('contact-dropdown-menu');
        const isDropdownMenu = dropdownMenu && (dropdownMenu.contains(target) || dropdownMenu === target);
        const isContactButton = target.closest('.contact-dropdown');
        
        if (!isDropdownMenu && !isContactButton) {
          console.log('🖱️ Click outside dropdown, closing');
          setOpenContactDropdown(null);
          setDropdownPosition(null);
        }
      }
    };

    if (openContactDropdown) {
      // Use a small delay to avoid immediate closure and use click instead of mousedown
      setTimeout(() => {
        document.addEventListener('click', handleClickOutside, true);
      }, 100);
    }

    return () => {
      document.removeEventListener('click', handleClickOutside, true);
    };
  }, [openContactDropdown]);

  // Replay the panel's enter animation on tab change only — not when returning to the page.
  const tabPanelRef = useRef<HTMLDivElement>(null);
  const skipTabEnterAnimationRef = useRef(true);
  useEffect(() => {
    const panel = tabPanelRef.current;
    if (!panel) return;
    if (skipTabEnterAnimationRef.current) {
      skipTabEnterAnimationRef.current = false;
      return;
    }
    panel.classList.remove('pipeline-tab-panel');
    void panel.offsetWidth;
    panel.classList.add('pipeline-tab-panel');
  }, [activeTab]);

  // A row selected in the closer/scheduler table must not keep its overlay open over other role views.
  useEffect(() => {
    setRailLead(null);
    setArmedAction(null);
    setSettingsOpen(false);
    clearBulkStageMode();
    setInteractionsFor(null);
    if (isOwnPipelineTab) return;
    setSelectedRowId(null);
    setShowActionMenu(false);
    setOpenContactDropdown(null);
  }, [activeTab, clearBulkStageMode]);

  // Track if we've loaded from persisted state to avoid double-fetching (per mode)
  const hasLoadedFromStorageRef = useRef<{ [mode: string]: boolean }>({});
  const previousModeRef = useRef<string>('');

  // Load leads: use saved state per tab so switching Closer/Scheduler does not reload content.
  // Requires display name + employee id: fetchLeads filters `leads` by scheduler/closer string and legacy by id.
  useEffect(() => {
    // Other role tabs load their own rows; don't pull closer/scheduler data behind them.
    if (!isOwnPipelineTab) return;
    if (!currentUserEmployeeId || !currentUserFullName?.trim()) {
      return;
    }

    const persistedLeadsKey = `persisted_state_filters_pipelinePage_${pipelineMode}_leads`;
    previousModeRef.current = pipelineMode;

    if (viewAs?.employeeId && Number(currentUserEmployeeId) !== Number(viewAs.employeeId)) {
      return;
    }

    const identityKey = pipelineViewIdentityKey(viewAs?.employeeId ? viewAs : null);
    let restored = false;
    const store = pipelineLeadsStores[pipelineMode];
    const snapshot = store.get();
    if (snapshot && snapshot.identityKey === identityKey && snapshot.leads.length > 0) {
      setLeadsInternal(snapshot.leads);
      hasLoadedFromStorageRef.current[pipelineMode] = true;
      setIsLoading(false);
      restored = true;
    } else if (!viewAs?.employeeId) {
      try {
        const raw = sessionStorage.getItem(persistedLeadsKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed) && parsed.length > 0) {
            setLeadsInternal(parsed);
            hasLoadedFromStorageRef.current[pipelineMode] = true;
            setIsLoading(false);
            restored = true;
          }
        }
      } catch (e) {
        // Ignore
      }
    }

    if (!restored) {
      hasLoadedFromStorageRef.current[pipelineMode] = false;
      fetchLeads();
      return;
    }

    if (store.isStale(PIPELINE_LEADS_STALE_MS)) {
      void fetchLeads({ silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipelineMode, currentUserEmployeeId, currentUserFullName, isOwnPipelineTab, viewAs?.employeeId]);

  // Live refresh (no hard refresh needed): when pipeline-related tables change, refresh leads +
  // stats for the active tab. Debounced to collapse bursts (bulk updates, multi-row writes) and
  // silent so rows update underneath the user instead of flashing the loading state.
  const scheduleRealtimeRefresh = useDebouncedCallback(() => {
    void fetchLeadsRef.current({ silent: true });
    void fetchRealSummaryStatsRef.current();
    if (showMyStatsModal) void fetchMyStats();
  }, 650);

  useRealtimeTables(
    'pipeline-page:realtime',
    [
      // Main lead sources (new + legacy)
      { table: 'leads', handler: scheduleRealtimeRefresh },
      { table: 'leads_lead', handler: scheduleRealtimeRefresh },
      // Follow ups displayed in columns
      { table: 'follow_ups', handler: scheduleRealtimeRefresh },
      // Stats depend on stage change log
      { table: 'leads_leadstage', handler: scheduleRealtimeRefresh },
      // Lists/columns depend on related meetings for some rows
      { table: 'meetings', handler: scheduleRealtimeRefresh },
      // Avatars/names/roles can change
      { table: 'tenants_employee', handler: scheduleRealtimeRefresh },
    ],
    {
      enabled:
        isOwnPipelineTab &&
        pipelineIdentityReady &&
        !!currentUserEmployeeId &&
        !!currentUserFullName?.trim(),
      resubscribeKey: pipelineMode,
    },
  );

  // Get signed agreement leads
  const signedAgreementLeads = useMemo(() => {
    return leads.filter(isSignedAgreementLead);
  }, [leads]);

  /**
   * Interaction + meeting metrics behind the Last interaction column and the summary boxes.
   * Derived from the interaction tables (the denormalised lead columns are unreliable), so it
   * loads after the rows are already on screen.
   */
  const metricsKey = useMemo(() => leads.map((lead) => lead.id).join(','), [leads]);

  useEffect(() => {
    if (!isOwnPipelineTab || leads.length === 0) return;

    const cached = pipelineMetricsCache[pipelineMode];
    if (cached && cached.key === metricsKey) {
      setMetricsState(cached);
      return;
    }

    const newIds: string[] = [];
    const legacyIds: string[] = [];
    leads.forEach((lead) => {
      const id = String(lead.id);
      if (lead.lead_type === 'legacy' || id.startsWith('legacy_')) {
        legacyIds.push(id.replace(/^legacy_/, ''));
      } else {
        newIds.push(id);
      }
    });

    let cancelled = false;
    void fetchPipelineLeadMetrics(newIds, legacyIds)
      .then((metrics) => {
        pipelineMetricsCache[pipelineMode] = { key: metricsKey, metrics };
        if (!cancelled) setMetricsState({ key: metricsKey, metrics });
      })
      .catch((error) => console.warn('Pipeline: lead metrics failed', error));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metricsKey, isOwnPipelineTab, pipelineMode]);

  /** True once the metrics for exactly these rows have arrived. */
  const metricsLoaded = metricsState.key === metricsKey;

  /** Each lead reduced to the shape the shared summary boxes count and filter on. */
  const summaryRowById = useMemo(() => {
    const map = new Map<string, PipelineSummaryRow>();
    const leadMetrics = metricsLoaded ? metricsState.metrics : null;
    leads.forEach((lead) => {
      const rowId = String(lead.id);
      const metrics = leadMetrics?.get(rowId);
      const rawValue = lead.balance ?? lead.total ?? 0;
      map.set(rowId, {
        follow_up: lead.next_followup ?? null,
        value_nis: convertToNIS(Number(rawValue) || 0, lead.balance_currency),
        last_interaction: metrics?.last_interaction ?? lead.latest_interaction ?? null,
        awaiting_reply: metrics?.awaiting_reply ?? false,
        next_meeting: metrics?.next_meeting ?? null,
        // The pipeline query already excludes inactive leads.
        is_inactive: false,
        created_at: lead.created_at ?? null,
      });
    });
    return map;
  }, [leads, metricsLoaded, metricsState]);

  const pipelineSummary = useMemo(
    () => summarizePipelineRows(Array.from(summaryRowById.values())),
    [summaryRowById],
  );

  // Remember how many leads each mode holds so both role tabs can show a count.
  useEffect(() => {
    if (!isOwnPipelineTab || isLoading) return;
    if (pipelineModeCounts[pipelineMode] === leads.length) return;
    pipelineModeCounts[pipelineMode] = leads.length;
    setModeCounts({ ...pipelineModeCounts });
  }, [leads.length, pipelineMode, isOwnPipelineTab, isLoading]);

  const openFollowUpModal = (lead: LeadForPipeline, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingFollowUpLead(lead);
    setFollowUpDraft(lead.next_followup ? lead.next_followup.slice(0, 10) : '');
  };

  const closeFollowUpModal = () => {
    if (savingFollowUp) return;
    holdPipelineScroll();
    setEditingFollowUpLead(null);
    setFollowUpDraft('');
    releasePipelineScroll();
  };

  const saveFollowUpDate = async () => {
    if (!editingFollowUpLead) return;
    const followUpUserId = currentUserId || userId;
    if (!followUpUserId) {
      toast.error('User not authenticated');
      return;
    }

    setSavingFollowUp(true);
    try {
      const leadId = String(editingFollowUpLead.id);
      const isLegacy = editingFollowUpLead.lead_type === 'legacy' || leadId.startsWith('legacy_');
      const actualLeadId = leadId.replace(/^legacy_/, '');
      const hasDate = Boolean(followUpDraft.trim());
      const dateValue = hasDate ? `${followUpDraft}T00:00:00Z` : null;

      const existingQuery = isLegacy
        ? supabase
            .from('follow_ups')
            .select('id')
            .eq('user_id', followUpUserId)
            .eq('lead_id', Number(actualLeadId))
            .is('new_lead_id', null)
            .order('date', { ascending: false })
            .limit(1)
            .maybeSingle()
        : supabase
            .from('follow_ups')
            .select('id')
            .eq('user_id', followUpUserId)
            .eq('new_lead_id', actualLeadId)
            .is('lead_id', null)
            .order('date', { ascending: false })
            .limit(1)
            .maybeSingle();

      const { data: existingFollowUp, error: existingError } = await existingQuery;
      if (existingError) throw existingError;

      if (hasDate) {
        if (existingFollowUp?.id) {
          const { error } = await supabase
            .from('follow_ups')
            .update({ date: dateValue })
            .eq('id', existingFollowUp.id);
          if (error) throw error;
          toast.success('Follow-up date updated');
        } else {
          const insertData: Record<string, unknown> = {
            user_id: followUpUserId,
            date: dateValue,
            created_at: new Date().toISOString(),
          };
          if (isLegacy) {
            insertData.lead_id = Number(actualLeadId);
            insertData.new_lead_id = null;
          } else {
            insertData.new_lead_id = actualLeadId;
            insertData.lead_id = null;
          }
          const { error } = await supabase.from('follow_ups').insert(insertData);
          if (error) throw error;
          toast.success('Follow-up date saved');
        }
      } else if (existingFollowUp?.id) {
        const { error } = await supabase.from('follow_ups').delete().eq('id', existingFollowUp.id);
        if (error) throw error;
        toast.success('Follow-up date cleared');
      }

      setLeads(prev =>
        prev.map(lead =>
          String(lead.id) === leadId
            ? { ...lead, next_followup: hasDate ? followUpDraft : null }
            : lead,
        ),
      );
      holdPipelineScroll();
      setEditingFollowUpLead(null);
      setFollowUpDraft('');
      releasePipelineScroll();
    } catch (error) {
      console.error('Failed to save follow-up date:', error);
      toast.error('Failed to save follow-up date');
    } finally {
      setSavingFollowUp(false);
    }
  };

  const filteredLeads = useMemo(() => {

    // If showing signed agreements, return all signed agreement leads
    if (showSignedAgreements) {
      return signedAgreementLeads;
    }
    
    // Start with all leads, excluding signed agreements
    let filtered = leads.filter(lead => !isSignedAgreementLead(lead));

    // Summary box selection (missed follow up, high value, ...)
    if (quickFilter) {
      filtered = filtered.filter(lead => {
        const row = summaryRowById.get(String(lead.id));
        return row ? matchesQuickFilter(row, quickFilter) : false;
      });
    }

    // Apply search filter
    if (searchQuery) {
      filtered = filtered.filter(lead => {
        const leadNameLower = lead.name.toLowerCase();
        const leadNumberLower = lead.lead_number.toLowerCase();
        const searchLower = searchQuery.toLowerCase();
        return leadNameLower.includes(searchLower) || leadNumberLower.includes(searchLower);
      });
    }
    
    // Apply date filters
    if (filterCreatedDateFrom || filterCreatedDateTo) {
      filtered = filtered.filter(lead => {
        const createdDate = format(parseISO(lead.created_at), 'yyyy-MM-dd');
        const matchesFrom = filterCreatedDateFrom ? createdDate >= filterCreatedDateFrom : true;
        const matchesTo = filterCreatedDateTo ? createdDate <= filterCreatedDateTo : true;
        return matchesFrom && matchesTo;
      });
    }
    
    // Apply label filter
    if (labelFilter) {
      filtered = filtered.filter(lead => lead.label === labelFilter);
    }
    
    // Apply status filters
    if (showUnassignedOnly) {
      filtered = filtered.filter(lead => isUnassignedLead(lead));
    }
    
    if (showLostInteractionsOnly) {
      filtered = filtered.filter(lead => hasLostInteractions(lead));
    }
    
    // Apply stage filter
    if (filterBy.startsWith('stage:')) {
      const selectedStageName = filterBy.replace('stage:', '');
      filtered = filtered.filter(lead => {
        if (!lead.stage) return false;
        const leadStageName = getStageName(lead.stage);
        return leadStageName === selectedStageName;
      });
    }
    
    // Apply other specific filters
    const today = new Date();
    today.setHours(0,0,0,0);
    
    if (filterBy === 'followup_missed') {
      // Only leads with a past follow up date, sorted by oldest first, then leads with no date
      const past = filtered.filter(lead => lead.next_followup && parseISO(lead.next_followup) < today)
        .sort((a, b) => parseISO(a.next_followup!).getTime() - parseISO(b.next_followup!).getTime());
      const noDate = filtered.filter(lead => !lead.next_followup);
      return [...past, ...noDate];
    } else if (filterBy === 'followup_upcoming') {
      // Only leads with a today/future follow up date, sorted by soonest first, then leads with no date
      const future = filtered.filter(lead => lead.next_followup && parseISO(lead.next_followup) >= today)
        .sort((a, b) => parseISO(a.next_followup!).getTime() - parseISO(b.next_followup!).getTime());
      const noDate = filtered.filter(lead => !lead.next_followup);
      
      return [...future, ...noDate];
    } else if (filterBy === 'commented') {
      // Only leads with at least one comment
      return filtered.filter(lead => lead.comments && lead.comments.length > 0);
    } else if (filterBy === 'top10_offer') {
      // Top 10 highest offer - convert to NIS for proper comparison across currencies
      return [...filtered]
        .filter(lead => lead.balance != null && lead.balance !== 0)
        .sort((a, b) => {
          const aValue = convertToNIS(a.balance ?? 0, a.balance_currency);
          const bValue = convertToNIS(b.balance ?? 0, b.balance_currency);
          return bValue - aValue; // Sort descending (highest first)
        })
        .slice(0, 10);
    } else if (filterBy === 'top10_probability') {
      // Top 10 highest probability
      return [...filtered]
        .filter(lead => typeof lead.probability === 'number')
        .sort((a, b) => (b.probability || 0) - (a.probability || 0))
        .slice(0, 10);
    }

    // Filter by country (exactly like SchedulerToolPage.tsx)
    if (filterCountry) {
      filtered = filtered.filter(lead => {
        const countryName = (lead as any).country || '';
        return countryName && countryName === filterCountry;
      });
    }

    // Filter by language
    if (filterLanguage) {
      filtered = filtered.filter(lead => {
        const languageName = getLanguageName(lead.language_id, lead.language);
        return languageName === filterLanguage;
      });
    }
    
    return filtered;
  }, [leads, showSignedAgreements, searchQuery, filterCreatedDateFrom, filterCreatedDateTo, filterBy, labelFilter, showUnassignedOnly, showLostInteractionsOnly, filterCountry, filterLanguage, allCountries, allLanguages, quickFilter, summaryRowById]);

  // Extract unique values from leads for filter dropdowns
    const availableCountries = useMemo(() => {
      const countrySet = new Set<string>();
      leads.forEach(lead => {
        const countryName = (lead as any).country;
        if (countryName && countryName !== '--' && countryName !== 'N/A' && countryName.trim() !== '') {
          countrySet.add(countryName);
        }
      });
      return Array.from(countrySet).sort();
    }, [leads]);

  const availableLanguages = useMemo(() => {
    const languageSet = new Set<string>();
    leads.forEach(lead => {
      const languageName = getLanguageName(lead.language_id, lead.language);
      if (languageName && languageName !== 'N/A') {
        languageSet.add(languageName);
      }
    });
    return Array.from(languageSet).sort();
  }, [leads, allLanguages]);

  const availableLabels = useMemo(() => {
    // Use labelTags from misc_leadtag table instead of extracting from leads
    // This ensures the dropdown shows all available tags, not just ones currently used
    return labelTags.length > 0 ? labelTags : [];
  }, [labelTags]);

  const handleSort = (column: 'created_at' | 'meeting_date' | 'stage' | 'offer' | 'probability' | 'total_applicants' | 'potential_applicants' | 'follow_up') => {
    if (sortColumn === column) {
      setSortConfig(prev => ({ ...prev, direction: prev.direction === 'asc' ? 'desc' : 'asc' }));
    } else {
      setSortConfig({ column, direction: 'desc' });
    }
  };

  const sortedLeads = useMemo(() => {
    let leadsToSort = [...filteredLeads];
    if (sortColumn) {
      leadsToSort.sort((a, b) => {
        let aValue, bValue;
        switch (sortColumn) {
          case 'created_at':
            aValue = a.created_at;
            bValue = b.created_at;
            break;
          case 'meeting_date':
            aValue = a.meetings[0]?.meeting_date || '';
            bValue = b.meetings[0]?.meeting_date || '';
            break;
          case 'stage':
            aValue = a.stage || '';
            bValue = b.stage || '';
            break;
          case 'offer':
            // Convert to NIS for proper comparison across currencies
            aValue = convertToNIS(a.balance ?? 0, a.balance_currency);
            bValue = convertToNIS(b.balance ?? 0, b.balance_currency);
            break;
          case 'probability':
            aValue = a.probability ?? 0;
            bValue = b.probability ?? 0;
            break;
          case 'total_applicants':
            aValue = a.number_of_applicants_meeting ?? 0;
            bValue = b.number_of_applicants_meeting ?? 0;
            break;
          case 'potential_applicants':
            aValue = a.potential_applicants_meeting ?? 0;
            bValue = b.potential_applicants_meeting ?? 0;
            break;
          case 'follow_up':
            aValue = a.next_followup ? new Date(a.next_followup).getTime() : 0;
            bValue = b.next_followup ? new Date(b.next_followup).getTime() : 0;
            break;
          case 'last_interaction': {
            const aLast = summaryRowById.get(String(a.id))?.last_interaction;
            const bLast = summaryRowById.get(String(b.id))?.last_interaction;
            aValue = aLast ? new Date(aLast).getTime() : 0;
            bValue = bLast ? new Date(bLast).getTime() : 0;
            break;
          }
          default:
            aValue = '';
            bValue = '';
        }
        if (sortColumn === 'created_at') {
          aValue = a.created_at;
          bValue = b.created_at;
        } else if (sortColumn === 'meeting_date') {
          aValue = a.meetings[0]?.meeting_date || '';
          bValue = b.meetings[0]?.meeting_date || '';
        }
        if (!aValue && !bValue) return 0;
        if (!aValue) return sortDirection === 'asc' ? -1 : 1;
        if (!bValue) return sortDirection === 'asc' ? 1 : -1;
        if (aValue < bValue) return sortDirection === 'asc' ? -1 : 1;
        if (aValue > bValue) return sortDirection === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return leadsToSort;
  }, [filteredLeads, sortColumn, sortDirection, summaryRowById]);

  // Calculate summary statistics (using real data from database)
  const summaryStats = useMemo(() => {
    // Count total leads in pipeline (excluding signed agreements)
    // Use sortedLeads to match exactly what's displayed (sortedLeads is just filteredLeads sorted)
    // sortedLeads already includes all filters:
    // - Database filters: eligible/eligibile, active status, scheduler/closer assignment, stage
    // - UI filters: search, date, country, language, etc.
    // - Sorting
    const displayedLeads = sortedLeads;
    const pipelineLeads = displayedLeads.filter(lead => !isSignedAgreementLead(lead));
    const totalLeads = pipelineLeads.length;

    // Use current user's personal count (deduplicated) for the purple card
    // This matches "My Stats" modal and Dashboard's top schedulers/closers
    const currentUserContractsSigned = realSummaryStats.currentUserContractsSigned;
    const currentUserMeetingsCreated = realSummaryStats.currentUserMeetingsCreated;

    // Use real data for top worker based on pipeline mode
    const topWorker = pipelineMode === 'closer' 
      ? realSummaryStats.topCloserName 
      : realSummaryStats.topSchedulerName;
    const topWorkerCount = pipelineMode === 'closer'
      ? realSummaryStats.topCloserCount
      : realSummaryStats.topSchedulerCount;

    return {
      contractsSigned: pipelineMode === 'closer' ? currentUserContractsSigned : currentUserMeetingsCreated,
      totalLeads,
      topWorker,
      topWorkerCount
    };
  }, [sortedLeads, pipelineMode, realSummaryStats]);

  const handleRowClick = (lead: LeadForPipeline, event?: React.MouseEvent) => {
    const isNewTab = event?.metaKey || event?.ctrlKey;
    
    // If Cmd/Ctrl is pressed, open lead in new tab
    if (isNewTab) {
      window.open(`/clients/${lead.lead_number}`, '_blank');
      return;
    }
    
    // Normal behavior: open drawer
    setSelectedLead(lead);
    setDrawerOpen(true);
    setNewComment('');
    fetchConversationsForLead(lead);
    fetchContactsForLead(lead);
  };

  // Fetch contacts for a lead
  const fetchContactsForLead = async (lead: LeadForPipeline) => {
    setContactsLoading(true);
    try {
      const isLegacyLead = lead.lead_type === 'legacy' || lead.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead ? lead.id.toString().replace('legacy_', '') : lead.id;
      
      let fetchedContacts: any[] = [];
      
      if (isLegacyLead) {
        // For legacy leads, fetch from lead_leadcontact and leads_contact tables
        const { data: leadContactsData, error: leadContactsError } = await supabase
          .from('lead_leadcontact')
          .select(`
            id,
            main,
            contact_id,
            lead_id
          `)
          .eq('lead_id', leadId);
        
        if (!leadContactsError && leadContactsData && leadContactsData.length > 0) {
          const contactIds = leadContactsData.map((lc: any) => lc.contact_id).filter(Boolean);
          
          if (contactIds.length > 0) {
            const { data: contactsData, error: contactsError } = await supabase
              .from('leads_contact')
              .select('id, name, phone, mobile, email, country_id')
              .in('id', contactIds);
            
            if (!contactsError && contactsData) {
              // Map contacts to their lead-contact relationships
              leadContactsData.forEach((leadContact: any) => {
                const contact = contactsData.find((c: any) => c.id === leadContact.contact_id);
                if (contact) {
                  fetchedContacts.push({
                    id: contact.id,
                    name: contact.name,
                    phone: contact.phone,
                    mobile: contact.mobile,
                    email: contact.email,
                    isMain: leadContact.main === 'true' || leadContact.main === true || leadContact.main === 't',
                    country_id: contact.country_id || null
                  });
                }
              });
            }
          }
        }
      } else {
        // For new leads, fetch from contacts table
        const { data: contactsData, error: contactsError } = await supabase
          .from('contacts')
          .select('id, name, phone, mobile, email, is_main_applicant, country_id')
          .eq('lead_id', leadId)
          .order('is_main_applicant', { ascending: false })
          .order('created_at', { ascending: true });
        
        if (!contactsError && contactsData) {
          fetchedContacts = contactsData.map((contact: any) => ({
            id: contact.id,
            name: contact.name,
            phone: contact.phone,
            mobile: contact.mobile,
            email: contact.email,
            isMain: contact.is_main_applicant || false,
            country_id: contact.country_id || null
          }));
        }
      }
      
      // Add main lead contact if available
      if (lead.email || lead.phone || lead.mobile) {
        fetchedContacts.unshift({
          id: 'main',
          name: lead.name,
          phone: lead.phone,
          mobile: lead.mobile,
          email: lead.email,
          isMain: true
        });
      }
      
      setContacts(fetchedContacts);
    } catch (error) {
      console.error('Error fetching contacts:', error);
      setContacts([]);
    } finally {
      setContactsLoading(false);
    }
  };

  // Fetch conversations for a lead (emails, whatsapp, manual interactions)
  const fetchConversationsForLead = async (lead: LeadForPipeline) => {
    setConversationsLoading(true);
    try {
      const isLegacyLead = lead.lead_type === 'legacy' || lead.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead ? lead.id.toString().replace('legacy_', '') : lead.id;
      
      // Fetch emails
      let emails: any[] = [];
      if (isLegacyLead) {
        const { data: emailData } = await supabase
          .from('emails')
          .select('id, message_id, sender_name, sender_email, recipient_list, subject, body_html, sent_at, direction')
          .eq('legacy_id', leadId)
          .order('sent_at', { ascending: false })
          .limit(10);
        emails = emailData || [];
      } else {
        const { data: emailData } = await supabase
          .from('emails')
          .select('id, message_id, sender_name, sender_email, recipient_list, subject, body_html, sent_at, direction')
          .eq('client_id', leadId)
          .order('sent_at', { ascending: false })
          .limit(10);
        emails = emailData || [];
      }
      
      // Fetch WhatsApp messages
      let whatsappMessages: any[] = [];
      if (!isLegacyLead) {
        const { data: whatsappData } = await supabase
          .from('whatsapp_messages')
          .select('id, message, sent_at, direction, sender_name, phone_number')
          .eq('lead_id', leadId)
          .order('sent_at', { ascending: false })
          .limit(10);
        whatsappMessages = whatsappData || [];
      }
      
      // Format conversations
      const formattedConversations: any[] = [];
      
      // Add emails
      emails.forEach((email: any) => {
        const bodyPreview = email.body_html 
          ? email.body_html.replace(/<[^>]*>/g, '').substring(0, 150)
          : email.subject || '';
        formattedConversations.push({
          id: email.message_id || email.id,
          type: 'email',
          content: bodyPreview,
          subject: email.subject,
          sender: email.sender_name || email.sender_email,
          timestamp: email.sent_at,
          direction: email.direction === 'outgoing' ? 'out' : 'in',
        });
      });
      
      // Add WhatsApp messages
      whatsappMessages.forEach((msg: any) => {
        formattedConversations.push({
          id: msg.id,
          type: 'whatsapp',
          content: msg.message,
          sender: msg.sender_name || 'Client',
          timestamp: msg.sent_at,
          direction: msg.direction,
        });
      });
      
      // Add manual interactions
      (lead.manual_interactions || []).forEach((interaction: any) => {
        formattedConversations.push({
          id: interaction.id || `manual_${interaction.raw_date}`,
          type: interaction.kind || 'contact',
          content: interaction.content,
          sender: interaction.employee || 'Employee',
          timestamp: interaction.raw_date,
          direction: interaction.direction || 'out',
        });
      });
      
      // Sort by timestamp descending
      formattedConversations.sort((a, b) => 
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
      
      setConversations(formattedConversations.slice(0, 10)); // Show latest 10
    } catch (error) {
      console.error('Error fetching conversations:', error);
      setConversations([]);
    } finally {
      setConversationsLoading(false);
    }
  };

  // Action handlers (from SchedulerToolPage)
  const handleCall = (lead: LeadForPipeline) => {
    const phoneNumber = lead.phone || lead.mobile;
    if (!phoneNumber) {
      toast.error('No phone number available for this lead');
      return;
    }

    // Only show modal for US numbers (country code +1)
    const normalizedPhone = phoneNumber.replace(/[\s\-\(\)]/g, '');
    const isUSNumber = normalizedPhone.startsWith('+1') || (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10);
    
    if (isUSNumber) {
      setCallPhoneNumber(phoneNumber);
      setCallLeadName(lead.name || '');
      setIsCallModalOpen(true);
    } else {
      // For non-US countries, call directly
      window.open(`tel:${phoneNumber}`, '_self');
    }
  };
  
  // Handle call for contacts
  const handleContactCall = (phoneNumber: string, contactName?: string) => {
    if (!phoneNumber) return;

    // Only show modal for US numbers (country code +1)
    const normalizedPhone = phoneNumber.replace(/[\s\-\(\)]/g, '');
    const isUSNumber = normalizedPhone.startsWith('+1') || (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10);
    
    if (isUSNumber) {
      setCallPhoneNumber(phoneNumber);
      setCallLeadName(contactName || '');
      setIsCallModalOpen(true);
    } else {
      // For non-US countries, call directly
      window.open(`tel:${phoneNumber}`, '_self');
    }
  };

  const handleEmail = (lead: LeadForPipeline) => {
    const actionLead = toPipelineActionLead({
      ...lead,
      navId: lead.lead_number || String(lead.id),
    });
    setRailLead(actionLead);
    setSelectedLead(lead);
    setIsContactEmailModalOpen(true);
    setOpenContactDropdown(null);
    setDropdownPosition(null);
  };

  const handleWhatsApp = (lead: LeadForPipeline) => {
    const actionLead = toPipelineActionLead({
      ...lead,
      navId: lead.lead_number || String(lead.id),
    });
    setRailLead(actionLead);
    setSelectedLead(lead);
    setIsContactWhatsAppModalOpen(true);
    setOpenContactDropdown(null);
    setDropdownPosition(null);
  };

  const closerToActionLead = (lead: LeadForPipeline): PipelineActionLead =>
    toPipelineActionLead({
      id: lead.id,
      navId: lead.lead_number || String(lead.id),
      name: lead.name,
      lead_number: lead.lead_number,
      phone: lead.phone,
      mobile: lead.mobile,
      email: lead.email,
      lead_type: lead.lead_type,
      created_at: lead.created_at,
      stage: lead.stage,
      facts: lead.facts,
      special_notes: lead.special_notes,
      next_followup: lead.next_followup,
      topic: lead.topic,
      language: lead.language,
      category: lead.category,
    });

  const runRailAction = async (action: PipelineRailAction, lead: PipelineActionLead) => {
    if (action === 'followup') return;
    setRailLead(lead);
    if (action === 'finance') setArmedAction(null);
    if (action === 'ai') {
      setFollowupLead(toPipelineFollowupLead(lead));
      return;
    }
    if (action === 'finance') {
      navigate(leadRoutePath(lead.navId, `?tab=${CLIENT_FINANCES_TAB}`));
      return;
    }
    const hydrated = await hydratePipelineActionLead(lead);
    setRailLead(hydrated);
    if (action === 'call') {
      const phoneNumber = hydrated.phone || hydrated.mobile;
      if (!phoneNumber) {
        toast.error('No phone number available for this lead');
        return;
      }
      const normalizedPhone = phoneNumber.replace(/[\s\-()]/g, '');
      const isUSNumber =
        normalizedPhone.startsWith('+1') ||
        (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10);
      if (isUSNumber) {
        setCallPhoneNumber(phoneNumber);
        setCallLeadName(hydrated.name || '');
        setIsCallModalOpen(true);
      } else {
        window.open(`tel:${phoneNumber}`, '_self');
      }
      return;
    }
    if (action === 'email') {
      setIsContactEmailModalOpen(true);
      return;
    }
    if (action === 'whatsapp') {
      setIsContactWhatsAppModalOpen(true);
    }
  };

  const handleRailButton = (action: PipelineRailAction) => {
    if (bulkStageMode) {
      setBulkStageMode(false);
      setBulkSelectedLeads([]);
      setBulkStageId('');
    }
    if (action !== 'followup') {
      setFollowupSelectedLeads([]);
      setFollowupActiveLead(null);
    }
    if (armedAction === action) {
      setArmedAction(null);
      if (action === 'followup') clearFollowupSelection();
      return;
    }
    setArmedAction(action);
  };

  const startBulkStageMode = useCallback(() => {
    setArmedAction(null);
    setRailLead(null);
    setSelectedRowId(null);
    setFollowupLead(null);
    setFollowupSelectedLeads([]);
    setFollowupActiveLead(null);
    setBulkStageMode(true);
    setSettingsOpen(true);
  }, []);

  const startFollowupSend = async () => {
    if (followupSelectedLeads.length === 0 || followupStarting) return;
    setFollowupStarting(true);
    try {
      const hydrated = await hydratePipelineActionLead(followupSelectedLeads[0]);
      const queue = [hydrated, ...followupSelectedLeads.slice(1)];
      followupQueueRef.current = queue;
      followupQueueIndexRef.current = 0;
      setFollowupQueue(queue);
      setFollowupQueueIndex(0);
      setFollowupActiveLead(hydrated);
    } catch (error) {
      console.error('Failed to start follow-up queue', error);
      toast.error('Could not open follow-up email');
    } finally {
      setFollowupStarting(false);
    }
  };

  const advanceFollowupQueue = async () => {
    const nextIndex = followupQueueIndexRef.current + 1;
    const queue = followupQueueRef.current;
    if (nextIndex >= queue.length) {
      toast.success(
        queue.length > 1 ? `Finished follow-ups for ${queue.length} leads` : 'Follow-up sent',
      );
      setArmedAction(null);
      clearFollowupSelection();
      return;
    }
    followupQueueIndexRef.current = nextIndex;
    setFollowupQueueIndex(nextIndex);
    try {
      const hydrated = await hydratePipelineActionLead(queue[nextIndex]);
      setFollowupActiveLead(hydrated);
    } catch (error) {
      console.error('Failed to open next follow-up', error);
      toast.error('Could not open the next lead');
    }
  };

  const cancelFollowupQueue = () => {
    setArmedAction(null);
    clearFollowupSelection();
  };

  useEffect(() => {
    if (!bulkStageMode) return;
    void fetchStageNames().then(() => setBulkStageOptions(listLeadStages()));
  }, [bulkStageMode]);

  const applyBulkStageChange = async () => {
    if (!bulkStageId || bulkSelectedLeads.length === 0 || bulkStageApplying) return;
    setBulkStageApplying(true);
    try {
      const { updated, failed } = await applyPipelineBulkStageChange(bulkSelectedLeads, bulkStageId);
      if (failed === 0) {
        toast.success(`Updated ${updated} lead${updated === 1 ? '' : 's'}`);
        clearBulkStageMode();
      } else {
        toast.error(`Updated ${updated}, ${failed} failed`);
      }
      setStageRefreshToken((value) => value + 1);
      if (isOwnPipelineTab) {
        void fetchLeadsRef.current({ silent: true });
      }
    } catch (error) {
      console.error('Bulk stage change failed', error);
      toast.error('Failed to update lead stages');
    } finally {
      setBulkStageApplying(false);
    }
  };

  const bulkStageControls = {
    selectedCount: bulkSelectedLeads.length,
    stages: bulkStageOptions,
    stageId: bulkStageId,
    applying: bulkStageApplying,
    onStageId: setBulkStageId,
    onApply: () => {
      void applyBulkStageChange();
    },
    onCancel: clearBulkStageMode,
  };

  const handlePipelineLeadChosen = (lead: PipelineActionLead, event?: React.MouseEvent) => {
    if (event && (event.metaKey || event.ctrlKey || event.button === 1)) {
      openLeadFromRowClick(event, lead.navId, navigate);
      return;
    }
    if (armedAction === 'followup') {
      setFollowupSelectedLeads((prev) => {
        const id = String(lead.id);
        if (prev.some((row) => String(row.id) === id)) {
          return prev.filter((row) => String(row.id) !== id);
        }
        return [...prev, lead];
      });
      return;
    }
    if (bulkStageMode) {
      setBulkSelectedLeads((prev) => {
        const id = String(lead.id);
        if (prev.some((row) => String(row.id) === id)) {
          return prev.filter((row) => String(row.id) !== id);
        }
        return [...prev, lead];
      });
      return;
    }
    if (railLead && String(railLead.id) === String(lead.id)) {
      setRailLead(null);
      setSelectedRowId(null);
      setFollowupLead(null);
      return;
    }
    setRailLead(lead);
    setSelectedRowId(lead.id);
    if (armedAction) {
      void runRailAction(armedAction, lead);
    }
  };

  const handleRowSelect = (leadId: string | number, event?: React.MouseEvent) => {
    const lead = leads.find((row) => String(row.id) === String(leadId));
    if (!lead) return;
    handlePipelineLeadChosen(closerToActionLead(lead), event);
  };

  const handleOpenClient = (leadId: string | number, event?: React.MouseEvent) => {
    const lead = leads.find((row) => String(row.id) === String(leadId));
    if (!lead) return;
    openLeadFromRowClick(event, lead.lead_number || lead.id, navigate);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setArmedAction(null);
      setSettingsOpen(false);
      clearBulkStageMode();
      clearFollowupSelection();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearBulkStageMode, clearFollowupSelection]);

  const handleTimeline = (lead: LeadForPipeline) => {
    navigate(`/clients/${lead.lead_number}?tab=interactions`);
  };

  const handleViewClient = (lead: LeadForPipeline, event?: React.MouseEvent) => {
    const isNewTab = event?.metaKey || event?.ctrlKey;
    
    if (isNewTab) {
      // Open in new tab
      window.open(`/clients/${lead.lead_number}`, '_blank');
      return;
    }
    
    // Normal navigation in same tab
    navigate(`/clients/${lead.lead_number}`);
  };

  const handleEditLead = (lead: LeadForPipeline) => {
    setSelectedLead(lead);
    setShowEditLeadDrawer(true);
  };

  const toggleContactDropdown = (leadId: string | number) => {
    console.log('🔽 Toggle dropdown for lead:', leadId);
    if (openContactDropdown === leadId) {
      setOpenContactDropdown(null);
      setDropdownPosition(null);
    } else {
      setOpenContactDropdown(leadId);
      // Calculate position for dropdown
      const button = contactButtonRefs.current[leadId];
      if (button) {
        const rect = button.getBoundingClientRect();
        setDropdownPosition({
          top: rect.top - 120, // Position above the button
          left: rect.right - 140 // Align right edge
        });
        console.log('📍 Dropdown position:', { top: rect.top - 120, left: rect.right - 140 });
      } else {
        console.error('❌ Button ref not found for lead:', leadId);
      }
    }
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setTimeout(() => setSelectedLead(null), 400);
  };

  const openContactDrawer = () => {
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const date = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear().toString().slice(-2)}`;
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    setNewContact({
      method: 'email',
      date,
      time,
      length: '',
      content: '',
      observation: '',
    });
    setContactDrawerOpen(true);
    setDrawerOpen(false);
  };

  const closeContactDrawer = () => {
    setContactDrawerOpen(false);
  };

  const handleNewContactChange = (field: string, value: string) => {
    setNewContact((prev) => ({ ...prev, [field]: value }));
  };

  const handleSaveContact = async () => {
    if (!selectedLead) return;

    const now = new Date();
    // Get current user's full name
    let currentUserFullName = 'Current User';
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.email) {
        const { data: userData } = await supabase
          .from('users')
          .select('full_name, name')
          .eq('email', user.email)
          .single();
        if (userData?.full_name) {
          currentUserFullName = userData.full_name;
        } else if (userData?.name) {
          currentUserFullName = userData.name;
        }
      }
    } catch (error) {
      console.error('Error fetching user info:', error);
    }

    const newInteraction = {
      id: `manual_${now.getTime()}`,
      date: newContact.date || now.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
      time: newContact.time || now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      raw_date: now.toISOString(),
      employee: currentUserFullName,
      direction: 'out',
      kind: newContact.method,
      length: newContact.length ? `${newContact.length}m` : '',
      content: newContact.content,
      observation: newContact.observation,
      editable: true,
    };

    try {
      const existingInteractions = selectedLead.manual_interactions || [];
      const updatedInteractions = [...existingInteractions, newInteraction];

      const { error: updateError } = await supabase
        .from('leads')
        .update({ manual_interactions: updatedInteractions })
        .eq('id', selectedLead.id);

      if (updateError) throw updateError;
      // Stage evaluation is handled automatically by database triggers
      
      // Update local state
      setSelectedLead({ ...selectedLead, manual_interactions: updatedInteractions });
      closeContactDrawer();
      void fetchLeads({ silent: true });
    } catch (error) {
      console.error('Error saving contact:', error);
    }
  };

  const handleAttachmentUpload = async (files: FileList) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      if (file.size > 4 * 1024 * 1024) continue;
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const content = e.target?.result as string;
          const base64Content = content.split(',')[1];
          if (!base64Content) return;
          setComposeAttachments(prev => [...prev, {
            name: file.name,
            contentType: file.type,
            contentBytes: base64Content
          }]);
        } catch (err) {}
      };
      reader.readAsDataURL(file);
    }
  };

  // MSAL hooks
  const { instance, accounts } = useMsal();

  // Fetch emails from Outlook/Graph when opening email modal
  const handleOpenEmailModal = async () => {
    setIsEmailModalOpen(true);
    if (!selectedLead || !instance || !accounts[0]) return;
    setEmailsLoading(true);
    try {
      const tokenResponse = await acquireToken(instance, accounts[0]);
      await syncClientEmails(tokenResponse.accessToken, selectedLead);
      // Fetch emails from DB for this lead
      const { data } = await supabase.from('emails').select('*').eq('client_id', selectedLead.id).order('sent_at', { ascending: false });
      setEmails(data || []);
    } catch (e) {
      // Optionally show error
    }
    setEmailsLoading(false);
  };

  // Helper to acquire token, falling back to popup if needed
  const acquireToken = async (instance: IPublicClientApplication, account: AccountInfo) => {
    try {
      return await instance.acquireTokenSilent({ ...loginRequest, account });
    } catch (error) {
      if (error instanceof InteractionRequiredAuthError) {
        return await instance.acquireTokenPopup({ ...loginRequest, account });
      }
      throw error;
    }
  };

  // Microsoft Graph API: Fetch emails for a client and sync to DB
  async function syncClientEmails(token: string, lead: LeadForPipeline) {
    if (!lead.email || !lead.lead_number) return;
    const searchQuery = `"${lead.lead_number}" OR "${lead.email}"`;
    const url = `https://graph.microsoft.com/v1.0/me/messages?$search=${encodeURIComponent(searchQuery)}&$top=50&$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,conversationId,hasAttachments`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        ConsistencyLevel: 'eventual'
      }
    });
    if (!res.ok) return;
    const json = await res.json();
    const messages: any[] = json.value || [];
    const clientMessages = messages.filter((msg: any) =>
      (msg.subject && msg.subject.includes(lead.lead_number)) ||
      (msg.from?.emailAddress?.address.toLowerCase() === lead.email!.toLowerCase()) ||
      (msg.toRecipients || []).some((r: any) => r.emailAddress.address.toLowerCase() === lead.email!.toLowerCase()) ||
      (msg.ccRecipients || []).some((r: any) => r.emailAddress.address.toLowerCase() === lead.email!.toLowerCase())
    );
    if (clientMessages.length === 0) return;
    clientMessages.sort((a: any, b: any) => new Date(b.receivedDateTime).getTime() - new Date(a.receivedDateTime).getTime());
    // No attachments for now
    const emailsToUpsert = clientMessages.map((msg: any) => ({
      message_id: msg.id,
      client_id: lead.id,
      thread_id: msg.conversationId,
      sender_name: msg.from?.emailAddress?.name,
      sender_email: msg.from?.emailAddress?.address,
      recipient_list: (msg.toRecipients || []).map((r: any) => r.emailAddress.address).join(', '),
      subject: msg.subject,
      body_preview: msg.body?.content || '',
      sent_at: msg.receivedDateTime,
      direction: msg.from?.emailAddress?.address.toLowerCase().includes('lawoffice.org.il') ? 'outgoing' : 'incoming',
      attachments: null,
    }));
    await upsertEmailsKeepExistingLeadLinks(emailsToUpsert);
  };

  // Set default subject when opening compose drawer
  useEffect(() => {
    if (showCompose && selectedLead) {
      const defaultSubject = `[${selectedLead.lead_number}] - ${selectedLead.name} - ${selectedLead.topic || ''}`;
      setComposeSubject(defaultSubject);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showCompose, selectedLead]);

  // Send email via Microsoft Graph (copied from InteractionsTab)
  async function sendClientEmail(token: string, subject: string, body: string, lead: LeadForPipeline, senderName: string, attachments: { name: string; contentType: string; contentBytes: string }[]) {
    const htmlBody = convertBodyToHtml(body);
    const { getCurrentUserEmailSignature, inlineSignatureImagesForSend } = await import('../lib/emailSignature');
    const userSignature = await getCurrentUserEmailSignature();
    let signatureHtml = '';
    const inlineAttachments: Array<{
      name: string;
      contentType: string;
      contentBytes: string;
      contentId: string;
      isInline: true;
    }> = [];
    if (userSignature) {
      const inlined = await inlineSignatureImagesForSend(userSignature);
      signatureHtml = `<div><br></div><div><br></div><div data-email-signature="1">${inlined.html}</div>`;
      inlineAttachments.push(...inlined.inlineAttachments);
    }
    const fullBody = htmlBody + signatureHtml;
    const messageAttachments = [
      ...attachments.map(att => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: att.name,
        contentType: att.contentType,
        contentBytes: att.contentBytes,
      })),
      ...inlineAttachments.map(att => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: att.name,
        contentType: att.contentType,
        contentBytes: att.contentBytes,
        contentId: att.contentId,
        isInline: true,
      })),
    ];
    const draftMessage = {
      subject,
      body: { contentType: 'HTML', content: fullBody },
      toRecipients: [{ emailAddress: { address: lead.email! } }],
      attachments: messageAttachments.length > 0 ? messageAttachments : undefined,
    };
    // 1. Create a draft message to get its ID
    const createDraftUrl = `https://graph.microsoft.com/v1.0/me/messages`;
    const draftRes = await fetch(createDraftUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(draftMessage),
    });
    if (!draftRes.ok) {
      throw new Error('Failed to create email draft.');
    }
    const createdDraft = await draftRes.json();
    const messageId = createdDraft.id;
    if (!messageId) {
      throw new Error('Could not get message ID from draft.');
    }
    // 2. Send the draft message
    const sendUrl = `https://graph.microsoft.com/v1.0/me/messages/${messageId}/send`;
    const sendRes = await fetch(sendUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!sendRes.ok) {
      throw new Error('Failed to send email.');
    }
    return createdDraft;
  }

  // Helper to get current user's name
  async function fetchCurrentUserName() {
    const { data: { user } } = await supabase.auth.getUser();
    if (user && user.email) {
      const { data, error } = await supabase
        .from('users')
        .select('full_name')
        .eq('email', user.email)
        .single();
      if (!error && data?.full_name) {
        return data.full_name;
      }
      return user.email;
    }
    return 'Unknown';
  }

  // Helper function to clean up text formatting
  const formatNoteText = (text: string): string => {
    if (!text) return '';
    return text
      .replace(/\\r\\n/g, '\n')
      .replace(/\\r/g, '\n')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim();
  };

  // EditButtons component
  const EditButtons = ({ isEditing, onEdit, onSave, onCancel, editButtonClassName, editIconClassName }: { 
    isEditing: boolean; 
    onEdit: () => void; 
    onSave: () => void; 
    onCancel: () => void;
    editButtonClassName?: string;
    editIconClassName?: string;
  }) => (
    <div className="flex gap-2">
      {isEditing ? (
        <>
          <button 
            className="btn btn-circle btn-ghost btn-sm"
            onClick={onSave}
          >
            <CheckIcon className="w-4 h-4 text-success" />
          </button>
          <button 
            className="btn btn-circle btn-ghost btn-sm"
            onClick={onCancel}
          >
            <XMarkIcon className="w-4 h-4 text-error" />
          </button>
        </>
      ) : (
        <>
          <button 
            className={`${editButtonClassName || 'btn btn-ghost btn-sm'}`}
            onClick={onEdit}
          >
            <PencilSquareIcon className={`w-4 h-4 ${editIconClassName || ''}`} />
          </button>
        </>
      )}
    </div>
  );

  // Handler to save facts
  const handleSaveFacts = async (leadId: string | number, facts: string) => {
    try {
      const lead = leads.find(l => l.id === leadId);
      if (!lead) return;

      const userName = await fetchCurrentUserName();
      const tableName = lead.lead_type === 'legacy' ? 'leads_lead' : 'leads';
      const dbField = lead.lead_type === 'legacy' ? 'description' : 'facts';
      const clientId = lead.lead_type === 'legacy' 
        ? (typeof leadId === 'string' ? parseInt(leadId.replace('legacy_', '')) : leadId)
        : leadId;

      const updateData: any = {
        [dbField]: formatNoteText(facts),
      };

      // Add tracking columns if they exist
      if (lead.lead_type === 'legacy') {
        updateData.description_last_edited_by = userName;
        updateData.description_last_edited_at = new Date().toISOString();
      } else {
        updateData.facts_last_edited_by = userName;
        updateData.facts_last_edited_at = new Date().toISOString();
      }

      const { error } = await supabase
        .from(tableName)
        .update(updateData)
        .eq('id', clientId);

      if (error) throw error;

      // Update local state
      setLeads(prev => prev.map(l => 
        l.id === leadId 
          ? { ...l, facts: formatNoteText(facts) }
          : l
      ));

      // Clear editing state
      setEditingFields(prev => {
        const newState = { ...prev };
        if (newState[leadId]) {
          delete newState[leadId].facts;
          if (Object.keys(newState[leadId]).length === 0) {
            delete newState[leadId];
          }
        }
        return newState;
      });
      setEditValues(prev => {
        const newState = { ...prev };
        if (newState[leadId]) {
          delete newState[leadId].facts;
          if (Object.keys(newState[leadId]).length === 0) {
            delete newState[leadId];
          }
        }
        return newState;
      });
    } catch (error) {
      console.error('Error saving facts:', error);
      alert('Failed to save facts');
    }
  };

  // Handler to save special notes
  const handleSaveSpecialNotes = async (leadId: string | number, specialNotes: string) => {
    try {
      const lead = leads.find(l => l.id === leadId);
      if (!lead) return;

      const userName = await fetchCurrentUserName();
      const tableName = lead.lead_type === 'legacy' ? 'leads_lead' : 'leads';
      const clientId = lead.lead_type === 'legacy' 
        ? (typeof leadId === 'string' ? parseInt(leadId.replace('legacy_', '')) : leadId)
        : leadId;

      const updateData: any = {
        special_notes: formatNoteText(specialNotes),
        special_notes_last_edited_by: userName,
        special_notes_last_edited_at: new Date().toISOString(),
      };

      const { error } = await supabase
        .from(tableName)
        .update(updateData)
        .eq('id', clientId);

      if (error) throw error;

      // Update local state
      setLeads(prev => prev.map(l => 
        l.id === leadId 
          ? { ...l, special_notes: formatNoteText(specialNotes) }
          : l
      ));

      // Clear editing state
      setEditingFields(prev => {
        const newState = { ...prev };
        if (newState[leadId]) {
          delete newState[leadId].special_notes;
          if (Object.keys(newState[leadId]).length === 0) {
            delete newState[leadId];
          }
        }
        return newState;
      });
      setEditValues(prev => {
        const newState = { ...prev };
        if (newState[leadId]) {
          delete newState[leadId].special_notes;
          if (Object.keys(newState[leadId]).length === 0) {
            delete newState[leadId];
          }
        }
        return newState;
      });
    } catch (error) {
      console.error('Error saving special notes:', error);
      alert('Failed to save special notes');
    }
  };

  // Handler to add comment in collapsible section
  const handleAddCommentInCollapsible = async (leadId: string | number, commentText: string) => {
    if (!commentText.trim()) return;

    try {
      const lead = leads.find(l => l.id === leadId);
      if (!lead) return;

      const now = new Date().toISOString();
      const userName = await fetchCurrentUserName();
      const newCommentObj = { text: commentText.trim(), timestamp: now, user: userName };
      const updatedComments = [...(lead.comments || []), newCommentObj];

      const tableName = lead.lead_type === 'legacy' ? 'leads_lead' : 'leads';
      const clientId = lead.lead_type === 'legacy' 
        ? (typeof leadId === 'string' ? parseInt(leadId.replace('legacy_', '')) : leadId)
        : leadId;

      const { error } = await supabase
        .from(tableName)
        .update({ comments: updatedComments })
        .eq('id', clientId);

      if (error) throw error;

      // Update local state
      setLeads(prev => prev.map(l => 
        l.id === leadId 
          ? { ...l, comments: updatedComments }
          : l
      ));

      // Clear comment editing state
      setEditingComments(prev => {
        const newSet = new Set(prev);
        newSet.delete(leadId);
        return newSet;
      });
      setNewCommentValues(prev => {
        const newState = { ...prev };
        delete newState[leadId];
        return newState;
      });
    } catch (error) {
      console.error('Error adding comment:', error);
      alert('Failed to add comment');
    }
  };

  // Add comment to lead
  const handleAddComment = async () => {
    if (!selectedLead || !newComment.trim()) return;
    setCommentSubmitting(true);
    const now = new Date().toISOString();
    const userName = await fetchCurrentUserName();
    const newCommentObj = { text: newComment.trim(), timestamp: now, user: userName };
    const updatedComments = [...(selectedLead.comments || []), newCommentObj];
    try {
      if (selectedLead.lead_type === 'legacy') {
        // For legacy leads, extract numeric ID and update leads_lead table
        const numericId = typeof selectedLead.id === 'string' ? parseInt(selectedLead.id.replace('legacy_', '')) : selectedLead.id;
        const { error } = await supabase
          .from('leads_lead')
          .update({ comments: updatedComments })
          .eq('id', numericId);
        if (error) throw error;
      } else {
        // For new leads
        const { error } = await supabase
          .from('leads')
          .update({ comments: updatedComments })
          .eq('id', selectedLead.id);
        if (error) throw error;
      }
      
      setSelectedLead({ ...selectedLead, comments: updatedComments });
      setNewComment('');
      // Optionally refresh leads
      setLeads(leads => leads.map(l => l.id === selectedLead.id ? { ...l, comments: updatedComments } : l));
    } catch (err) {
      console.error('Error adding comment:', err);
      // Optionally show error
    }
    setCommentSubmitting(false);
  };

  const handleLabelChange = async (leadId: number | string, label: string) => {
    setLabelSubmitting(true);
    try {
      // Determine which table to update based on lead type
      const lead = leads.find(l => l.id === leadId);
      if (!lead) return;

      if (lead.lead_type === 'legacy') {
        // For legacy leads, we need to extract the numeric ID
        const numericId = typeof leadId === 'string' ? parseInt(leadId.replace('legacy_', '')) : leadId;
        const { error } = await supabase
          .from('leads_lead')
          .update({ label })
          .eq('id', numericId);
        if (error) throw error;
      } else {
        // For new leads
        const { error } = await supabase
          .from('leads')
          .update({ label })
          .eq('id', leadId);
        if (error) throw error;
      }
      
      setLeads(leads => leads.map(l => l.id === leadId ? { ...l, label } : l));
      setLabelDropdownOpen(null);
    } catch (err) {
      console.error('Error updating label:', err);
      // Optionally show error
    }
    setLabelSubmitting(false);
  };

  // Fetch real summary statistics from database (last 30 days)
  const fetchRealSummaryStats = async () => {
    try {
      // Calculate date 30 days ago
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysAgoStr = thirtyDaysAgo.toISOString();

      // Fetch contracts signed (stage = 60) from last 30 days
      const { data: contractsSignedData, error: contractsError } = await supabase
        .from('leads_leadstage')
        .select(`
          id,
          stage,
          date,
          creator_id,
          lead_id,
          newlead_id
        `)
        .eq('stage', 60)
        .gte('date', thirtyDaysAgoStr);

      if (contractsError) {
        console.error('Error fetching contracts signed:', contractsError);
      }

      // Fetch meetings created (stage = 20) from last 30 days
      const { data: meetingsCreatedData, error: meetingsError } = await supabase
        .from('leads_leadstage')
        .select(`
          id,
          stage,
          date,
          creator_id,
          lead_id,
          newlead_id
        `)
        .eq('stage', 20)
        .gte('date', thirtyDaysAgoStr);

      if (meetingsError) {
        console.error('Error fetching meetings created:', meetingsError);
      }

      // Process contracts signed - deduplicate by lead ID
      const closerCounts: Record<number, Set<string>> = {}; // Use Set to track unique leads per closer

      // Separate contracts with creator_id and without
      const contractsWithCreator = (contractsSignedData || []).filter(c => c.creator_id);
      const contractsWithoutCreator = (contractsSignedData || []).filter(c => !c.creator_id);

      // Count contracts with creator_id (deduplicated by lead)
      contractsWithCreator.forEach(contract => {
        const creatorId = contract.creator_id;
        if (creatorId) {
          if (!closerCounts[creatorId]) {
            closerCounts[creatorId] = new Set();
          }
          const leadKey = contract.newlead_id 
            ? `new_${contract.newlead_id}` 
            : contract.lead_id 
              ? `legacy_${contract.lead_id}` 
              : null;
          if (leadKey) {
            closerCounts[creatorId].add(leadKey);
          }
        }
      });

      // Batch fetch leads for contracts without creator_id
      const newLeadIds = contractsWithoutCreator.map(c => c.newlead_id).filter(Boolean);
      const legacyLeadIds = contractsWithoutCreator.map(c => c.lead_id).filter(Boolean);

      // Fetch new leads in batch
      if (newLeadIds.length > 0) {
        const { data: newLeads } = await supabase
          .from('leads')
          .select('id, closer')
          .in('id', newLeadIds);

        if (newLeads) {
          // Get unique closer names
          const closerNames = [...new Set(newLeads.map(l => l.closer).filter(Boolean))];
          
          // Fetch employee IDs for these closer names
          if (closerNames.length > 0) {
            const { data: employees } = await supabase
              .from('tenants_employee')
              .select('id, display_name')
              .in('display_name', closerNames);

            // Create a map of closer name to employee ID
            const closerNameToId: Record<string, number> = {};
            employees?.forEach(emp => {
              if (emp.display_name) {
                closerNameToId[emp.display_name] = emp.id;
              }
            });

            // Count contracts by closer (deduplicated by lead)
            contractsWithoutCreator.forEach(contract => {
              if (contract.newlead_id) {
                const lead = newLeads.find(l => l.id === contract.newlead_id);
                if (lead?.closer) {
                  // Try to find closer ID from the map
                  let closerId = closerNameToId[lead.closer];
                  
                  // If not found and it matches current user's name, use current user's employee ID
                  if (!closerId && currentUserFullName && currentUserEmployeeId && lead.closer === currentUserFullName) {
                    closerId = currentUserEmployeeId;
                  }
                  
                  if (closerId) {
                    if (!closerCounts[closerId]) {
                      closerCounts[closerId] = new Set();
                    }
                    closerCounts[closerId].add(`new_${contract.newlead_id}`);
                  }
                }
              }
            });
          }
        }
      }

      // Fetch legacy leads in batch
      if (legacyLeadIds.length > 0) {
        const { data: legacyLeads } = await supabase
          .from('leads_lead')
          .select('id, closer_id')
          .in('id', legacyLeadIds);

        if (legacyLeads) {
          // Count contracts by closer_id (deduplicated by lead)
          contractsWithoutCreator.forEach(contract => {
            if (contract.lead_id) {
              const lead = legacyLeads.find(l => l.id === contract.lead_id);
              if (lead?.closer_id) {
                if (!closerCounts[lead.closer_id]) {
                  closerCounts[lead.closer_id] = new Set();
                }
                closerCounts[lead.closer_id].add(`legacy_${contract.lead_id}`);
              }
            }
          });
        }
      }

      // Calculate total unique contracts (deduplicated across all closers)
      const allUniqueContractLeads = new Set<string>();
      Object.values(closerCounts).forEach(leadSet => {
        leadSet.forEach(leadKey => allUniqueContractLeads.add(leadKey));
      });
      const contractsCount = allUniqueContractLeads.size;

      // Find top closer (count unique leads)
      let topCloserId: number | null = null;
      let topCloserCount = 0;
      Object.entries(closerCounts).forEach(([closerIdStr, leadSet]) => {
        const closerId = parseInt(closerIdStr);
        const uniqueCount = leadSet.size;
        if (uniqueCount > topCloserCount) {
          topCloserCount = uniqueCount;
          topCloserId = closerId;
        }
      });

      // Fetch top closer name
      let topCloserName = 'N/A';
      if (topCloserId) {
        const { data: closerEmployee, error: closerError } = await supabase
          .from('tenants_employee')
          .select('id, display_name')
          .eq('id', topCloserId)
          .single();

        if (!closerError && closerEmployee?.display_name) {
          topCloserName = closerEmployee.display_name;
        } else {
          topCloserName = `Employee ${topCloserId}`;
        }
      }

      // Process meetings created - deduplicate by lead ID
      const schedulerCounts: Record<number, Set<string>> = {}; // Use Set to track unique leads per scheduler

      // Separate meetings with creator_id and without
      const meetingsWithCreator = (meetingsCreatedData || []).filter(m => m.creator_id);
      const meetingsWithoutCreator = (meetingsCreatedData || []).filter(m => !m.creator_id);

      // Count meetings with creator_id (deduplicated by lead)
      meetingsWithCreator.forEach(meeting => {
        const creatorId = meeting.creator_id;
        if (creatorId) {
          if (!schedulerCounts[creatorId]) {
            schedulerCounts[creatorId] = new Set();
          }
          const leadKey = meeting.newlead_id 
            ? `new_${meeting.newlead_id}` 
            : meeting.lead_id 
              ? `legacy_${meeting.lead_id}` 
              : null;
          if (leadKey) {
            schedulerCounts[creatorId].add(leadKey);
          }
        }
      });

      // Batch fetch leads for meetings without creator_id
      const newLeadIdsForMeetings = meetingsWithoutCreator.map(m => m.newlead_id).filter(Boolean);
      const legacyLeadIdsForMeetings = meetingsWithoutCreator.map(m => m.lead_id).filter(Boolean);

      // Fetch new leads in batch
      if (newLeadIdsForMeetings.length > 0) {
        const { data: newLeadsForMeetings } = await supabase
          .from('leads')
          .select('id, scheduler')
          .in('id', newLeadIdsForMeetings);

        if (newLeadsForMeetings) {
          // Get unique scheduler names
          const schedulerNames = [...new Set(newLeadsForMeetings.map(l => l.scheduler).filter(Boolean))];
          
          // Fetch employee IDs for these scheduler names
          if (schedulerNames.length > 0) {
            const { data: employees } = await supabase
              .from('tenants_employee')
              .select('id, display_name')
              .in('display_name', schedulerNames);

            // Create a map of scheduler name to employee ID
            const schedulerNameToId: Record<string, number> = {};
            employees?.forEach(emp => {
              if (emp.display_name) {
                schedulerNameToId[emp.display_name] = emp.id;
              }
            });

            // Also ensure current user is in the map if their name is in the scheduler names
            // This handles cases where the name lookup might have failed
            if (currentUserFullName && currentUserEmployeeId && schedulerNames.includes(currentUserFullName)) {
              schedulerNameToId[currentUserFullName] = currentUserEmployeeId;
            }

            // Count meetings by scheduler (deduplicated by lead)
            meetingsWithoutCreator.forEach(meeting => {
              if (meeting.newlead_id) {
                const lead = newLeadsForMeetings.find(l => l.id === meeting.newlead_id);
                if (lead?.scheduler) {
                  // Try to find scheduler ID from the map
                  let schedulerId = schedulerNameToId[lead.scheduler];
                  
                  // If not found and it matches current user's name, use current user's employee ID
                  if (!schedulerId && lead.scheduler === currentUserFullName && currentUserEmployeeId) {
                    schedulerId = currentUserEmployeeId;
                  }
                  
                  if (schedulerId) {
                    if (!schedulerCounts[schedulerId]) {
                      schedulerCounts[schedulerId] = new Set();
                    }
                    schedulerCounts[schedulerId].add(`new_${meeting.newlead_id}`);
                  }
                }
              }
            });
          }
        }
      }

      // Fetch legacy leads in batch
      if (legacyLeadIdsForMeetings.length > 0) {
        const { data: legacyLeadsForMeetings } = await supabase
          .from('leads_lead')
          .select('id, meeting_scheduler_id')
          .in('id', legacyLeadIdsForMeetings);

        if (legacyLeadsForMeetings) {
          // Count meetings by meeting_scheduler_id (deduplicated by lead)
          meetingsWithoutCreator.forEach(meeting => {
            if (meeting.lead_id) {
              const lead = legacyLeadsForMeetings.find(l => l.id === meeting.lead_id);
              if (lead?.meeting_scheduler_id) {
                if (!schedulerCounts[lead.meeting_scheduler_id]) {
                  schedulerCounts[lead.meeting_scheduler_id] = new Set();
                }
                schedulerCounts[lead.meeting_scheduler_id].add(`legacy_${meeting.lead_id}`);
              }
            }
          });
        }
      }

      // Calculate total unique meetings (deduplicated across all schedulers)
      const allUniqueMeetingLeads = new Set<string>();
      Object.values(schedulerCounts).forEach(leadSet => {
        leadSet.forEach(leadKey => allUniqueMeetingLeads.add(leadKey));
      });
      const meetingsCount = allUniqueMeetingLeads.size;

      // Find top scheduler (count unique leads)
      let topSchedulerId: number | null = null;
      let topSchedulerCount = 0;
      Object.entries(schedulerCounts).forEach(([schedulerIdStr, leadSet]) => {
        const schedulerId = parseInt(schedulerIdStr);
        const uniqueCount = leadSet.size;
        if (uniqueCount > topSchedulerCount) {
          topSchedulerCount = uniqueCount;
          topSchedulerId = schedulerId;
        }
      });

      // Fetch top scheduler name
      let topSchedulerName = 'N/A';
      if (topSchedulerId) {
        const { data: schedulerEmployee, error: schedulerError } = await supabase
          .from('tenants_employee')
          .select('id, display_name')
          .eq('id', topSchedulerId)
          .single();

        if (!schedulerError && schedulerEmployee?.display_name) {
          topSchedulerName = schedulerEmployee.display_name;
        } else {
          topSchedulerName = `Employee ${topSchedulerId}`;
        }
      }

      // Get current user's personal counts (deduplicated)
      const currentUserContractsCount = currentUserEmployeeId 
        ? (closerCounts[currentUserEmployeeId]?.size || 0)
        : 0;
      const currentUserMeetingsCount = currentUserEmployeeId
        ? (schedulerCounts[currentUserEmployeeId]?.size || 0)
        : 0;

      setRealSummaryStats({
        contractsSigned: contractsCount,
        meetingsCreated: meetingsCount,
        topCloserId,
        topCloserName,
        topCloserCount,
        topSchedulerId,
        topSchedulerName,
        topSchedulerCount,
        currentUserContractsSigned: currentUserContractsCount,
        currentUserMeetingsCreated: currentUserMeetingsCount
      });
    } catch (error) {
      console.error('Error fetching real summary stats:', error);
    }
  };

  const fetchRealSummaryStatsRef = useRef(fetchRealSummaryStats);
  useEffect(() => {
    fetchRealSummaryStatsRef.current = fetchRealSummaryStats;
  }, [fetchRealSummaryStats]);

  useRefetchOnVisible({
    enabled:
      isOwnPipelineTab && pipelineIdentityReady && !!currentUserEmployeeId && !!currentUserFullName?.trim(),
    staleMs: getMobileAwareCacheTtlMs(PIPELINE_LEADS_STALE_MS, 45_000),
    lastFetchedAtRef: pipelineLastFetchedAtRef,
    onRefetch: () => {
      void fetchLeadsRef.current({ silent: true });
      void fetchRealSummaryStatsRef.current();
    },
  });

  // Fetch real summary stats when user info is available
  useEffect(() => {
    if (currentUserEmployeeId && currentUserFullName) {
      fetchRealSummaryStats();
    }
  }, [currentUserEmployeeId, currentUserFullName]);

  // Fetch user's personal stats (contracts signed for closer, meetings created for scheduler)
  // Uses the exact same logic as fetchRealSummaryStats to ensure consistency
  const fetchMyStats = async () => {
    setLoadingMyStats(true);
    try {
      if (!currentUserEmployeeId || !currentUserFullName) {
        console.error('User employee ID or full name not available');
        setLoadingMyStats(false);
        return;
      }

      // Calculate date 30 days ago
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysAgoStr = thirtyDaysAgo.toISOString();

      // Determine which stage to fetch based on pipeline mode
      const targetStage = pipelineMode === 'closer' ? 60 : 20; // 60 = contracts signed, 20 = meetings created

      // Fetch stage changes from last 30 days (same as fetchRealSummaryStats)
      const { data: stageChanges, error: stageError } = await supabase
        .from('leads_leadstage')
        .select(`
          id,
          stage,
          date,
          creator_id,
          lead_id,
          newlead_id
        `)
        .eq('stage', targetStage)
        .gte('date', thirtyDaysAgoStr);

      if (stageError) {
        console.error('Error fetching stage changes:', stageError);
        setLoadingMyStats(false);
        return;
      }

      // Use the EXACT same logic as fetchRealSummaryStats
      let roleCounts: Record<number, Set<string>> = {}; // Use Set to track unique leads per employee

      if (pipelineMode === 'closer') {
        // For closer: use the same logic as fetchRealSummaryStats for contracts signed
        const contractsWithCreator = (stageChanges || []).filter(c => c.creator_id);
        const contractsWithoutCreator = (stageChanges || []).filter(c => !c.creator_id);

        // Count contracts with creator_id (deduplicated by lead)
        contractsWithCreator.forEach(contract => {
          const creatorId = contract.creator_id;
          if (creatorId) {
            if (!roleCounts[creatorId]) {
              roleCounts[creatorId] = new Set();
            }
            const leadKey = contract.newlead_id 
              ? `new_${contract.newlead_id}` 
              : contract.lead_id 
                ? `legacy_${contract.lead_id}` 
                : null;
            if (leadKey) {
              roleCounts[creatorId].add(leadKey);
            }
          }
        });

        // Batch fetch leads for contracts without creator_id
        const newLeadIds = contractsWithoutCreator.map(c => c.newlead_id).filter(Boolean);
        const legacyLeadIds = contractsWithoutCreator.map(c => c.lead_id).filter(Boolean);

        if (newLeadIds.length > 0) {
          const { data: newLeads } = await supabase
            .from('leads')
            .select('id, closer')
            .in('id', newLeadIds);

          if (newLeads) {
            const closerNames = [...new Set(newLeads.map(l => l.closer).filter(Boolean))];
            
            if (closerNames.length > 0) {
              const { data: employees } = await supabase
                .from('tenants_employee')
                .select('id, display_name')
                .in('display_name', closerNames);

              const closerNameToId: Record<string, number> = {};
              employees?.forEach(emp => {
                if (emp.display_name) {
                  closerNameToId[emp.display_name] = emp.id;
                }
              });

              contractsWithoutCreator.forEach(contract => {
                if (contract.newlead_id) {
                  const lead = newLeads.find(l => l.id === contract.newlead_id);
                  if (lead?.closer && closerNameToId[lead.closer]) {
                    const closerId = closerNameToId[lead.closer];
                    if (!roleCounts[closerId]) {
                      roleCounts[closerId] = new Set();
                    }
                    roleCounts[closerId].add(`new_${contract.newlead_id}`);
                  }
                }
              });
            }
          }
        }

        if (legacyLeadIds.length > 0) {
          const { data: legacyLeads } = await supabase
            .from('leads_lead')
            .select('id, closer_id')
            .in('id', legacyLeadIds);

          if (legacyLeads) {
            contractsWithoutCreator.forEach(contract => {
              if (contract.lead_id) {
                const lead = legacyLeads.find(l => l.id === contract.lead_id);
                if (lead?.closer_id) {
                  if (!roleCounts[lead.closer_id]) {
                    roleCounts[lead.closer_id] = new Set();
                  }
                  roleCounts[lead.closer_id].add(`legacy_${contract.lead_id}`);
                }
              }
            });
          }
        }
      } else {
        // For scheduler: use the EXACT same logic as fetchRealSummaryStats for meetings created
        const meetingsWithCreator = (stageChanges || []).filter(m => m.creator_id);
        const meetingsWithoutCreator = (stageChanges || []).filter(m => !m.creator_id);

        // Count meetings with creator_id (deduplicated by lead)
        meetingsWithCreator.forEach(meeting => {
          const creatorId = meeting.creator_id;
          if (creatorId) {
            if (!roleCounts[creatorId]) {
              roleCounts[creatorId] = new Set();
            }
            const leadKey = meeting.newlead_id 
              ? `new_${meeting.newlead_id}` 
              : meeting.lead_id 
                ? `legacy_${meeting.lead_id}` 
                : null;
            if (leadKey) {
              roleCounts[creatorId].add(leadKey);
            }
          }
        });

        // Batch fetch leads for meetings without creator_id
        const newLeadIdsForMeetings = meetingsWithoutCreator.map(m => m.newlead_id).filter(Boolean);
        const legacyLeadIdsForMeetings = meetingsWithoutCreator.map(m => m.lead_id).filter(Boolean);

        if (newLeadIdsForMeetings.length > 0) {
          const { data: newLeadsForMeetings } = await supabase
            .from('leads')
            .select('id, scheduler')
            .in('id', newLeadIdsForMeetings);

          if (newLeadsForMeetings) {
            const schedulerNames = [...new Set(newLeadsForMeetings.map(l => l.scheduler).filter(Boolean))];
            
            if (schedulerNames.length > 0) {
              const { data: employees } = await supabase
                .from('tenants_employee')
                .select('id, display_name')
                .in('display_name', schedulerNames);

              const schedulerNameToId: Record<string, number> = {};
              employees?.forEach(emp => {
                if (emp.display_name) {
                  schedulerNameToId[emp.display_name] = emp.id;
                }
              });

              meetingsWithoutCreator.forEach(meeting => {
                if (meeting.newlead_id) {
                  const lead = newLeadsForMeetings.find(l => l.id === meeting.newlead_id);
                  if (lead?.scheduler && schedulerNameToId[lead.scheduler]) {
                    const schedulerId = schedulerNameToId[lead.scheduler];
                    if (!roleCounts[schedulerId]) {
                      roleCounts[schedulerId] = new Set();
                    }
                    roleCounts[schedulerId].add(`new_${meeting.newlead_id}`);
                  }
                }
              });
            }
          }
        }

        if (legacyLeadIdsForMeetings.length > 0) {
          const { data: legacyLeadsForMeetings } = await supabase
            .from('leads_lead')
            .select('id, meeting_scheduler_id')
            .in('id', legacyLeadIdsForMeetings);

          if (legacyLeadsForMeetings) {
            meetingsWithoutCreator.forEach(meeting => {
              if (meeting.lead_id) {
                const lead = legacyLeadsForMeetings.find(l => l.id === meeting.lead_id);
                if (lead?.meeting_scheduler_id) {
                  if (!roleCounts[lead.meeting_scheduler_id]) {
                    roleCounts[lead.meeting_scheduler_id] = new Set();
                  }
                  roleCounts[lead.meeting_scheduler_id].add(`legacy_${meeting.lead_id}`);
                }
              }
            });
          }
        }
      }

      // Get current user's unique leads from the same structure
      const userLeadSet = roleCounts[currentUserEmployeeId] || new Set<string>();
      const userUniqueLeads = Array.from(userLeadSet);

      // Group by date for daily stats
      const dailyCounts: Record<string, Set<string>> = {};
      
      // Get the dates for each unique lead
      const userStageChanges = (stageChanges || []).filter(change => {
        const leadKey = change.newlead_id 
          ? `new_${change.newlead_id}` 
          : change.lead_id 
            ? `legacy_${change.lead_id}` 
            : null;
        return leadKey && userUniqueLeads.includes(leadKey);
      });

      // For each unique lead, get the most recent date
      const leadDates: Record<string, string> = {};
      userStageChanges.forEach(change => {
        const leadKey = change.newlead_id 
          ? `new_${change.newlead_id}` 
          : change.lead_id 
            ? `legacy_${change.lead_id}` 
            : null;
        
        if (leadKey && change.date) {
          const changeDate = new Date(change.date).toISOString().split('T')[0];
          if (!leadDates[leadKey] || changeDate > leadDates[leadKey]) {
            leadDates[leadKey] = changeDate;
          }
        }
      });

      // Group by date
      Object.entries(leadDates).forEach(([leadKey, date]) => {
        if (!dailyCounts[date]) {
          dailyCounts[date] = new Set();
        }
        dailyCounts[date].add(leadKey);
      });

      // Convert to array and sort by date
      const dailyStats = Object.entries(dailyCounts)
        .map(([date, leadSet]) => ({ date, count: leadSet.size }))
        .sort((a, b) => a.date.localeCompare(b.date));

      setMyStatsData({
        total: userLeadSet.size, // Count unique leads - matches the logic in fetchRealSummaryStats
        dailyStats
      });
    } catch (error) {
      console.error('Error fetching my stats:', error);
    } finally {
      setLoadingMyStats(false);
    }
  };

  // Fetch stats when modal opens
  useEffect(() => {
    if (showMyStatsModal && currentUserEmployeeId && currentUserFullName) {
      fetchMyStats();
    }
  }, [showMyStatsModal, pipelineMode, currentUserEmployeeId, currentUserFullName]);

  // Fetch user id and full name on mount — JOIN to tenants_employee, with fallbacks so the pipeline never fails to resolve
  const userSelectWithJoin = `
    id,
    full_name,
    email,
    employee_id,
    is_superuser,
    tenants_employee!users_employee_id_fkey(
      id,
      display_name,
      bonuses_role
    )
  `;
  useEffect(() => {
    (async () => {
      try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        setUserId(user?.id || null);

        const fallbackName = user?.email?.split('@')[0] || user?.email || 'User';
        if (authError) {
          console.warn('Pipeline: auth getUser warning', authError);
          setCurrentUserFullName(fallbackName);
          return;
        }

        if (!user?.id) {
          setCurrentUserFullName(fallbackName);
          return;
        }

        // 1) Try with JOIN (users_employee_id_fkey) — use maybeSingle() so we don't throw
        let { data: userData, error: userError } = await supabase
          .from('users')
          .select(userSelectWithJoin)
          .eq('auth_id', user.id)
          .maybeSingle();

        // 2) If no row or error, fallback: by email
        if ((userError || !userData) && user.email) {
          const byEmail = await supabase
            .from('users')
            .select(userSelectWithJoin)
            .eq('email', user.email)
            .maybeSingle();
          if (byEmail.data) {
            userData = byEmail.data;
            userError = byEmail.error;
          }
        }

        // 3) If JOIN failed (e.g. wrong FK name), fallback: users without join
        if (!userData) {
          const byAuth = await supabase
            .from('users')
            .select('id, full_name, email, employee_id, is_superuser')
            .eq('auth_id', user.id)
            .maybeSingle();
          if (byAuth.data) {
            userData = byAuth.data as any;
          } else if (user.email) {
            const byEmail = await supabase
              .from('users')
              .select('id, full_name, email, employee_id, is_superuser')
              .eq('email', user.email)
              .maybeSingle();
            if (byEmail.data) userData = byEmail.data as any;
          }
        }

        const finalUserData = userData as any;
        if (!finalUserData) {
          setCurrentUserFullName(fallbackName);
          if (userError) console.warn('Pipeline: user fetch', userError);
          return;
        }

        if (finalUserData.is_superuser !== undefined) {
          setIsSuperUser(finalUserData.is_superuser === true || finalUserData.is_superuser === 'true' || finalUserData.is_superuser === 1);
        }

        const joinedEmployee = Array.isArray(finalUserData.tenants_employee)
          ? finalUserData.tenants_employee[0]
          : finalUserData.tenants_employee;

        const empId = finalUserData.employee_id;
        let resolvedEmployeeId: number | null = null;
        if (empId != null && typeof empId === 'number') {
          resolvedEmployeeId = empId;
        } else if (empId != null && typeof empId === 'string' && /^\d+$/.test(empId)) {
          resolvedEmployeeId = parseInt(empId, 10);
        }

        signedInIdentityRef.current = {
          userId: finalUserData.id ? String(finalUserData.id) : null,
          employeeId: resolvedEmployeeId,
          fullName:
            finalUserData.full_name ||
            joinedEmployee?.display_name ||
            finalUserData.email ||
            fallbackName,
        };

        if (viewAs?.employeeId) {
          setCurrentUserId(viewAs.userId);
          setCurrentUserEmployeeId(viewAs.employeeId);
          setCurrentUserFullName(viewAs.fullName || viewAs.displayName);
        } else {
          if (finalUserData.id) {
            setCurrentUserId(finalUserData.id);
          }
          setCurrentUserEmployeeId(resolvedEmployeeId);
          setCurrentUserFullName(signedInIdentityRef.current.fullName);
        }

        // Bonus role: from JOIN first, else fetch by employee_id
        if (joinedEmployee?.bonuses_role != null) {
          setCurrentUserBonusRole(joinedEmployee.bonuses_role);
        } else if (finalUserData.employee_id != null) {
          const { data: empRow } = await supabase
            .from('tenants_employee')
            .select('bonuses_role')
            .eq('id', finalUserData.employee_id)
            .maybeSingle();
          if (empRow?.bonuses_role != null) {
            setCurrentUserBonusRole(empRow.bonuses_role);
          }
        }
      } catch (error) {
        console.warn('Pipeline: user/employee resolve error', error);
        setCurrentUserFullName('User');
      } finally {
        setPipelineIdentityReady(true);
      }
    })();
  }, []);

  // Set default pipeline mode based on bonus role (only on a first visit this session).
  useEffect(() => {
    if (!pipelineIdentityReady || pipelineModeInitialized) return;
    setPipelineModeInitialized(true);
    if (pipelineRoleDefaultApplied) return;
    pipelineRoleDefaultApplied = true;
    try {
      if (sessionStorage.getItem('persisted_state_pipelinePage_tab')) return;
    } catch {
      return;
    }
    if (currentUserBonusRole === 's') {
      setPipelineMode('scheduler');
      setActiveTab('scheduler');
    }
  }, [pipelineIdentityReady, currentUserBonusRole, pipelineModeInitialized, setPipelineMode, setActiveTab]);

  useEffect(() => {
    const signedIn = signedInIdentityRef.current;
    if (!signedIn || !pipelineIdentityReady) return;
    if (viewAs?.employeeId) {
      setCurrentUserId(viewAs.userId);
      setCurrentUserEmployeeId(viewAs.employeeId);
      setCurrentUserFullName(viewAs.fullName || viewAs.displayName);
      return;
    }
    setCurrentUserId(signedIn.userId);
    setCurrentUserEmployeeId(signedIn.employeeId);
    setCurrentUserFullName(signedIn.fullName);
  }, [viewAs, pipelineIdentityReady]);

  useEffect(() => {
    if (pipelineIdentityReady && !isSuperUser && viewAs) setViewAs(null);
  }, [pipelineIdentityReady, isSuperUser, viewAs, setViewAs]);

  // Helper function to add highlight to user_highlights table
  const handleHighlight = async (lead: LeadForPipeline) => {
    try {
      // Get current user's auth_id
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        console.error('No user found');
        return;
      }

      // Get user's id from users table
      const { data: userData, error: userError } = await supabase
        .from('users')
        .select('id')
        .eq('auth_id', user.id)
        .single();

      if (userError || !userData) {
        console.error('Error fetching user ID:', userError);
        return;
      }

      const currentUserId = userData.id;
      const leadNumber = lead.lead_number || '';

      // Check if highlight already exists
      let existingHighlight;
      if (lead.lead_type === 'legacy') {
        const numericId = typeof lead.id === 'string' ? parseInt(lead.id.replace('legacy_', '')) : lead.id;
        const { data } = await supabase
          .from('user_highlights')
          .select('id')
          .eq('user_id', currentUserId)
          .eq('lead_id', numericId)
          .maybeSingle();
        existingHighlight = data;
      } else {
        const { data } = await supabase
          .from('user_highlights')
          .select('id')
          .eq('user_id', currentUserId)
          .eq('new_lead_id', lead.id)
          .maybeSingle();
        existingHighlight = data;
      }

      if (existingHighlight) {
        // Highlight already exists
        return;
      }

      // Insert new highlight
      const highlightData: any = {
        user_id: currentUserId,
        lead_number: leadNumber,
      };

      if (lead.lead_type === 'legacy') {
        const numericId = typeof lead.id === 'string' ? parseInt(lead.id.replace('legacy_', '')) : lead.id;
        highlightData.lead_id = numericId;
      } else {
        highlightData.new_lead_id = lead.id;
      }

      const { error: insertError } = await supabase
        .from('user_highlights')
        .insert([highlightData]);

      if (insertError) {
        console.error('Error adding highlight:', insertError);
        return;
      }

      // Dispatch event to refresh HighlightsPanel
      window.dispatchEvent(new CustomEvent('highlights:added'));
    } catch (error) {
      console.error('Error in handleHighlight:', error);
    }
  };

  // Fetch leads for assignment modal
  const fetchAssignmentLeads = async () => {
    setAssignmentLoading(true);
    try {
      const twoWeeksAgo = new Date();
      twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
      const twoWeeksAgoISO = twoWeeksAgo.toISOString();

      // Define allowed stage IDs based on pipeline mode (same as main pipeline)
      const allowedAssignmentStageIds = pipelineMode === 'closer'
        ? ['20', '21', '30', '40', '50', '55', '60', '70']
        : ['10', '15', '20', '21', '30', '40', '50'];
      
      // Fetch new leads for assignment
      let newLeadsQuery = supabase
        .from('leads')
        .select(`
          id,
          lead_number,
          name,
          created_at,
          expert,
          manager,
          scheduler,
          closer,
          topic,
          category,
          category_id,
          stage,
          number_of_applicants_meeting,
          potential_applicants_meeting,
          balance,
          balance_currency,
          probability,
          next_followup,
          email,
          phone,
          comments,
          label,
          unactivated_at,
          latest_interaction,
          language,
          meetings (
            meeting_date
          )
        `)
        .is('unactivated_at', null) // Only fetch leads where unactivated_at is NULL
        .in('stage', allowedAssignmentStageIds); // Only fetch specific stages (same as main pipeline)
      
      // For scheduler pipeline, also filter by eligible (same as main pipeline)
      // For closer pipeline, no eligible filter (same as main pipeline)
      if (pipelineMode !== 'closer') {
        newLeadsQuery = newLeadsQuery.eq('eligible', true);
      }

      // Assignment-specific filters: Show all leads that are unassigned OR have lost interactions
      // We'll filter out current user's leads in-memory after fetching
      newLeadsQuery = newLeadsQuery.or(`closer.is.null,closer.eq."",scheduler.is.null,scheduler.eq."",latest_interaction.is.null,latest_interaction.lt.${twoWeeksAgoISO}`);
      
      const { data: newLeadsDataRaw, error: newLeadsError } = await newLeadsQuery.order('created_at', { ascending: false });

      if (newLeadsError) {
        console.error('Error fetching new leads for assignment:', newLeadsError);
        throw newLeadsError;
      }
      
      // Filter out leads already assigned to the current user
      const newLeadsData = (newLeadsDataRaw || []).filter(lead => {
        if (pipelineMode === 'closer') {
          // Exclude if already assigned to current user as closer
          if (lead.closer === currentUserFullName) {
            return false; // Exclude this lead
          }
        } else {
          // Exclude if already assigned to current user as scheduler
          if (lead.scheduler === currentUserFullName) {
            return false; // Exclude this lead
          }
        }
        return true; // Include this lead
      });
      
      console.log('🔍 Assignment Debug - New leads after filtering:', {
        beforeFilter: newLeadsDataRaw?.length || 0,
        afterFilter: newLeadsData.length,
        currentUser: currentUserFullName,
        pipelineMode
      });

      // Define allowed stage IDs for legacy assignment based on pipeline mode (same as main pipeline)
      const allowedLegacyAssignmentStageIds = pipelineMode === 'closer'
        ? [20, 21, 30, 40, 50, 55, 60, 70]
        : [10, 15, 20, 21, 30, 40, 50];
      
      // Fetch legacy leads for assignment
      // Use smaller limit and simpler query to avoid timeout
      let legacyLeadsQuery = supabase
        .from('leads_lead')
            .select(`
              id,
              name,
              cdate,
              stage,
              closer_id,
              meeting_scheduler_id,
              total,
              currency_id,
              probability,
              phone,
              email,
              next_followup,
              no_of_applicants,
              potential_applicants,
              comments,
              label,
              status,
              latest_interaction,
              category_id,
              topic,
              eligibile,
              language_id
            `)
        .limit(200) // Reduced limit for assignment to improve performance
        .eq('status', 0); // Only fetch leads where status is 0
      
      // Apply stage filter
      legacyLeadsQuery = legacyLeadsQuery.in('stage', allowedLegacyAssignmentStageIds); // Only fetch specific stages (same as main pipeline)
      
      // For assignment leads, don't filter by eligible - show all assignable leads
      // (The eligible filter is only for the main pipeline view, not for assignment)
      
      console.log('🔍 Assignment Debug - Building legacy query:', {
        pipelineMode,
        stages: allowedLegacyAssignmentStageIds,
        hasEligibleFilter: false, // No eligible filter for assignment
        queryChain: 'status=0, stage IN (...), no eligible filter'
      });

      // Apply assignment filters with timeout protection
      // Don't filter by current user - show all assignable leads
      // Remove all OR conditions from database query to avoid timeout, filter in-memory instead
      const legacyLeadsPromise = (async () => {
        console.log('🔍 Assignment Debug - Legacy query filters:', {
          pipelineMode,
          allowedStages: allowedLegacyAssignmentStageIds,
          eligibleFilter: 'none (showing all assignable leads)'
        });
        
        // Just fetch with basic filters (no OR conditions) to avoid timeout
        const { data, error } = await legacyLeadsQuery.order('cdate', { ascending: false });
        
        if (error) {
          console.error('🔍 Assignment Debug - Legacy query error:', error);
          throw error;
        }
        
        console.log('🔍 Assignment Debug - Legacy leads fetched from DB:', {
          count: data?.length || 0,
          sampleData: data?.slice(0, 3).map(l => ({
            id: l.id,
            name: l.name,
            stage: l.stage,
            eligibile: l.eligibile,
            closer_id: l.closer_id,
            meeting_scheduler_id: l.meeting_scheduler_id,
            latest_interaction: l.latest_interaction
          }))
        });
        
        if (!data || data.length === 0) {
          console.log('🔍 Assignment Debug - No legacy leads returned from query');
          return [];
        }
        
        // Filter in-memory: unassigned OR lost interactions
        // Exclude leads already assigned to the current user
        // For legacy leads: scheduler is stored in meeting_scheduler_id (bigint), closer is stored in closer_id (bigint)
        const twoWeeksAgoMs = twoWeeksAgo.getTime();
        const filtered = data.filter(lead => {
          // Exclude if assigned to current user (employee ID match)
          if (pipelineMode === 'closer') {
            // Closer is stored as employee ID (bigint) in closer_id for legacy leads
            if (lead.closer_id === currentUserEmployeeId || lead.closer_id === Number(currentUserEmployeeId)) {
              return false; // Exclude - already assigned to current user as closer
            }
          } else {
            // Scheduler is stored as employee ID (bigint) in meeting_scheduler_id for legacy leads
            if (lead.meeting_scheduler_id === currentUserEmployeeId || lead.meeting_scheduler_id === Number(currentUserEmployeeId)) {
              return false; // Exclude - already assigned to current user as scheduler
            }
          }
          
          // Include if unassigned (no closer or scheduler)
          const isUnassigned = !lead.closer_id && !lead.meeting_scheduler_id;
          if (isUnassigned) return true;
          
          // Include if no interaction or interaction is older than 2 weeks
          if (!lead.latest_interaction) return true;
          const interactionDate = new Date(lead.latest_interaction).getTime();
          return interactionDate < twoWeeksAgoMs;
        });
        
        console.log('🔍 Assignment Debug - Legacy leads after in-memory filtering:', {
          beforeFilter: data.length,
          afterFilter: filtered.length,
          currentUserEmployeeId,
          pipelineMode,
          sampleFiltered: filtered.slice(0, 3).map(l => ({
            id: l.id,
            name: l.name,
            isUnassigned: !l.closer_id && !l.meeting_scheduler_id,
            closer_id: l.closer_id,
            meeting_scheduler_id: l.meeting_scheduler_id,
            hasOldInteraction: l.latest_interaction ? new Date(l.latest_interaction).getTime() < twoWeeksAgoMs : true
          }))
        });
        
        return filtered;
      })();

      // Add timeout wrapper - fail gracefully after 5 seconds
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Query timeout')), 5000);
      });

      let legacyLeadsData;
      try {
        legacyLeadsData = await Promise.race([legacyLeadsPromise, timeoutPromise]) as any[];
      } catch (legacyLeadsError: any) {
        if (legacyLeadsError.message === 'Query timeout') {
          console.warn('⚠️ Legacy leads assignment query timed out, returning empty results');
          legacyLeadsData = [];
        } else {
          console.error('Error fetching legacy leads for assignment:', legacyLeadsError);
          legacyLeadsData = []; // Return empty array instead of throwing to allow new leads to display
        }
      }

      // Fetch currency data for legacy leads
      const currencyIds = legacyLeadsData?.map(lead => lead.currency_id).filter(id => id !== null) || [];
      let currencyMap: Record<number, string> = {};
      
      if (currencyIds.length > 0) {
        const { data: currencyData, error: currencyError } = await supabase
          .from('accounting_currencies')
          .select('id, iso_code')
          .in('id', currencyIds);
        
        if (!currencyError && currencyData) {
          currencyMap = currencyData.reduce((acc, curr) => {
            acc[curr.id] = curr.iso_code;
            return acc;
          }, {} as Record<number, string>);
        }
      }

      // Note: Category handling is now done via getCategoryName function using allCategories state

      // Process new leads with proper category handling
      const processedNewLeads = (newLeadsData || []).map((lead: any) => ({
        ...lead,
        category: getCategoryName(lead.category_id, lead.category), // Use proper category handling
        meetings: lead.meetings || [],
        lead_type: 'new' as const,
        // New leads use language text column directly
        language: lead.language || null,
        language_id: null // New leads don't use language_id
      }));


      // Process legacy leads
      const processedLegacyLeads = (legacyLeadsData || []).map(lead => {
        const currencyCode = currencyMap[lead.currency_id] || null;
        
        return {
          id: `legacy_${lead.id}`,
          lead_number: lead.id?.toString() || '',
          name: lead.name || '',
          created_at: lead.cdate || new Date().toISOString(),
          expert: lead.closer_id,
          topic: lead.topic,
          category: getCategoryName(lead.category_id), // Use proper category handling
          handler_notes: [],
          expert_notes: [],
          meetings: [],
          onedrive_folder_link: null,
          stage: lead.stage?.toString() || '',
          number_of_applicants_meeting: lead.no_of_applicants,
          potential_applicants_meeting: lead.potential_applicants,
          balance: lead.total,
          balance_currency: currencyCode,
          probability: typeof lead.probability === 'string' ? parseFloat(lead.probability) : lead.probability,
          eligibility_status: null,
          next_followup: lead.next_followup,
          manual_interactions: [],
          email: lead.email,
          mobile: null,
          phone: lead.phone,
          comments: lead.comments || [],
          label: lead.label || null,
          highlighted_by: [],
          latest_interaction: lead.latest_interaction,
          lead_type: 'legacy' as const,
          meeting_manager_id: lead.meeting_scheduler_id,
          meeting_lawyer_id: null,
          category_id: lead.category_id, // Preserve the original category_id
          total: lead.total,
          meeting_total_currency_id: null,
          expert_id: lead.closer_id,
          language_id: lead.language_id || null,
          language: null // Legacy leads use language_id, not language text
        };
      });

      

      // Combine and sort all leads
      const allAssignmentLeads = [...processedNewLeads, ...processedLegacyLeads].sort((a, b) => 
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Fetch tags for all assignment leads
      await fetchTagsForLeads(allAssignmentLeads);

      setAssignmentLeads(allAssignmentLeads as LeadForPipeline[]);
    } catch (error) {
      console.error('Error fetching assignment leads:', error);
      setAssignmentLeads([]);
    }
    setAssignmentLoading(false);
  };

  // Sort assignment leads
  const sortedAssignmentLeads = useMemo(() => {
    let leadsToSort = [...assignmentLeads];
    
    // Apply search filter
    if (assignmentSearchQuery) {
      leadsToSort = leadsToSort.filter(lead => {
        const leadNameLower = lead.name.toLowerCase();
        const leadNumberLower = lead.lead_number.toLowerCase();
        const searchLower = assignmentSearchQuery.toLowerCase();
        return leadNameLower.includes(searchLower) || leadNumberLower.includes(searchLower);
      });
    }
    
    // Apply stage filter
    if (assignmentStageFilter) {
      leadsToSort = leadsToSort.filter(lead => {
        if (!lead.stage) return false;
        const leadStageName = getStageName(lead.stage);
        return leadStageName === assignmentStageFilter;
      });
    }
    
    // Apply status filters
    if (showUnassignedOnly) {
      leadsToSort = leadsToSort.filter(lead => isUnassignedLead(lead));
    }
    
    if (showLostInteractionsOnly) {
      leadsToSort = leadsToSort.filter(lead => hasLostInteractions(lead));
    }
    
    // Apply sorting
    if (assignmentSortColumn) {
      leadsToSort.sort((a, b) => {
        let aValue, bValue;
        if (assignmentSortColumn === 'created_at') {
          aValue = a.created_at;
          bValue = b.created_at;
        } else if (assignmentSortColumn === 'offer') {
          // Convert to NIS for proper comparison across currencies
          const aBalance = typeof a.balance === 'number' ? a.balance : (typeof a.balance === 'string' ? parseFloat(a.balance) || 0 : 0);
          const bBalance = typeof b.balance === 'number' ? b.balance : (typeof b.balance === 'string' ? parseFloat(b.balance) || 0 : 0);
          aValue = convertToNIS(aBalance, a.balance_currency);
          bValue = convertToNIS(bBalance, b.balance_currency);
        } else if (assignmentSortColumn === 'probability') {
          aValue = a.probability || 0;
          bValue = b.probability || 0;
        }
        
        if (!aValue && !bValue) return 0;
        if (!aValue) return assignmentSortDirection === 'asc' ? -1 : 1;
        if (!bValue) return assignmentSortDirection === 'asc' ? 1 : -1;
        if (aValue < bValue) return assignmentSortDirection === 'asc' ? -1 : 1;
        if (aValue > bValue) return assignmentSortDirection === 'asc' ? 1 : -1;
        return 0;
      });
    }
    
    return leadsToSort;
  }, [assignmentLeads, assignmentSearchQuery, assignmentStageFilter, assignmentSortColumn, assignmentSortDirection, showUnassignedOnly, showLostInteractionsOnly]);

  // Handle assignment sort
  const handleAssignmentSort = (column: 'created_at' | 'offer' | 'probability') => {
    if (assignmentSortColumn === column) {
      setAssignmentSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setAssignmentSortColumn(column);
      setAssignmentSortDirection('desc');
    }
  };

  // Assign current user to a lead
  const handleAssignToLead = async (lead: LeadForPipeline) => {
    setAssigningLead(lead.id.toString());
    try {
      if (lead.lead_type === 'legacy') {
        // For legacy leads: scheduler is stored in meeting_scheduler_id (bigint), closer is stored in closer_id (bigint)
        const numericId = typeof lead.id === 'string' ? parseInt(lead.id.replace('legacy_', '')) : lead.id;
        
        if (pipelineMode === 'closer') {
          // Assign as closer using employee ID (bigint) - matches RolesTab.tsx behavior
          const { error } = await supabase
            .from('leads_lead')
            .update({ closer_id: currentUserEmployeeId })
            .eq('id', numericId);
          
          if (error) throw error;
        } else {
          // Assign as scheduler using employee ID (bigint) - matches RolesTab.tsx behavior
          const { error } = await supabase
            .from('leads_lead')
            .update({ meeting_scheduler_id: currentUserEmployeeId })
            .eq('id', numericId);
          
          if (error) throw error;
        }
      } else {
        // For new leads: scheduler and closer are stored as strings (display names) - matches RolesTab.tsx behavior
        if (pipelineMode === 'closer') {
          // Assign as closer using display name (string)
          const { error } = await supabase
            .from('leads')
            .update({ closer: currentUserFullName })
            .eq('id', lead.id);
          
          if (error) throw error;
        } else {
          // Assign as scheduler using display name (string)
          const { error } = await supabase
            .from('leads')
            .update({ scheduler: currentUserFullName })
            .eq('id', lead.id);
          
          if (error) throw error;
        }
      }

      // Remove the assigned lead from the assignment list
      setAssignmentLeads(prev => prev.filter(l => l.id !== lead.id));
      
      // Refresh the main leads list without unmounting the table
      void fetchLeads({ silent: true });
      
    } catch (error) {
      console.error('Error assigning lead:', error);
      // You might want to show a toast notification here
    } finally {
      setAssigningLead(null);
    }
  };

  const followupPicking = armedAction === 'followup';
  const leadPicking = Boolean(armedAction) || bulkStageMode;
  const leadMultiSelect = bulkStageMode || followupPicking;
  const pickedLeadIds = bulkStageMode
    ? bulkSelectedLeads.map((lead) => String(lead.id))
    : followupPicking
      ? followupSelectedLeads.map((lead) => String(lead.id))
      : undefined;

  return (
    <div className="flex min-h-full w-full bg-[#f3f4f6]">
      <PipelineActionSidebar
        armedAction={armedAction}
        selectedLead={railLead}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((open) => !open)}
        onAction={handleRailButton}
        visible={pipelineVisible}
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-gray-500">
            Click Follow up, then select one or more leads and tap Send follow up. Email, Call,
            WhatsApp and Finance still run on a single click. Cmd/Ctrl-click a row to open the
            client page.
          </p>
          {isSuperUser ? (
            <PipelineBulkStageSettings
              active={bulkStageMode}
              onStart={() => {
                if (bulkStageMode) clearBulkStageMode();
                else startBulkStageMode();
              }}
              {...bulkStageControls}
            />
          ) : null}
          {railLead ? (
            <div className="rounded-xl bg-gray-50 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Selected lead</p>
              <p className="mt-1 font-semibold text-gray-900">{railLead.name || '—'}</p>
              <p className="font-mono text-xs text-gray-500">{railLead.lead_number}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => navigate(leadRoutePath(railLead.navId))}
                >
                  Open client
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => {
                    setRailLead(null);
                    setSelectedRowId(null);
                    setArmedAction(null);
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-400">No lead selected.</p>
          )}
          {isOwnPipelineTab ? (
            <button
              type="button"
              className="btn btn-primary btn-sm w-full"
              onClick={() => {
                setShowMyStatsModal(true);
                setSettingsOpen(false);
              }}
            >
              My Stats
            </button>
          ) : null}
          {isSuperUser ? (
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                View as
              </p>
              <PipelineEmployeePicker
                value={viewAs}
                onChange={(next) => {
                  if (!isSuperUser) return;
                  setViewAs(next);
                }}
              />
            </div>
          ) : null}
        </div>
      </PipelineActionSidebar>
      <div className="min-w-0 flex-1 px-2 py-6 sm:px-3">
      <div className="mb-6 flex flex-col md:flex-row justify-between items-start gap-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <ChartBarIcon className="w-8 h-8 text-primary" />
            {isCaseTab
              ? 'Case Pipeline'
              : isMoreHandlingPipelineTab(activeTab)
                ? `${PIPELINE_TAB_LABELS[activeTab]} Pipeline`
                : activeTab === 'expert'
                  ? 'Expert Pipeline'
                  : activeTab === 'handler'
                    ? 'Handler Pipeline'
                    : activeTab === 'retention'
                      ? 'Retention Pipeline'
                      : activeTab === 'support'
                        ? 'Case Monitoring Pipeline'
                        : showSignedAgreements
                          ? 'Signed Agreements'
                          : pipelineMode === 'scheduler'
                            ? 'Scheduler Pipeline'
                            : 'Closer Pipeline'}
          </h1>

          <PipelineRoleTabs
            activeTab={activeTab}
            onSelect={selectTab}
            counts={{
              closer: modeCounts.closer,
              scheduler: modeCounts.scheduler,
              manager: caseRoleCounts.manager,
              helper: caseRoleCounts.helper,
              ...extraRoleCounts,
            }}
            blockedTabs={isLoading && isOwnPipelineTab ? ['closer', 'scheduler'] : []}
          />
        </div>
        
        <div className="flex items-center gap-2">
          {isSuperUser ? (
            <PipelineEmployeePicker
              value={viewAs}
              onChange={(next) => {
                if (!isSuperUser) return;
                setViewAs(next);
              }}
            />
          ) : null}
        {/* These actions all operate on the closer/scheduler pipeline below */}
        {isOwnPipelineTab ? (
        <>
          {/* My Stats Button */}
          <button
            onClick={() => setShowMyStatsModal(true)}
            className="btn btn-primary btn-sm flex items-center gap-2"
          >
            <ChartBarIcon className="w-4 h-4" />
            My Stats
          </button>
          
          {/* View Toggle Button (Icon Only) — hidden for now, the table is the only view in use */}
          {/*
          <button
            className="btn btn-outline btn-primary btn-sm"
            onClick={() => setViewMode(viewMode === 'cards' ? 'list' : 'cards')}
            title={viewMode === 'cards' ? 'Switch to List View' : 'Switch to Card View'}
          >
            {viewMode === 'cards' ? (
              <Bars3Icon className="w-5 h-5" />
            ) : (
              <Squares2X2Icon className="w-5 h-5" />
            )}
          </button>
          */}

          {/* Assignment Button - Only visible for superusers — hidden for now */}
          {/*
          {isSuperUser && (
            <button
              onClick={() => {
                setAssignmentModalOpen(true);
                fetchAssignmentLeads();
              }}
              className="btn btn-primary btn-sm flex items-center gap-2"
            >
              <UserIcon className="w-4 h-4" />
              Assign Leads
            </button>
          )}
          */}
        </>
        ) : null}
        </div>
      </div>

      {/* Animated on tab change without a key, so the case pipeline is not remounted */}
      <div ref={tabPanelRef}>
      {bulkStageMode ? <PipelineBulkStageBar {...bulkStageControls} /> : null}
      {followupPicking && !followupActiveLead ? (
        <PipelineFollowupBar
          selectedCount={followupSelectedLeads.length}
          starting={followupStarting}
          onSend={() => void startFollowupSend()}
          onCancel={() => {
            setArmedAction(null);
            clearFollowupSelection();
          }}
        />
      ) : null}
      {isCaseTab ? (
        <CasePipelineView
          key={pipelineViewIdentityKey(viewAsForPipeline)}
          roleTab={activeTab as CasePipelineRoleTab}
          showHeader={false}
          withPageChrome={false}
          onCountsChange={setCaseRoleCounts}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : activeTab === 'expert' ? (
        <ExpertPipelineView
          key={pipelineViewIdentityKey(viewAsForPipeline)}
          onCountChange={handleExpertCount}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : activeTab === 'handler' ? (
        <HandlerPipelineView
          key={pipelineViewIdentityKey(viewAsForPipeline)}
          onCountChange={handleHandlerCount}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : activeTab === 'retention' ? (
        <RetentionHandlerPipelineView
          key={pipelineViewIdentityKey(viewAsForPipeline)}
          onCountChange={handleRetentionCount}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : activeTab === 'support' ? (
        <ClientSupportPipelineView
          key={pipelineViewIdentityKey(viewAsForPipeline)}
          onCountChange={handleSupportCount}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : isMoreHandlingPipelineTab(activeTab) ? (
        <ClientSupportPipelineView
          key={`${pipelineViewIdentityKey(viewAsForPipeline)}-${activeTab}`}
          ownedFilterKey={activeTab}
          ownedColumn={moreHandlingPipelineByTab(activeTab)!.column}
          ownedActiveType={moreHandlingPipelineByTab(activeTab)!.activeType}
          onCountChange={handleOwnedCount}
          viewAs={viewAsForPipeline}
          selectedLeadId={railLead ? String(railLead.id) : null}
          selectedLeadIds={pickedLeadIds}
          picking={leadPicking}
          multiSelect={leadMultiSelect}
          onSelectLead={handlePipelineLeadChosen}
          refreshToken={stageRefreshToken}
        />
      ) : (
      <>
      {/* Summary boxes — same five metrics and styling as the case pipeline */}
      <PipelineSummaryCards
        className="mb-8"
        counts={pipelineSummary}
        quickFilter={quickFilter}
        onToggle={setQuickFilter}
      />

      {/* Filters and Search */}
      <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        {/* Search Bar - oval (pill) shape with search icon inside on the left */}
        <div className="relative flex items-center h-full w-full max-w-md mb-2 md:mb-0">
          <MagnifyingGlassIcon className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-base-content/50 pointer-events-none z-10" />
          <input
            type="text"
            placeholder="Search by name or lead..."
            className="input input-bordered w-full pl-11 pr-4 rounded-full max-w-xs"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>
        {/* Filters row: right-aligned on md+ */}
        <div className="flex flex-col gap-2 md:flex-row md:gap-4 md:justify-end w-full md:w-auto">
          {/* Filter by Country */}
          <div className="flex flex-col items-start gap-1 min-w-[180px]">
            <label className="text-xs font-semibold text-base-content/70 mb-1">Country</label>
            <select
              className="select select-bordered w-full"
              value={filterCountry}
              onChange={e => setFilterCountry(e.target.value)}
            >
              <option value="">All</option>
              {availableCountries.map(country => (
                <option key={country} value={country}>{country}</option>
              ))}
            </select>
          </div>
          {/* Filter by Language */}
          <div className="flex flex-col items-start gap-1 min-w-[180px]">
            <label className="text-xs font-semibold text-base-content/70 mb-1">Language</label>
            <select
              className="select select-bordered w-full"
              value={filterLanguage}
              onChange={e => setFilterLanguage(e.target.value)}
            >
              <option value="">All</option>
              {availableLanguages.map(language => (
                <option key={language} value={language}>{language}</option>
              ))}
            </select>
          </div>
          {/* Filter by Tag */}
          <div className="flex flex-col items-start gap-1 min-w-[180px]">
            <label className="text-xs font-semibold text-base-content/70 mb-1">Tag</label>
            <select
              className="select select-bordered w-full"
              value={labelFilter}
              onChange={e => setLabelFilter(e.target.value)}
            >
              <option value="">All</option>
              {availableLabels.map(label => (
                <option key={label} value={label}>{label}</option>
              ))}
            </select>
          </div>
          {/* Filter by Created Date Range */}
          <div className="flex flex-col items-start gap-1 min-w-[180px]">
            <label className="text-xs font-semibold text-base-content/70 mb-1">Created Date</label>
            <div className="flex items-center gap-2 w-full">
              <input
                type="date"
                className="input input-bordered w-full max-w-[160px]"
                value={filterCreatedDateFrom}
                onChange={e => setFilterCreatedDateFrom(e.target.value)}
                placeholder="From"
              />
              <input
                type="date"
                className="input input-bordered w-full max-w-[160px]"
                value={filterCreatedDateTo}
                onChange={e => setFilterCreatedDateTo(e.target.value)}
                placeholder="To"
              />
            </div>
          </div>
          {/* Filter By Dropdown */}
          <div className="flex flex-col items-start gap-1 min-w-[180px]">
            <label className="text-xs font-semibold text-base-content/70 mb-1">Filter by</label>
            <select
              className="select select-bordered w-full"
              value={filterBy}
              onChange={e => setFilterBy(e.target.value)}
            >
              <option value="all">View all</option>
              <option value="followup_upcoming">Follow Up Date: Upcoming</option>
              <option value="followup_missed">Follow Up Date: Missed</option>
              <option value="commented">Commented</option>
              {stageOptions.map(stage => (
                <option key={stage} value={`stage:${stage}`}>Stage: {stage.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</option>
              ))}
              <option value="top10_offer">Top 10 Highest Offer</option>
              <option value="top10_probability">Top 10 Highest Probability</option>
            </select>
          </div>
        </div>
      </div>

      {/* Leads Cards Grid or List */}
      {viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 gap-6">
          {isLoading && leads.length === 0 ? (
            <div className="col-span-full text-center p-12">
              <div className="flex flex-col items-center justify-center gap-4">
                <div className="loading loading-spinner loading-lg text-primary"></div>
                <p className="text-base font-medium text-base-content/70">
                  Loading {pipelineMode === 'closer' ? 'closer' : 'scheduler'} pipeline...
                </p>
              </div>
            </div>
          ) : sortedLeads.length > 0 ? (
            sortedLeads.map((lead) => (
              <div
                key={lead.id}
                ref={el => (mainCardRefs.current[Number(lead.id)] = el)}
                className={`bg-white rounded-2xl p-5 shadow-md hover:shadow-xl transition-all duration-200 transform hover:-translate-y-1 border border-gray-100 group flex flex-col justify-between h-full min-h-[340px] relative pb-16 cursor-pointer ${railLead?.id === String(lead.id) ? 'ring-2 ring-primary ring-offset-2' : ''}`}
                onClick={(e) => handleOpenClient(lead.id, e)}
              >
                <div className="flex-1 flex flex-col">
                  {/* Lead Number and Name */}
                  <div className="mb-3 flex items-center gap-2 pr-20">
                    <span className="text-sm font-semibold text-gray-400 tracking-widest">{lead.lead_number}</span>
                    <span className="w-1 h-1 bg-gray-300 rounded-full"></span>
                    <h3 className="text-xl font-extrabold text-gray-900 group-hover:text-primary transition-colors truncate flex-1">{lead.name}</h3>
                    {lead.label && (
                      <span className="ml-2 px-2 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary border-2 border-primary">{lead.label}</span>
                    )}
                  </div>
                  {/* Stage */}
                  <div className="flex justify-between items-center py-1">
                    <span className="text-sm font-semibold text-gray-500">Stage</span>
                    <span className={
                      'text-xs font-bold ml-2 px-2 py-1 rounded bg-[#3b28c7] text-white'
                    }>
                      {lead.stage ? getStageName(lead.stage) : 'N/A'}
                    </span>
                  </div>
                  <div className="space-y-2 divide-y divide-gray-100">
                    {/* Category */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Category</span>
                      <span className="text-sm font-bold text-gray-800 ml-2">{lead.category || 'N/A'}</span>
                    </div>
                    {/* Offer (Balance) */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Offer</span>
                      <span className="text-sm font-bold text-gray-800 ml-2">
                        {(() => {
                            const currencySymbol = getCurrencySymbol(lead.balance_currency) || '₪';
                            // If balance is null/undefined, default to 0 with currency (same as SchedulerToolPage)
                            if (lead.balance === undefined || lead.balance === null) {
                              return `${currencySymbol}0`;
                            }
                            // Handle 0 values - show currency symbol with 0
                            const balanceValue = Number(lead.balance);
                            if (balanceValue === 0 || isNaN(balanceValue)) {
                              return `${currencySymbol}0`;
                            }
                            // Format with thousand separators
                            const formattedValue = balanceValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                            return `${currencySymbol}${formattedValue}`;
                          })()}
                      </span>
                    </div>
                    {/* Probability */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Probability</span>
                      <span className={`text-sm font-bold ml-2 ${
                        (lead.probability || 0) >= 80 ? 'text-green-600' :
                        (lead.probability || 0) >= 60 ? 'text-yellow-600' :
                        (lead.probability || 0) >= 40 ? 'text-orange-600' :
                        'text-red-600'
                      }`}>
                        {lead.probability !== undefined && lead.probability !== null ? `${lead.probability}%` : 'N/A'}
                      </span>
                    </div>
                    {/* Total Applicants */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Total Applicants</span>
                      <span className="text-sm font-bold text-gray-800 ml-2">
                        {lead.number_of_applicants_meeting ?? '--'}
                      </span>
                    </div>
                    {/* Potential Applicants */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Potential Applicants</span>
                      <span className="text-sm font-bold text-gray-800 ml-2">
                        {lead.potential_applicants_meeting ?? '--'}
                      </span>
                    </div>
                    {/* Expert */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Expert</span>
                      <div className="flex items-center gap-1">
                        <div className="flex items-center gap-0.5 min-w-0">
                          {hasExpertAssigned(lead, allEmployees) && (
                            <ExpertAvatarWithOpinionBadge lead={lead} allEmployees={allEmployees} />
                          )}
                          <span className="text-sm font-bold text-gray-800 truncate">
                            {getExpertDisplayName(lead, allEmployees)}
                          </span>
                        </div>
                      </div>
                    </div>
                    {/* Follow Up Date */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Follow Up Date</span>
                      <PipelineFollowUpButton
                        date={lead.next_followup}
                        onClick={(e) => openFollowUpModal(lead, e)}
                      />
                    </div>
                    {/* Country */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Country</span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-gray-800 ml-2">{(lead as any).country || (lead.country_id != null ? getCountryName(lead.country_id) : '') || '--'}</span>
                        {(lead as any).country && (() => {
                          // Find country by name to get timezone (like SchedulerToolPage.tsx)
                          const countryByName = allCountries.find((c: any) => c.name === (lead as any).country);
                          const timezone = countryByName ? getCountryTimezone(countryByName.id, lead.phone, lead.mobile) : null;
                          const businessInfo = getBusinessHoursInfo(timezone);
                          return timezone ? (
                            <div 
                              className={`w-3 h-3 rounded-full ${businessInfo.isBusinessHours ? 'bg-green-500' : 'bg-red-500'}`} 
                              title={`${businessInfo.localTime ? `Local time: ${businessInfo.localTime}` : 'Time unavailable'} - ${businessInfo.isBusinessHours ? 'Business hours' : 'Outside business hours'} (${timezone})`} 
                            />
                          ) : null;
                        })()}
                      </div>
                    </div>
                    {/* Language */}
                    <div className="flex justify-between items-center py-1">
                      <span className="text-sm font-semibold text-gray-500">Language</span>
                      <span className="text-sm font-bold text-gray-800 ml-2">{getLanguageName(lead.language_id, lead.language)}</span>
                    </div>
                  </div>

                  {/* Meeting Date (if available) */}
                  {lead.meetings && lead.meetings.length > 0 && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-gray-500">
                      <CalendarIcon className="w-4 h-4" />
                      <span>Meeting: {lead.meetings[0].meeting_date}</span>
                    </div>
                  )}
                </div>
                {/* Most recent comment at the bottom left */}
                {lead.comments && lead.comments.length > 0 ? (
                  <div className="absolute left-5 bottom-5 max-w-[85%] flex items-end">
                    <div className="flex items-start gap-2">
                      <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary flex items-center justify-center shadow text-white text-sm font-bold">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4-4.03 7-9 7a9.77 9.77 0 01-4-.8l-4.28 1.07a1 1 0 01-1.21-1.21l1.07-4.28A7.94 7.94 0 013 12c0-4 4.03-7 9-7s9 3 9 7z"/></svg>
                      </div>
                      <div className="relative bg-white border border-base-200 rounded-2xl px-4 py-2 shadow-md text-sm text-base-content/90" style={{minWidth: '120px'}}>
                        <div className="font-medium leading-snug max-w-xs truncate" title={lead.comments[lead.comments.length - 1].text}>{lead.comments[lead.comments.length - 1].text}</div>
                        <div className="text-[11px] text-base-content/50 text-right mt-1">
                          {lead.comments[lead.comments.length - 1].user} · {format(new Date(lead.comments[lead.comments.length - 1].timestamp), 'dd/MM/yyyy HH:mm')}
                        </div>
                        {/* Chat bubble pointer */}
                        <div className="absolute left-[-10px] bottom-2 w-0 h-0 border-t-8 border-t-transparent border-b-8 border-b-transparent border-r-8 border-r-white border-l-0"></div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="" style={{ minHeight: 0, paddingBottom: 0 }} />
                )}
              </div>
            ))
          ) : (
            <div className="col-span-full text-center p-8">
              <div className="text-base-content/60">
                <ChartBarIcon className="w-16 h-16 mx-auto mb-4 opacity-50" />
                <p className="text-lg font-medium">No leads found</p>
                <p className="text-sm">Try adjusting your search or filters</p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className={`${PIPELINE_TABLE_SHELL} mt-6`} style={{ overflowY: 'visible' }}>
          <table
            className="pipeline-flat-table table-auto border-separate border-spacing-0 text-base w-full"
            style={{ position: 'relative' }}
          >
            <thead className="sticky top-0 z-10 bg-[#f3f4f6] text-sm uppercase tracking-wide text-gray-500">
              <tr>
                <PipelineRowPickHeader visible={leadPicking} />
                <th className="py-3 px-2 text-left">Lead</th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('follow_up')}>
                  Follow Up {sortColumn === 'follow_up' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('stage')}>
                  Stage {sortColumn === 'stage' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="py-3 px-2 text-center">Category</th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('offer')}>
                  Offer {sortColumn === 'offer' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('probability')}>
                  Probability {sortColumn === 'probability' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th
                  className="cursor-pointer select-none py-3 px-2 text-center w-[120px] min-w-[120px]"
                  onClick={() => handleSort('last_interaction')}
                >
                  L. Interaction {sortColumn === 'last_interaction' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('total_applicants')}>
                  Total App. {sortColumn === 'total_applicants' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="cursor-pointer select-none py-3 px-2 text-center" onClick={() => handleSort('potential_applicants')}>
                  P. App. {sortColumn === 'potential_applicants' && <span className="ml-1">{sortDirection === 'asc' ? '▲' : '▼'}</span>}
                </th>
                <th className="py-3 px-2 text-center">Expert</th>
                <th className="py-3 px-2 text-center">Country</th>
                <th className="py-3 px-2 text-center">Language</th>
                <th className="py-3 px-2 text-center w-[10rem] min-w-[10rem] max-w-[10rem]">Tags</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && leads.length === 0 ? (
                <tr>
                  <td colSpan={13 + (leadPicking ? 1 : 0)} className="bg-white text-center py-12">
                    <div className="flex flex-col items-center justify-center gap-4">
                      <div className="loading loading-spinner loading-lg text-primary"></div>
                      <p className="text-base font-medium text-base-content/70">
                        Loading {pipelineMode === 'closer' ? 'closer' : 'scheduler'} pipeline...
                      </p>
                    </div>
                  </td>
                </tr>
              ) : sortedLeads.length === 0 ? (
                <tr><td colSpan={13 + (leadPicking ? 1 : 0)} className="bg-white text-center py-8 text-base-content/60">No leads found</td></tr>
              ) : (
                sortedLeads.map((lead, idx) => {
                  const isExpanded = expandedRows.has(lead.id);
                  return (
                    <React.Fragment key={lead.id}>
                      <tr
                    className={`pipeline-flat-row group relative cursor-pointer [&>td]:border-b [&>td]:border-gray-100 ${
                      selectedRowId === lead.id ||
                      railLead?.id === String(lead.id) ||
                      (bulkStageMode && bulkSelectedLeads.some((row) => String(row.id) === String(lead.id))) ||
                      (followupPicking && followupSelectedLeads.some((row) => String(row.id) === String(lead.id)))
                        ? 'pipeline-flat-row-selected'
                        : ''
                    }`}
                    onClick={(e) => {
                      if (bulkStageMode || followupPicking) {
                        handleRowSelect(lead.id, e);
                        return;
                      }
                      handleOpenClient(lead.id, e);
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) handleOpenClient(lead.id, e);
                    }}
                    style={{ overflow: 'visible' }}
                  >
                        <PipelineRowPickCell
                          visible={leadPicking}
                          selected={
                            followupPicking
                              ? followupSelectedLeads.some((row) => String(row.id) === String(lead.id))
                              : bulkStageMode
                                ? bulkSelectedLeads.some((row) => String(row.id) === String(lead.id))
                                : railLead?.id === String(lead.id)
                          }
                          name={lead.name}
                          onPick={(e) => handleRowSelect(lead.id, e)}
                        />
                    {/* Lead column: number, name, and expand arrow under the name */}
                        <td className="px-2 py-3 md:py-4 max-w-[180px] text-left">
                      <div className="flex flex-col items-start">
                        <span className="font-mono font-bold text-xs text-gray-500 truncate max-w-full">{lead.lead_number}</span>
                        <button
                          type="button"
                          className="truncate max-w-full text-left font-semibold text-base-content hover:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            openLeadFromRowClick(e, lead.lead_number || lead.id, navigate);
                          }}
                        >
                          {lead.name}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedRows(prev => {
                              const newSet = new Set(prev);
                              if (newSet.has(lead.id)) {
                                newSet.delete(lead.id);
                              } else {
                                newSet.add(lead.id);
                              }
                              return newSet;
                            });
                          }}
                          className="-ml-1 mt-0.5 rounded p-0.5 hover:bg-base-200 transition-colors"
                          aria-label={isExpanded ? 'Collapse lead details' : 'Expand lead details'}
                        >
                          {isExpanded ? (
                            <ChevronUpIcon className="w-4 h-4 text-gray-500" />
                          ) : (
                            <ChevronDownIcon className="w-4 h-4 text-gray-500" />
                          )}
                        </button>
                      </div>
                    </td>
                    {/* Follow Up — click to set or change your own follow-up date */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">
                      <PipelineFollowUpButton
                        date={lead.next_followup}
                        onClick={(e) => openFollowUpModal(lead, e)}
                      />
                    </td>
                    {/* Stage — soft coloured badge, same as the case pipeline */}
                    <td className="px-2 py-3 md:py-4 text-center">
                      {lead.stage ? (() => {
                        const soft = getSoftStageBadgeStyle(getStageColour(lead.stage), lead.stage);
                        const stageName = getStageName(lead.stage);
                        return (
                          <span
                            className="inline-flex max-w-[11rem] truncate rounded-full px-2.5 py-1 text-xs font-semibold"
                            style={{ backgroundColor: soft.backgroundColor, color: soft.color }}
                            title={stageName}
                          >
                            {stageName}
                          </span>
                        );
                      })() : (
                        <span className="text-sm text-gray-400">—</span>
                      )}
                    </td>
                    {/* Category */}
                    <td className="px-2 py-3 md:py-4 text-center">
                      <span className="text-xs sm:text-sm text-gray-700 max-w-[150px] whitespace-normal break-words leading-tight inline-block">
                        {lead.category ? lead.category : (lead.category_id ? getCategoryName(lead.category_id) : 'N/A')}
                      </span>
                    </td>
                    {/* Offer */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">
                      {(() => {
                          const currencySymbol = getCurrencySymbol(lead.balance_currency) || '₪';
                          // If balance is null/undefined, default to 0 with currency (same as SchedulerToolPage)
                          if (lead.balance === undefined || lead.balance === null) {
                            return `${currencySymbol}0`;
                          }
                          // Handle 0 values - show currency symbol with 0
                          const balanceValue = Number(lead.balance);
                          if (balanceValue === 0 || isNaN(balanceValue)) {
                            return `${currencySymbol}0`;
                          }
                          // Format with thousand separators
                          const formattedValue = balanceValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                          return `${currencySymbol}${formattedValue}`;
                        })()}
                    </td>
                    {/* Probability */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">
                      <span className={`font-bold ${(lead.probability ?? 0) >= 80 ? 'text-green-600' : (lead.probability ?? 0) >= 60 ? 'text-yellow-600' : (lead.probability ?? 0) >= 40 ? 'text-orange-600' : 'text-red-600'}`}>{lead.probability !== undefined && lead.probability !== null ? `${lead.probability}%` : 'N/A'}</span>
                    </td>
                    {/* Last interaction (WhatsApp, email or call, whichever is newest).
                        Fixed height and width: the values arrive after the rows, and the column
                        must not resize or reflow the table when they land. */}
                    <td className="px-2 py-3 md:py-4 text-center w-[120px] min-w-[120px]">
                      <button
                        type="button"
                        className="inline-flex h-9 w-full flex-col items-center justify-center rounded-lg leading-tight transition hover:bg-gray-50"
                        title="Show the last interactions"
                        onClick={(event) => {
                          event.stopPropagation();
                          setInteractionsFor(lead);
                        }}
                      >
                        {(() => {
                          const lastInteraction = summaryRowById.get(String(lead.id))?.last_interaction;
                          if (!lastInteraction) {
                            return metricsLoaded ? (
                              <span className="text-xs text-gray-400">No contact</span>
                            ) : (
                              <span className="h-3 w-14 animate-pulse rounded bg-gray-100" />
                            );
                          }
                          const days = Math.floor(
                            (Date.now() - new Date(lastInteraction).getTime()) / 86400000,
                          );
                          return (
                            <>
                              <span className="text-xs sm:text-sm text-gray-700">
                                {format(new Date(lastInteraction), 'dd/MM/yyyy')}
                              </span>
                              <span className="text-[11px] text-gray-400">
                                {days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days}d ago`}
                              </span>
                            </>
                          );
                        })()}
                      </button>
                    </td>
                    {/* Total Applicants */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">{lead.number_of_applicants_meeting ?? '--'}</td>
                    {/* Potential Applicants */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">{lead.potential_applicants_meeting ?? '--'}</td>
                    {/* Expert */}
                    <td className="px-2 py-3 md:py-4 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <div className="flex items-center gap-0.5 min-w-0 flex-1 justify-center">
                          {hasExpertAssigned(lead, allEmployees) && (
                            <ExpertAvatarWithOpinionBadge lead={lead} allEmployees={allEmployees} />
                          )}
                          <span className="text-xs sm:text-sm text-gray-700 font-medium min-w-[60px] inline-block text-center truncate">
                            {getExpertDisplayName(lead, allEmployees)}
                          </span>
                        </div>
                      </div>
                    </td>
                    {/* Country */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">
                      <div className="flex items-center justify-center gap-1">
                        <span className="text-xs sm:text-sm text-gray-700">
                          {(lead as any).country || (lead.country_id != null ? getCountryName(lead.country_id) : '') || '--'}
                        </span>
                        {(lead.country_id || lead.country) && (() => {
                          const timezone = getCountryTimezone(lead.country_id || lead.country, lead.phone, lead.mobile);
                          const businessInfo = getBusinessHoursInfo(timezone);
                          return timezone ? (
                            <div 
                              className={`w-3 h-3 rounded-full ${businessInfo.isBusinessHours ? 'bg-green-500' : 'bg-red-500'}`} 
                              title={`${businessInfo.localTime ? `Local time: ${businessInfo.localTime}` : 'Time unavailable'} - ${businessInfo.isBusinessHours ? 'Business hours' : 'Outside business hours'} (${timezone})`} 
                            />
                          ) : null;
                        })()}
                      </div>
                    </td>
                    {/* Language */}
                    <td className="px-2 py-3 md:py-4 text-center truncate">
                      <span className="text-xs sm:text-sm text-gray-700">
                        {(() => {
                          const langName = getLanguageName(lead.language_id, lead.language);
                          // Debug for L34
                          if (lead.lead_number === 'L34') {
                            console.log('🔍 Display Language for L34:', {
                              lead_number: lead.lead_number,
                              language_id: lead.language_id,
                              language: lead.language,
                              languageType: typeof lead.language,
                              result: langName
                            });
                          }
                          return langName;
                        })()}
                      </span>
                    </td>
                    {/* Tags */}
                    <td className="px-2 py-3 md:py-4 text-left w-[10rem] min-w-[10rem] max-w-[10rem]">
                      {lead.tags && lead.tags.length > 0 ? (
                        <span
                          className="block w-full line-clamp-2 whitespace-normal break-words text-sm leading-snug text-gray-700"
                          title={lead.tags.join(', ')}
                        >
                          {lead.tags.join(', ')}
                        </span>
                      ) : (
                        <span className="text-base-content/40 text-xs">—</span>
                      )}
                    </td>
                  </tr>
                  {/* Collapsible Content Row */}
                  {isExpanded && (
                    <tr>
                      <td
                        colSpan={13 + (leadPicking ? 1 : 0)}
                        className="border-b border-gray-100 bg-white px-4 py-4"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          {/* Comments */}
                          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg overflow-hidden">
                            <div className="pl-6 pt-2 pb-2 border-b border-gray-200 flex items-center justify-between">
                              <h4 className="text-lg font-semibold text-black">Comments</h4>
                              {!editingComments.has(lead.id) && (
                                <button
                                  className="btn btn-ghost btn-sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingComments(prev => new Set(prev).add(lead.id));
                                    setNewCommentValues(prev => ({ ...prev, [lead.id]: '' }));
                                  }}
                                >
                                  <PencilSquareIcon className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                            <div className="p-6">
                              {editingComments.has(lead.id) ? (
                                <div className="space-y-3">
                                  <textarea
                                    className="textarea textarea-bordered w-full h-32"
                                    value={newCommentValues[lead.id] || ''}
                                    onChange={(e) => setNewCommentValues(prev => ({ ...prev, [lead.id]: e.target.value }))}
                                    placeholder="Add a comment..."
                                  />
                                  <div className="flex gap-2 justify-end">
                                    <button
                                      className="btn btn-ghost btn-sm"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setEditingComments(prev => {
                                          const newSet = new Set(prev);
                                          newSet.delete(lead.id);
                                          return newSet;
                                        });
                                        setNewCommentValues(prev => {
                                          const newState = { ...prev };
                                          delete newState[lead.id];
                                          return newState;
                                        });
                                      }}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      className="btn btn-primary btn-sm"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleAddCommentInCollapsible(lead.id, newCommentValues[lead.id] || '');
                                      }}
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  {lead.comments && lead.comments.length > 0 ? (
                                    <div className="space-y-3 max-h-64 overflow-y-auto">
                                      {lead.comments.slice().reverse().map((comment, commentIdx) => (
                                        <div key={commentIdx} className="border border-gray-200 rounded-lg p-3">
                                          <div className="text-sm text-gray-900 whitespace-pre-wrap mb-2">{comment.text}</div>
                                          <div className="flex items-center gap-2 text-xs text-gray-400">
                                            <UserIcon className="w-3 h-3" />
                                            <span>{comment.user}</span>
                                            <span>·</span>
                                            <ClockIcon className="w-3 h-3" />
                                            <span>{format(new Date(comment.timestamp), 'dd/MM/yyyy HH:mm')}</span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-gray-500">No comments yet</p>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                          
                          {/* Facts */}
                          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg overflow-hidden">
                            <div className="pl-6 pt-2 pb-2 border-b border-gray-200 flex items-center justify-between">
                              <h4 className="text-lg font-semibold text-black">Facts of Case</h4>
                              <EditButtons
                                isEditing={!!editingFields[lead.id]?.facts}
                                onEdit={() => {
                                  setEditingFields(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], facts: true }
                                  }));
                                  setEditValues(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], facts: lead.facts || '' }
                                  }));
                                }}
                                onSave={() => {
                                  const value = editValues[lead.id]?.facts || '';
                                  handleSaveFacts(lead.id, value);
                                }}
                                onCancel={() => {
                                  setEditingFields(prev => {
                                    const newState = { ...prev };
                                    if (newState[lead.id]) {
                                      delete newState[lead.id].facts;
                                      if (Object.keys(newState[lead.id]).length === 0) {
                                        delete newState[lead.id];
                                      }
                                    }
                                    return newState;
                                  });
                                  setEditValues(prev => {
                                    const newState = { ...prev };
                                    if (newState[lead.id]) {
                                      delete newState[lead.id].facts;
                                      if (Object.keys(newState[lead.id]).length === 0) {
                                        delete newState[lead.id];
                                      }
                                    }
                                    return newState;
                                  });
                                }}
                                editButtonClassName="btn btn-ghost btn-sm"
                                editIconClassName=""
                              />
                            </div>
                            <div className="p-6">
                              {editingFields[lead.id]?.facts ? (
                                <textarea
                                  className="textarea textarea-bordered w-full h-32"
                                  value={editValues[lead.id]?.facts || ''}
                                  onChange={(e) => setEditValues(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], facts: e.target.value }
                                  }))}
                                  placeholder="Add facts of case..."
                                />
                              ) : (
                                lead.facts ? (
                                  <div className="text-sm text-gray-900 whitespace-pre-wrap">{lead.facts}</div>
                                ) : (
                                  <p className="text-gray-500">No facts available</p>
                                )
                              )}
                            </div>
                          </div>
                          
                          {/* Special Notes */}
                          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg overflow-hidden">
                            <div className="pl-6 pt-2 pb-2 border-b border-gray-200 flex items-center justify-between">
                              <h4 className="text-lg font-semibold text-black">Special Notes</h4>
                              <EditButtons
                                isEditing={!!editingFields[lead.id]?.special_notes}
                                onEdit={() => {
                                  setEditingFields(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], special_notes: true }
                                  }));
                                  setEditValues(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], special_notes: lead.special_notes || '' }
                                  }));
                                }}
                                onSave={() => {
                                  const value = editValues[lead.id]?.special_notes || '';
                                  handleSaveSpecialNotes(lead.id, value);
                                }}
                                onCancel={() => {
                                  setEditingFields(prev => {
                                    const newState = { ...prev };
                                    if (newState[lead.id]) {
                                      delete newState[lead.id].special_notes;
                                      if (Object.keys(newState[lead.id]).length === 0) {
                                        delete newState[lead.id];
                                      }
                                    }
                                    return newState;
                                  });
                                  setEditValues(prev => {
                                    const newState = { ...prev };
                                    if (newState[lead.id]) {
                                      delete newState[lead.id].special_notes;
                                      if (Object.keys(newState[lead.id]).length === 0) {
                                        delete newState[lead.id];
                                      }
                                    }
                                    return newState;
                                  });
                                }}
                                editButtonClassName="btn btn-ghost btn-sm"
                                editIconClassName=""
                              />
                            </div>
                            <div className="p-6">
                              {editingFields[lead.id]?.special_notes ? (
                                <textarea
                                  className="textarea textarea-bordered w-full h-32"
                                  value={editValues[lead.id]?.special_notes || ''}
                                  onChange={(e) => setEditValues(prev => ({
                                    ...prev,
                                    [lead.id]: { ...prev[lead.id], special_notes: e.target.value }
                                  }))}
                                  placeholder="Add special notes..."
                                />
                              ) : (
                                lead.special_notes ? (
                                  <div className="text-sm text-gray-900 whitespace-pre-wrap">{lead.special_notes}</div>
                                ) : (
                                  <p className="text-gray-500">No special notes</p>
                                )
                              )}
                            </div>
                          </div>
                          
                          {/* Expert Notes */}
                          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg overflow-hidden">
                            <div className="pl-6 pt-2 pb-2 border-b border-gray-200">
                              <h4 className="text-lg font-semibold text-black">Expert Notes</h4>
                            </div>
                            <div className="p-6">
                              {lead.expert_notes && Array.isArray(lead.expert_notes) && lead.expert_notes.length > 0 ? (
                                <div className="space-y-3 max-h-64 overflow-y-auto">
                                  {lead.expert_notes.map((note: any, noteIdx: number) => {
                                    const noteContent = typeof note === 'string' ? note : (note.content || JSON.stringify(note));
                                    const noteTimestamp = note.timestamp || note.created_at || note.edited_at;
                                    const noteUser = note.user || note.edited_by || note.created_by || note.created_by_name || 'Unknown';
                                    const displayDate = noteTimestamp ? (() => {
                                      try {
                                        return format(new Date(noteTimestamp), 'dd/MM/yyyy HH:mm');
                                      } catch {
                                        return noteTimestamp;
                                      }
                                    })() : null;
                                    
                                    return (
                                      <div key={noteIdx} className="border border-gray-200 rounded-lg p-3">
                                        <div className="text-sm text-gray-900 whitespace-pre-wrap mb-2">{noteContent}</div>
                                        {(noteUser !== 'Unknown' || displayDate) && (
                                          <div className="flex items-center gap-2 text-xs text-gray-400">
                                            <UserIcon className="w-3 h-3" />
                                            <span>{noteUser}</span>
                                            {displayDate && (
                                              <>
                                                <span>·</span>
                                                <ClockIcon className="w-3 h-3" />
                                                <span>{displayDate}</span>
                                              </>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-gray-500">No expert notes</p>
                              )}
                            </div>
                          </div>
                          
                          {/* Handler Notes */}
                          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg overflow-hidden">
                            <div className="pl-6 pt-2 pb-2 border-b border-gray-200">
                              <h4 className="text-lg font-semibold text-black">Handler Notes</h4>
                            </div>
                            <div className="p-6">
                              {lead.handler_notes && Array.isArray(lead.handler_notes) && lead.handler_notes.length > 0 ? (
                                <div className="space-y-3 max-h-64 overflow-y-auto">
                                  {lead.handler_notes.map((note: any, noteIdx: number) => {
                                    const noteContent = typeof note === 'string' ? note : (note.content || JSON.stringify(note));
                                    const noteTimestamp = note.timestamp || note.created_at || note.edited_at;
                                    const noteUser = note.user || note.edited_by || note.created_by || note.created_by_name || 'Unknown';
                                    const displayDate = noteTimestamp ? (() => {
                                      try {
                                        return format(new Date(noteTimestamp), 'dd/MM/yyyy HH:mm');
                                      } catch {
                                        return noteTimestamp;
                                      }
                                    })() : null;
                                    
                                    return (
                                      <div key={noteIdx} className="border border-gray-200 rounded-lg p-3">
                                        <div className="text-sm text-gray-900 whitespace-pre-wrap mb-2">{noteContent}</div>
                                        {(noteUser !== 'Unknown' || displayDate) && (
                                          <div className="flex items-center gap-2 text-xs text-gray-400">
                                            <UserIcon className="w-3 h-3" />
                                            <span>{noteUser}</span>
                                            {displayDate && (
                                              <>
                                                <span>·</span>
                                                <ClockIcon className="w-3 h-3" />
                                                <span>{displayDate}</span>
                                              </>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-gray-500">No handler notes</p>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
      </>
      )}
      </div>

      {/* Contact Dropdown Portal - renders outside table to avoid overflow issues */}
      {openContactDropdown && dropdownPosition && (
        <div 
          className="fixed bg-white border border-gray-200 rounded-lg shadow-xl min-w-[140px] py-2 overflow-hidden z-[9999]"
          style={{ 
            top: `${dropdownPosition.top}px`,
            left: `${dropdownPosition.left}px`
          }}
          onClick={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()}
          id="contact-dropdown-menu"
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              console.log('📞 Call button clicked, leadId:', openContactDropdown);
              const leadId = openContactDropdown;
              const lead = filteredLeads.find(l => String(l.id) === String(leadId));
              console.log('📞 Found lead:', lead);
              if (lead) {
                handleCall(lead);
              } else {
                console.error('❌ Lead not found for ID:', leadId);
                toast.error('Lead not found');
              }
              setOpenContactDropdown(null);
              setDropdownPosition(null);
            }}
            className="w-full px-4 py-2.5 text-left hover:bg-blue-50 text-sm font-medium flex items-center gap-3 transition-colors duration-150"
            title="Call"
          >
            <PhoneIcon className="w-5 h-5 text-blue-600" />
            <span>Call</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              console.log('📧 Email button clicked, leadId:', openContactDropdown);
              const leadId = openContactDropdown;
              const lead = filteredLeads.find(l => String(l.id) === String(leadId));
              console.log('📧 Found lead:', lead);
              if (lead) {
                handleEmail(lead);
              } else {
                console.error('❌ Lead not found for ID:', leadId);
                toast.error('Lead not found');
              }
              setOpenContactDropdown(null);
              setDropdownPosition(null);
            }}
            className="w-full px-4 py-2.5 text-left hover:bg-gray-50 text-sm font-medium flex items-center gap-3 transition-colors duration-150"
            title="Email"
          >
            <EnvelopeIcon className="w-5 h-5 text-gray-600" />
            <span>Email</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              console.log('💬 WhatsApp button clicked, leadId:', openContactDropdown);
              const leadId = openContactDropdown;
              const lead = filteredLeads.find(l => String(l.id) === String(leadId));
              console.log('💬 Found lead:', lead);
              if (lead) {
                handleWhatsApp(lead);
              } else {
                console.error('❌ Lead not found for ID:', leadId);
                toast.error('Lead not found');
              }
              setOpenContactDropdown(null);
              setDropdownPosition(null);
            }}
            className="w-full px-4 py-2.5 text-left hover:bg-green-50 text-sm font-medium flex items-center gap-3 transition-colors duration-150"
            title="WhatsApp"
          >
            <FaWhatsapp className="w-5 h-5 text-green-600" />
            <span>WhatsApp</span>
          </button>
        </div>
      )}
      
      {/* WhatsApp Modal (from contact dropdown) */}
      {isContactWhatsAppModalOpen && (railLead || selectedLead) && (
        <SchedulerWhatsAppModal
          isOpen={isContactWhatsAppModalOpen}
          onClose={() => setIsContactWhatsAppModalOpen(false)}
          client={{
            id: String((railLead || selectedLead)!.id),
            name: (railLead || selectedLead)!.name || '',
            lead_number: (railLead || selectedLead)!.lead_number || '',
            phone: (railLead || selectedLead)!.phone || undefined,
            mobile: (railLead || selectedLead)!.mobile || undefined,
            lead_type: (railLead || selectedLead)!.lead_type === 'legacy' ? 'legacy' : 'new'
          }}
          onClientUpdate={async () => {
            void fetchLeads({ silent: true });
          }}
        />
      )}
      
      {/* Email Modal (from contact dropdown) */}
      {isContactEmailModalOpen && (railLead || selectedLead) && (
        <SchedulerEmailThreadModal
          isOpen={isContactEmailModalOpen}
          onClose={() => setIsContactEmailModalOpen(false)}
          client={{
            id: String((railLead || selectedLead)!.id),
            name: (railLead || selectedLead)!.name || '',
            lead_number: (railLead || selectedLead)!.lead_number || '',
            email: (railLead || selectedLead)!.email || undefined,
            lead_type: (railLead || selectedLead)!.lead_type === 'legacy' ? 'legacy' : 'new',
            topic: (railLead || selectedLead)!.topic || undefined
          }}
          onClientUpdate={async () => {
            void fetchLeads({ silent: true });
          }}
        />
      )}

      {followupActiveLead ? (
        <SchedulerEmailThreadModal
          key={String(followupActiveLead.id)}
          isOpen
          startInCompose
          enableDocumentAiChat
          queueInfo={{
            current: followupQueueIndex + 1,
            total: followupQueue.length || followupSelectedLeads.length || 1,
          }}
          onSent={() => void advanceFollowupQueue()}
          onSkip={() => void advanceFollowupQueue()}
          onClose={cancelFollowupQueue}
          client={{
            id: String(followupActiveLead.id),
            name: followupActiveLead.name || '',
            lead_number: followupActiveLead.lead_number || '',
            email: followupActiveLead.email || undefined,
            lead_type: followupActiveLead.lead_type === 'legacy' ? 'legacy' : 'new',
            topic: followupActiveLead.topic || undefined,
            language: followupActiveLead.language,
            category: followupActiveLead.category,
          }}
          onClientUpdate={async () => {
            void fetchLeads({ silent: true });
          }}
        />
      ) : null}
      
      {/* Drawer for lead summary */}
      {drawerOpen && selectedLead && !isDocumentModalOpen && !contactDrawerOpen && !showEditLeadDrawer && (
        <div className="fixed inset-0 z-50 flex">
          {/* Overlay */}
          <div className="fixed inset-0 bg-black/30 transition-opacity duration-300" onClick={closeDrawer} />
          {/* Lead Summary Drawer */}
          <div className={`ml-auto w-full max-w-xl bg-white h-full shadow-2xl flex flex-col animate-slideInRight z-50 rounded-l-2xl relative`} style={{ boxShadow: '0 0 40px 0 rgba(0,0,0,0.2)' }}>
            {/* Header */}
            <div className="bg-white border-b border-gray-200 p-6 rounded-tl-2xl">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-2xl font-bold text-gray-900">Lead Details</h2>
                  <p className="text-gray-500 text-sm mt-1">{selectedLead.lead_number}</p>
                </div>
                <button
                  onClick={closeDrawer}
                  className="btn btn-ghost btn-sm btn-circle hover:bg-gray-100 text-gray-700"
                  aria-label="Close drawer"
                >
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>
              {/* Label */}
              {selectedLead.label && (
                <span className="px-3 py-1 rounded-full text-xs font-semibold bg-purple-100 text-purple-700 border border-purple-200">
                  {selectedLead.label}
                </span>
              )}
            </div>
            
            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Client Name */}
              <div className="flex items-center gap-3 pb-4 border-b border-gray-200">
                <div className="p-2 bg-purple-100 rounded-lg">
                  <UserIcon className="w-6 h-6 text-purple-600" />
                </div>
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-xl text-gray-900">{selectedLead.name}</h3>
                    <span className="text-xs font-bold px-2 py-1 rounded bg-[#3b28c7] text-white">
                      {selectedLead.stage ? getStageName(selectedLead.stage) : 'N/A'}
                    </span>
                  </div>
                  <p className="text-sm text-gray-500">{selectedLead.lead_number}</p>
                </div>
              </div>
              
              {/* Key Info Grid */}
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Expert</div>
                  <div className="text-sm font-bold text-gray-900">{selectedLead.expert || 'Not assigned'}</div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Category</div>
                  <div className="text-sm font-bold text-gray-900">{selectedLead.category || 'N/A'}</div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Handler</div>
                  <div className="text-sm font-bold text-gray-900">{selectedLead.manager || 'Not assigned'}</div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Scheduler</div>
                  <div className="text-sm font-bold text-gray-900">{selectedLead.scheduler || 'Not assigned'}</div>
                </div>
                <div className="p-4">
                  <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Source</div>
                  <div className="text-sm font-bold text-gray-900">{selectedLead.source || 'N/A'}</div>
                </div>
              </div>
              
              {/* Contacts Section */}
              <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-4">
                <div className="flex items-center gap-2 mb-4">
                  <UserIcon className="w-5 h-5 text-purple-600" />
                  <h4 className="font-bold text-lg text-gray-900">Contacts</h4>
                </div>
                {contactsLoading ? (
                  <div className="text-center py-4 text-gray-500">
                    <div className="loading loading-spinner loading-sm"></div>
                    <p className="mt-2 text-xs">Loading contacts...</p>
                  </div>
                ) : contacts.length > 0 ? (
                  <div className="space-y-3">
                    {contacts.map((contact, idx) => (
                      <div
                        key={contact.id || idx}
                        className="bg-white rounded-lg p-4 border border-gray-200 shadow-sm hover:shadow-md transition-shadow duration-200"
                      >
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-purple-600 flex items-center justify-center text-white font-bold text-sm">
                              {contact.name?.charAt(0)?.toUpperCase() || '?'}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sm text-gray-900">{contact.name}</span>
                              {contact.isMain && (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 font-medium">
                                  Main
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {(contact.phone || contact.mobile || contact.email) && (
                          <div className="flex items-center gap-2">
                            {contact.phone && (
                              <button
                                onClick={() => handleContactCall(contact.phone, contact.name)}
                                className="btn btn-circle btn-sm bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-600 hover:text-blue-700 transition-colors"
                                title={`Call ${contact.phone}`}
                              >
                                <PhoneIcon className="w-4 h-4" />
                              </button>
                            )}
                            {contact.mobile && !contact.phone && (
                              <button
                                onClick={() => handleContactCall(contact.mobile, contact.name)}
                                className="btn btn-circle btn-sm bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-600 hover:text-blue-700 transition-colors"
                                title={`Call ${contact.mobile}`}
                              >
                                <PhoneIcon className="w-4 h-4" />
                              </button>
                            )}
                            {contact.email && (
                              <button
                                onClick={() => {
                                  setSelectedLead({ ...selectedLead, email: contact.email });
                                  setIsContactEmailModalOpen(true);
                                }}
                                className="btn btn-circle btn-sm bg-purple-50 hover:bg-purple-100 border-purple-200 text-purple-600 hover:text-purple-700 transition-colors"
                                title={`Email ${contact.email}`}
                              >
                                <EnvelopeIcon className="w-4 h-4" />
                              </button>
                            )}
                            {(contact.phone || contact.mobile) && (
                              <button
                                onClick={() => {
                                  const phoneNumber = contact.phone || contact.mobile;
                                  setSelectedLead({ ...selectedLead, phone: phoneNumber });
                                  setIsContactWhatsAppModalOpen(true);
                                }}
                                className="btn btn-circle btn-sm bg-green-50 hover:bg-green-100 border-green-200 text-green-600 hover:text-green-700 transition-colors"
                                title={`WhatsApp ${contact.phone || contact.mobile}`}
                              >
                                <FaWhatsapp className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                        {(contact.phone || contact.mobile || contact.email) && (
                          <div className="mt-3 pt-3 border-t border-gray-100 text-xs text-gray-600 space-y-1">
                            {contact.phone && <div className="flex items-center gap-2"><PhoneIcon className="w-3 h-3" /> {contact.phone}</div>}
                            {contact.mobile && <div className="flex items-center gap-2"><PhoneIcon className="w-3 h-3" /> {contact.mobile}</div>}
                            {contact.email && <div className="flex items-center gap-2"><EnvelopeIcon className="w-3 h-3" /> {contact.email}</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500">
                    <UserIcon className="w-12 h-12 mx-auto text-gray-300 mb-2" />
                    <p className="text-sm">No contacts available</p>
                  </div>
                )}
              </div>
              
              {/* Documents Button */}
              <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-gray-900 mb-1">Documents</div>
                    <div className="text-xs text-gray-500">
                      {selectedLead.onedrive_folder_link ? 'View client documents' : 'No documents available'}
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setDrawerOpen(false);
                      setIsDocumentModalOpen(true);
                    }}
                    className={`btn btn-outline ${selectedLead.onedrive_folder_link ? '' : 'btn-disabled'}`}
                    style={{ borderColor: '#3b28c7', color: '#3b28c7' }}
                    disabled={!selectedLead.onedrive_folder_link}
                    onMouseEnter={(e) => {
                      if (!e.currentTarget.disabled) {
                        e.currentTarget.style.backgroundColor = '#f3f0ff';
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!e.currentTarget.disabled) {
                        e.currentTarget.style.backgroundColor = 'white';
                      }
                    }}
                  >
                    <FolderIconSolid className="w-5 h-5" />
                    Documents
                    {documentCount > 0 && (
                      <span className="badge text-white ml-2" style={{ backgroundColor: '#3b28c7' }}>{documentCount}</span>
                    )}
                  </button>
                </div>
              </div>
              
              {/* Latest Conversations */}
              <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-4">
                <div className="flex items-center gap-2 mb-4">
                  <ChatBubbleLeftRightIcon className="w-5 h-5 text-purple-600" />
                  <h4 className="font-bold text-lg text-gray-900">Latest Conversations</h4>
                </div>
                {conversationsLoading ? (
                  <div className="text-center py-8 text-gray-500">
                    <div className="loading loading-spinner loading-md"></div>
                    <p className="mt-2">Loading conversations...</p>
                  </div>
                ) : conversations.length > 0 ? (
                  <div className="space-y-3 max-h-[400px] overflow-y-auto">
                    {conversations.map((conv, idx) => (
                      <div
                        key={conv.id || idx}
                        onClick={() => {
                          closeDrawer();
                          navigate(`/clients/${selectedLead.lead_number}?tab=interactions`);
                        }}
                        className={`p-3 rounded-lg border shadow-sm cursor-pointer transition-all hover:shadow-md hover:scale-[1.02] ${
                          conv.direction === 'out' 
                            ? 'bg-white border-purple-200 hover:border-purple-300' 
                            : 'bg-white border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className={`badge badge-sm ${
                              conv.type === 'email' ? 'badge-info' :
                              conv.type === 'whatsapp' ? 'badge-success' :
                              'badge-ghost'
                            }`}>
                              {conv.type === 'email' ? 'Email' :
                               conv.type === 'whatsapp' ? 'WhatsApp' :
                               'Contact'}
                            </span>
                            <span className="text-xs font-medium text-gray-600">{conv.sender}</span>
                          </div>
                          <span className="text-xs text-gray-500">
                            {format(new Date(conv.timestamp), 'dd/MM/yyyy HH:mm')}
                          </span>
                        </div>
                        {conv.subject && (
                          <div className="text-sm font-semibold text-gray-900 mb-1">{conv.subject}</div>
                        )}
                        <div className="text-sm text-gray-700 line-clamp-2">{conv.content}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500">
                    <p className="text-sm">No conversations yet</p>
                  </div>
                )}
              </div>
              
              {/* Comments Section */}
              <div className="bg-white border border-gray-200 rounded-xl shadow-sm p-4">
                <div className="flex items-center gap-2 mb-4">
                  <ChatBubbleLeftRightIcon className="w-5 h-5 text-purple-600" />
                  <h4 className="font-bold text-lg text-gray-900">Comments</h4>
                </div>
                <div className="space-y-3 mb-4 max-h-[200px] overflow-y-auto">
                  {(selectedLead.comments && selectedLead.comments.length > 0) ? (
                    selectedLead.comments.slice().reverse().map((c, idx) => (
                      <div key={idx} className="p-3 flex flex-col">
                        <span className="text-base-content/90">{c.text}</span>
                        <span className="text-xs text-base-content/50 mt-1">{c.user} · {format(new Date(c.timestamp), 'dd/MM/yyyy HH:mm')}</span>
                      </div>
                    ))
                  ) : (
                    <span className="text-base-content/40 text-sm">No comments yet.</span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    className="input input-bordered flex-1 text-sm"
                    placeholder="Add a comment..."
                    value={newComment}
                    onChange={e => setNewComment(e.target.value)}
                    disabled={commentSubmitting}
                    onKeyPress={(e) => {
                      if (e.key === 'Enter' && !commentSubmitting && newComment.trim()) {
                        handleAddComment();
                      }
                    }}
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={handleAddComment}
                    disabled={commentSubmitting || !newComment.trim()}
                  >
                    {commentSubmitting ? 'Adding...' : 'Add'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Contact Drawer */}
      {contactDrawerOpen && selectedLead && (
        <div className="fixed inset-0 flex">
          {/* Overlay */}
          <div className="fixed inset-0 bg-black/30 transition-opacity duration-300 z-[9998]" onClick={closeContactDrawer} />
          <div className="ml-auto w-full max-w-md bg-base-100 h-full shadow-2xl p-8 flex flex-col z-[9999]">
            <div className="animate-slideInRight h-full flex flex-col">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-2xl font-bold">Contact Client</h3>
                <button className="btn btn-ghost btn-sm" onClick={closeContactDrawer}>
                  <XMarkIcon className="w-6 h-6" />
                </button>
              </div>
              <div className="flex flex-col gap-4 flex-1">
                <div>
                  <label className="block font-semibold mb-1">How to contact</label>
                  <select
                    className="select select-bordered w-full"
                    value={newContact.method}
                    onChange={e => handleNewContactChange('method', e.target.value)}
                  >
                    <option value="email">Email</option>
                    <option value="phone">Phone</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="meeting">Meeting</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Date</label>
                  <input
                    type="text"
                    className="input input-bordered w-full"
                    value={newContact.date}
                    onChange={e => handleNewContactChange('date', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Time</label>
                  <input
                    type="text"
                    className="input input-bordered w-full"
                    value={newContact.time}
                    onChange={e => handleNewContactChange('time', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Minutes</label>
                  <input
                    type="number"
                    min="0"
                    className="input input-bordered w-full"
                    value={newContact.length}
                    onChange={e => handleNewContactChange('length', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Content</label>
                  <textarea
                    className="textarea textarea-bordered w-full min-h-[80px]"
                    value={newContact.content}
                    onChange={e => handleNewContactChange('content', e.target.value)}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Observation</label>
                  <textarea
                    className="textarea textarea-bordered w-full min-h-[60px]"
                    value={newContact.observation}
                    onChange={e => handleNewContactChange('observation', e.target.value)}
                  />
                </div>
              </div>
              <div className="mt-6 flex justify-end">
                <button className="btn btn-primary px-8" onClick={handleSaveContact}>
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Call Options Modal */}
      <CallOptionsModal
        isOpen={isCallModalOpen}
        onClose={() => setIsCallModalOpen(false)}
        phoneNumber={callPhoneNumber}
        leadName={callLeadName}
      />

      {/* Document Modal */}
      {selectedLead && (
        <DocumentModal
          isOpen={isDocumentModalOpen}
          onClose={() => {
            setIsDocumentModalOpen(false);
            setSelectedLead(null);
          }}
          leadNumber={selectedLead.lead_number || ''}
          clientName={selectedLead.name || ''}
          onDocumentCountChange={setDocumentCount}
        />
      )}
      {/* Email Thread Modal (copied from InteractionsTab) */}
      {isEmailModalOpen && selectedLead && createPortal(
        <div className="fixed inset-0 bg-black/50 z-[999] flex items-start justify-center p-4">
          <div className="bg-base-100 rounded-2xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden mt-12">
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-base-300">
              <h3 className="text-xl font-bold">Email Thread with {selectedLead.name}</h3>
              <div className="flex items-center gap-2">
                <button className="btn btn-primary btn-sm" onClick={() => setShowCompose(true)}>
                  Compose New Email
                </button>
                <button className="btn btn-ghost btn-sm btn-circle" onClick={() => setIsEmailModalOpen(false)}>
                  <XMarkIcon className="w-6 h-6" />
                </button>
              </div>
            </div>
            {/* Conversation Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {emailsLoading ? (
                <div className="text-center p-8">Loading email history...</div>
              ) : emails.length === 0 ? (
                <div className="text-center p-8 text-base-content/70">No emails found for this client.</div>
              ) : (
                [...emails].reverse().map(email => {
                  // Use sent_at or receivedDateTime for date
                  const sentDate = email.sent_at || email.date || email.receivedDateTime;
                  let formattedDate = 'Unknown date';
                  if (sentDate) {
                    try {
                      formattedDate = new Date(sentDate).toLocaleString();
                    } catch {}
                  }
                  return (
                    <div 
                      key={email.id} 
                      data-email-id={email.id}
                      className={`flex items-end gap-3 ${email.direction === 'outgoing' ? 'flex-row-reverse' : ''}`}
                    >
                      <div className={`avatar placeholder ${email.direction === 'outgoing' ? 'hidden' : ''}`}>
                        <div className="bg-neutral-focus text-neutral-content rounded-full w-10 h-10">
                          <span>{selectedLead.name.charAt(0)}</span>
                        </div>
                      </div>
                      <div className={`chat-bubble max-w-2xl break-words ${email.direction === 'outgoing' ? 'chat-bubble-primary' : 'bg-base-200'}`}> 
                        <div className="flex justify-between items-center text-xs opacity-70 mb-2">
                          <span className="font-bold">{email.from || email.sender_email}</span>
                          <span>{formattedDate}</span>
                        </div>
                        <div className="font-bold mb-2">{email.subject}</div>
                        <div className="prose" dangerouslySetInnerHTML={{ __html: email.bodyPreview || email.body_preview || email.body || '' }} />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Compose Email Modal (Drawer style, copied from InteractionsTab) */}
      {showCompose && selectedLead && createPortal(
        <div className="fixed inset-0 z-[999]">
          <div className="fixed inset-0 bg-black/30" onClick={() => setShowCompose(false)} />
          <div className="fixed inset-y-0 right-0 h-screen w-full max-w-md bg-base-100 shadow-2xl p-8 flex flex-col animate-slideInRight z-[999]">
            <div className="flex items-center justify-end mb-4">
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-circle"
                onClick={() => setShowCompose(false)}
                aria-label="Close compose"
              >
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>
            <div className="flex flex-col gap-4 flex-1">
              <div>
                <label className="block font-semibold mb-1">To</label>
                <input type="text" className="input input-bordered w-full" value={selectedLead.email || ''} disabled />
              </div>
              <div>
                <label className="block font-semibold mb-1">Subject</label>
                <input type="text" className="input input-bordered w-full" value={composeSubject} onChange={e => setComposeSubject(e.target.value)} />
              </div>
              <div>
                <label className="block font-semibold mb-2">Templates</label>
                <div className="flex flex-wrap gap-2">
                  {emailTemplates.map(template => (
                    <button
                      key={template.name}
                      className="btn btn-outline btn-xs"
                      onClick={() => {
                        const uploadLink = 'https://portal.example.com/upload';
                        const processedBody = template.body
                            .replace(/{client_name}/g, selectedLead.name)
                            .replace(/{upload_link}/g, uploadLink);
                        const newSubject = `[${selectedLead.lead_number}] - ${selectedLead.name} - ${selectedLead.topic || ''}`;
                        setComposeBody(processedBody);
                        setComposeSubject(newSubject);
                      }}
                    >
                      {template.name}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <ComposeBodyWithSignature compact>
                  <textarea className="textarea w-full min-h-[120px]" value={composeBody} onChange={e => setComposeBody(e.target.value)} />
                </ComposeBodyWithSignature>
              </div>
              {/* Attachments Section */}
              <div>
                <label className="block font-semibold mb-1">Attachments</label>
                <div className="p-4 bg-base-200 rounded-lg">
                  <div className="mb-2">
                    <ComposeAttachmentPreviews
                      files={composeAttachments}
                      onRemove={(index) =>
                        setComposeAttachments((prev) => prev.filter((_, i) => i !== index))
                      }
                      className=""
                    />
                  </div>
                  <label htmlFor="file-upload" className="btn btn-outline btn-sm w-full">
                    <PaperClipIcon className="w-4 h-4" /> Add Attachment
                  </label>
                  <input id="file-upload" type="file" className="hidden" onChange={(e) => e.target.files && handleAttachmentUpload(e.target.files)} />
                </div>
              </div>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                className="btn btn-primary px-8"
                disabled={sending}
                onClick={async () => {
                  if (!selectedLead || !instance || !accounts[0]) return;
                  setSending(true);
                  try {
                    const tokenResponse = await acquireToken(instance, accounts[0]);
                    const senderName = accounts[0]?.name || 'Your Team';
                    await sendClientEmail(
                      tokenResponse.accessToken,
                      composeSubject,
                      composeBody,
                      selectedLead,
                      senderName,
                      composeAttachments
                    );
                    setShowEmailSentModal(true);
                    // Refresh emails after sending
                    setEmailsLoading(true);
                    await syncClientEmails(tokenResponse.accessToken, selectedLead);
                    const { data } = await supabase.from('emails').select('*').eq('client_id', selectedLead.id).order('sent_at', { ascending: false });
                    setEmails(data || []);
                    setIsEmailModalOpen(false); // Close the email thread modal after sending
                  } catch (e: any) {
                    toast.error(e?.message || 'Failed to send email.');
                  }
                  setSending(false);
                }}
              >
                {sending ? 'Sending...' : 'Send'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      <EmailSentSuccessModal
        open={showEmailSentModal}
        onClose={() => setShowEmailSentModal(false)}
        recipient={selectedLead?.email}
      />
      {/* WhatsApp Modal (copied from InteractionsTab) */}
      {isWhatsAppOpen && selectedLead && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/50">
          <div className="bg-base-100 rounded-2xl shadow-2xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden relative animate-fadeInUp">
            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-3 bg-primary text-white">
              <div className="avatar placeholder">
                <div className="bg-primary text-white rounded-full w-10 h-10 flex items-center justify-center font-bold">
                  {selectedLead.name.split(' ').map(n => n[0]).join('').toUpperCase()}
                </div>
              </div>
              <div className="flex-1">
                <div className="font-semibold text-lg">{selectedLead.name}</div>
                <div className="text-xs text-primary-content/80">online</div>
              </div>
              <button className="btn btn-ghost btn-sm text-white" onClick={() => setIsWhatsAppOpen(false)}>
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>
            {/* Chat Area */}
            <div className="flex-1 overflow-y-auto px-4 py-6 bg-green-50" style={{ background: 'url(https://www.transparenttextures.com/patterns/cubes.png)', backgroundSize: 'auto' }}>
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-5">
                  {whatsAppChatMessages.map((msg: any, idx: number) => (
                    <div key={msg.id || idx} className={`flex ${msg.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[75%] px-4 py-2 rounded-2xl shadow text-sm relative ${msg.direction === 'out' ? 'bg-primary text-white rounded-br-md' : 'bg-white text-gray-900 rounded-bl-md border border-base-200'}`} style={{ wordBreak: 'break-word' }}>
                        {msg.content}
                        <div className="flex items-center gap-1 mt-1 text-[10px] opacity-70 justify-end">
                          <span>{msg.time}</span>
                          {msg.direction === 'out' && (
                            <span className="inline-block align-middle">
                              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4 text-blue-400" style={{ display: 'inline' }}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            {/* Input Area */}
            <form className="flex items-center gap-2 px-4 py-3 bg-base-200" onSubmit={async e => {
              e.preventDefault();
              if (whatsAppInput.trim()) {
                const now = new Date();
                const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                // Save WhatsApp message to DB (Supabase)
                let senderId = null;
                let senderName = 'You';
                try {
                  const { data: { user } } = await supabase.auth.getUser();
                  if (user?.id) {
                    // Look up the internal user id by auth_id
                    const { data: userRow, error: userLookupError } = await supabase
                      .from('users')
                      .select('id, full_name, email')
                      .eq('auth_id', user.id)
                      .single();
                    if (userLookupError || !userRow) {
                      toast.error('Could not find your user profile in the database.');
                      return;
                    }
                    senderId = userRow.id;
                    if (userRow.full_name) senderName = userRow.full_name;
                    else if (userRow.email) senderName = userRow.email;
                  }
                  // Insert into whatsapp_messages table
                  const { error: insertError } = await supabase
                    .from('whatsapp_messages')
                    .insert([
                      {
                        lead_id: selectedLead.id,
                        sender_id: senderId,
                        sender_name: senderName,
                        direction: 'out',
                        message: whatsAppInput,
                        sent_at: now.toISOString(),
                        status: 'sent',
                      }
                    ]);
                  if (insertError) {
                    console.error('[WhatsApp Insert Error]', insertError);
                    toast.error('Failed to save WhatsApp message: ' + insertError.message);
                    return;
                  }
                  // Stage evaluation is handled automatically by database triggers
                  
                  // Fetch latest WhatsApp messages for this lead
                  const { data: whatsappData, error: fetchError } = await supabase
                    .from('whatsapp_messages')
                    .select('*')
                    .eq('lead_id', selectedLead.id)
                    .order('sent_at', { ascending: false });
                  let whatsappInteractions: any[] = [];
                  if (!fetchError && whatsappData) {
                    whatsappInteractions = whatsappData.map((msg: any) => ({
                      id: `whatsapp_${msg.id}`,
                      date: msg.sent_at ? new Date(msg.sent_at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '',
                      time: msg.sent_at ? new Date(msg.sent_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '',
                      raw_date: msg.sent_at,
                      employee: msg.sender_name,
                      direction: msg.direction,
                      kind: 'whatsapp',
                      length: '',
                      content: msg.message,
                      observation: '',
                      editable: false,
                    }));
                  }
                  // Merge WhatsApp interactions into manual_interactions for timeline
                  const manualInteractions = selectedLead.manual_interactions || [];
                  const filteredManual = manualInteractions.filter(i => i.kind !== 'whatsapp');
                  const updatedInteractions = [...filteredManual, ...whatsappInteractions];
                  await supabase
                    .from('leads')
                    .update({ manual_interactions: updatedInteractions })
                    .eq('id', selectedLead.id);
                  // Fetch the updated lead from Supabase
                  const { data: updatedLeadArr, error: fetchLeadError } = await supabase
                    .from('leads')
                    .select('*')
                    .eq('id', selectedLead.id)
                    .single();
                  if (!fetchLeadError && updatedLeadArr) {
                    setSelectedLead(updatedLeadArr);
                    setLeads(prevLeads => prevLeads.map(l => l.id === selectedLead.id ? updatedLeadArr : l));
                  } else {
                    // fallback: update selectedLead locally
                    setSelectedLead({ ...selectedLead, manual_interactions: updatedInteractions });
                  }
                  setWhatsAppInput("");
                  toast.success('WhatsApp message sent!');
                } catch (err) {
                  console.error('Failed to save WhatsApp message to DB', err);
                  toast.error('Unexpected error saving WhatsApp message.');
                }
              }
            }}>
              <button type="button" className="btn btn-ghost btn-circle">
                <FaceSmileIcon className="w-6 h-6 text-gray-500" />
              </button>
              <button type="button" className="btn btn-ghost btn-circle">
                <PaperClipIcon className="w-6 h-6 text-gray-500" />
              </button>
              <input
                type="text"
                className="input input-bordered flex-1 rounded-full"
                placeholder="Type a message"
                value={whatsAppInput}
                onChange={e => setWhatsAppInput(e.target.value)}
              />
              <button type="submit" className="btn btn-success btn-circle">
                <PaperAirplaneIcon className="w-6 h-6" />
              </button>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Assignment Modal */}
      {assignmentModalOpen && createPortal(
        <div className="fixed inset-0 bg-black/50 z-[999] flex items-center justify-center p-4">
          <div className="bg-base-100 rounded-2xl shadow-xl w-full h-full max-w-none max-h-none flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-base-300">
              <div>
                <h3 className="text-2xl font-bold">Assign {pipelineMode === 'closer' ? 'Closer' : 'Scheduler'} to Leads</h3>
                <p className="text-base-content/70 mt-1">
                  {pipelineMode === 'closer' 
                    ? 'Unassigned leads and leads with old closer interactions' 
                    : 'Unassigned leads and leads with old scheduler interactions'
                  }
                </p>
              </div>
              <button 
                className="btn btn-ghost btn-circle" 
                onClick={() => setAssignmentModalOpen(false)}
              >
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>

            {/* Search and Sort Controls */}
            <div className="p-6 border-b border-base-300">
              <div className="flex flex-col gap-4">
                {/* Search and Sort Row */}
                <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
                  {/* Search Bar */}
                  <div className="relative flex items-center w-full md:w-80">
                    <MagnifyingGlassIcon className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-base-content/50" />
                    <input
                      type="text"
                      placeholder="Search by name or lead number..."
                      className="input input-bordered w-full pl-10"
                      value={assignmentSearchQuery}
                      onChange={e => setAssignmentSearchQuery(e.target.value)}
                    />
                  </div>
                  
                  {/* Stage Filter Dropdown */}
                  <div className="flex items-center gap-2">
                    <select
                      className="select select-bordered select-sm"
                      value={assignmentStageFilter}
                      onChange={e => setAssignmentStageFilter(e.target.value)}
                    >
                      <option value="">All Stages</option>
                      {assignmentStageOptions.map(stage => (
                        <option key={stage} value={stage}>{stage}</option>
                      ))}
                    </select>
                  </div>
                  
                  {/* Sort Controls */}
                  <div className="flex gap-2">
                    <button
                      className={`btn btn-sm ${assignmentSortColumn === 'created_at' ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => handleAssignmentSort('created_at')}
                    >
                      Date Created
                      {assignmentSortColumn === 'created_at' && (
                        <span className="ml-1">{assignmentSortDirection === 'asc' ? '▲' : '▼'}</span>
                      )}
                    </button>
                    <button
                      className={`btn btn-sm ${assignmentSortColumn === 'offer' ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => handleAssignmentSort('offer')}
                    >
                      Offer Amount
                      {assignmentSortColumn === 'offer' && (
                        <span className="ml-1">{assignmentSortDirection === 'asc' ? '▲' : '▼'}</span>
                      )}
                    </button>
                    <button
                      className={`btn btn-sm ${assignmentSortColumn === 'probability' ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => handleAssignmentSort('probability')}
                    >
                      Probability
                      {assignmentSortColumn === 'probability' && (
                        <span className="ml-1">{assignmentSortDirection === 'asc' ? '▲' : '▼'}</span>
                      )}
                    </button>
                  </div>
                </div>
                
                    </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
              {assignmentLoading ? (
                <div className="text-center p-8">
                  <div className="loading loading-spinner loading-lg"></div>
                  <p className="mt-4 text-base-content/60">Loading leads for assignment...</p>
                </div>
              ) : sortedAssignmentLeads.length === 0 ? (
                <div className="text-center p-8">
                  <UserIcon className="w-16 h-16 mx-auto mb-4 opacity-50" />
                  <p className="text-lg font-medium">
                    {assignmentSearchQuery ? 'No leads match your search' : 'No leads available for assignment'}
                  </p>
                  <p className="text-sm text-base-content/60">
                    {assignmentSearchQuery 
                      ? 'Try adjusting your search terms'
                      : 'All leads are properly assigned or have recent interactions'
                    }
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {sortedAssignmentLeads.map((lead) => (
                    <div
                      key={lead.id}
                      className="bg-white rounded-xl p-4 pt-12 shadow-md border border-gray-100 hover:shadow-lg transition-all duration-200 cursor-pointer relative min-h-[280px]"
                      onClick={() => window.open(`/clients/${lead.lead_number}`, '_blank')}
                    >
                      {/* Lead Header */}
                      <div className="flex items-center justify-between mb-3 pr-32">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <span className="text-xs font-semibold text-gray-400 tracking-widest flex-shrink-0">{lead.lead_number}</span>
                          <span className="w-1 h-1 bg-gray-300 rounded-full flex-shrink-0"></span>
                          <span className="text-sm font-bold text-gray-900 truncate">{lead.name}</span>
                        </div>
                        {lead.label && (
                          <span className="px-2 py-1 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20 flex-shrink-0 ml-2">
                            {lead.label}
                          </span>
                        )}
                      </div>

                      {/* Lead Details */}
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-500">Stage:</span>
                          <span className="font-semibold">{lead.stage ? getStageName(lead.stage) : 'N/A'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Probability:</span>
                          <span className={`font-semibold ${
                            (lead.probability || 0) >= 80 ? 'text-green-600' :
                            (lead.probability || 0) >= 60 ? 'text-yellow-600' :
                            (lead.probability || 0) >= 40 ? 'text-orange-600' :
                            'text-red-600'
                          }`}>
                            {lead.probability !== undefined && lead.probability !== null ? `${lead.probability}%` : 'N/A'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Offer:</span>
                          <span className="font-semibold">
                            {lead.balance !== undefined && lead.balance !== null 
                              ? `${getCurrencySymbol(lead.balance_currency)}${lead.balance}` 
                              : 'N/A'}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Created:</span>
                          <span className="font-semibold">{format(parseISO(lead.created_at), 'dd/MM/yyyy')}</span>
                        </div>
                        {/* Debug: Always show topic and category to see what's happening */}
                        <div className="flex justify-between">
                          <span className="text-gray-500">Topic:</span>
                          <span className="font-semibold truncate max-w-[120px]" title={lead.topic || 'null'}>{lead.topic || 'N/A'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-gray-500">Category:</span>
                          <span className="font-semibold truncate max-w-[120px]" title={lead.category || 'null'}>{lead.category || 'N/A'}</span>
                        </div>
                        {lead.meetings && lead.meetings.length > 0 && (
                          <div className="flex justify-between">
                            <span className="text-gray-500">Meeting:</span>
                            <span className="font-semibold">{lead.meetings[0].meeting_date}</span>
                          </div>
                        )}
                      </div>

                      {/* Assignment Button */}
                      <div className="mt-4 pt-3 border-t border-gray-100">
                        <button
                          onClick={(e) => {
                            e.stopPropagation(); // Prevent card click when clicking button
                            handleAssignToLead(lead);
                          }}
                          disabled={assigningLead === lead.id.toString()}
                          className="btn btn-primary btn-sm w-full flex items-center justify-center gap-2"
                        >
                          {assigningLead === lead.id.toString() ? (
                            <>
                              <div className="loading loading-spinner loading-xs"></div>
                              Assigning...
                            </>
                          ) : (
                            <>
                              <UserIcon className="w-4 h-4" />
                              Assign as {pipelineMode === 'closer' ? 'Closer' : 'Scheduler'}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
      
      <EditLeadDrawer
        isOpen={showEditLeadDrawer}
        onClose={() => setShowEditLeadDrawer(false)}
        lead={
          selectedLead && showEditLeadDrawer
            ? {
                id: selectedLead.id,
                lead_number: selectedLead.lead_number,
                lead_type: selectedLead.lead_type ?? 'new',
                name: selectedLead.name,
                topic: selectedLead.topic ?? undefined,
                category: selectedLead.category ?? undefined,
                source: selectedLead.source ?? undefined,
                language: getLanguageName(selectedLead.language_id, selectedLead.language),
                probability: selectedLead.probability ?? null,
                number_of_applicants_meeting: selectedLead.number_of_applicants_meeting,
                potential_applicants_meeting: selectedLead.potential_applicants_meeting,
                balance: selectedLead.balance,
                total: selectedLead.total,
                balance_currency: selectedLead.balance_currency,
                currency_id: (selectedLead as LeadForPipeline & { currency_id?: number | null }).currency_id ?? null,
                next_followup: selectedLead.next_followup,
                eligible: selectedLead.eligible,
                tags: selectedLead.tags ?? null,
              }
            : null
        }
        onSave={async () => {
          holdPipelineScroll();
          void fetchLeads({ silent: true });
          setSelectedLead(null);
          releasePipelineScroll();
        }}
      />

      {/* My Stats Modal */}
      {showMyStatsModal && (
        <div className="modal modal-open">
          <div className="modal-box max-w-4xl w-[95vw] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-2xl font-bold flex items-center gap-2">
                  <ChartBarIcon className="w-6 h-6" />
                  My {pipelineMode === 'closer' ? 'Contracts Signed' : 'Meetings Created'} Statistics
                </h3>
                <p className="text-sm text-gray-500 mt-1">Last 30 days</p>
              </div>
              <button
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setShowMyStatsModal(false)}
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {loadingMyStats ? (
              <div className="flex justify-center items-center py-12">
                <span className="loading loading-spinner loading-lg text-primary"></span>
              </div>
            ) : myStatsData ? (
              <div className="space-y-6">
                {/* Summary Cards */}
                <div className="grid grid-cols-1 md:grid-cols-1 gap-4">
                  <div className="bg-white rounded-xl p-6 shadow-lg border border-gray-200">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-gray-600">
                          Total {pipelineMode === 'closer' ? 'Contracts Signed' : 'Meetings Created'}
                        </p>
                        <p className="text-3xl font-bold text-gray-900 mt-2">{myStatsData.total}</p>
                        <p className="text-xs text-gray-500 mt-1">Last 30 days</p>
                      </div>
                      <div className="bg-primary/10 rounded-full p-4">
                        <ChartBarIcon className="w-8 h-8 text-primary" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bar Chart */}
                {myStatsData.dailyStats.length > 0 ? (
                  <div className="bg-white rounded-xl p-6 shadow-lg border border-gray-200">
                    <h4 className="text-lg font-semibold text-gray-900 mb-4">
                      Daily {pipelineMode === 'closer' ? 'Contracts Signed' : 'Meetings Created'}
                    </h4>
                    <div className="w-full h-80">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={myStatsData.dailyStats}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                          <XAxis 
                            dataKey="date" 
                            tick={{ fontSize: 12, fill: '#222' }}
                            tickFormatter={(value) => {
                              const date = new Date(value);
                              return `${date.getDate()}/${date.getMonth() + 1}`;
                            }}
                          />
                          <YAxis 
                            allowDecimals={false}
                            tick={{ fontSize: 12, fill: '#222' }}
                          />
                          <Tooltip
                            labelFormatter={(value) => {
                              const date = new Date(value);
                              return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
                            }}
                            formatter={(value: any) => [value, pipelineMode === 'closer' ? 'Contracts' : 'Meetings']}
                          />
                          <Bar 
                            dataKey="count" 
                            fill="#3b28c7"
                            radius={[8, 8, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white rounded-xl p-8 shadow-lg border border-gray-200 text-center">
                    <p className="text-gray-500">No data available for the last 30 days</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex justify-center items-center py-12">
                <p className="text-gray-500">No data available</p>
              </div>
            )}
          </div>
          <div className="modal-backdrop" onClick={() => setShowMyStatsModal(false)}></div>
        </div>
      )}

      {/* Follow-up date editor */}
      {editingFollowUpLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={closeFollowUpModal}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Follow-up date</h3>
                <p className="mt-1 text-sm text-gray-500">
                  {editingFollowUpLead.lead_number} · {editingFollowUpLead.name}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-circle"
                onClick={closeFollowUpModal}
                disabled={savingFollowUp}
                aria-label="Close"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            <label className="mt-5 block text-sm font-medium text-gray-700" htmlFor="pipeline-follow-up-date">
              Your follow-up date
            </label>
            <input
              id="pipeline-follow-up-date"
              type="date"
              className="input input-bordered mt-2 w-full"
              value={followUpDraft}
              onChange={(e) => setFollowUpDraft(e.target.value)}
              disabled={savingFollowUp}
            />
            <p className="mt-2 text-xs text-gray-400">
              Leave empty and save to clear the date. Only you see this follow-up.
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost rounded-full"
                onClick={closeFollowUpModal}
                disabled={savingFollowUp}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary rounded-full"
                onClick={() => void saveFollowUpDate()}
                disabled={savingFollowUp}
              >
                {savingFollowUp ? <span className="loading loading-spinner loading-sm" /> : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PipelineLastInteractionsModal
        lead={interactionsFor}
        onClose={() => setInteractionsFor(null)}
      />

      <LeadFollowupAiDrawer
        open={followupLead != null}
        lead={followupLead}
        onClose={() => setFollowupLead(null)}
      />
      </div>
    </div>
  );
};

export default PipelinePage; 