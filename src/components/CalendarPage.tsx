import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { supabase, tryRefreshThenExpire } from '../lib/supabase';
import { upsertEmailsKeepExistingLeadLinks } from '../lib/graphEmailSync';
import { useAuthContext } from '../contexts/AuthContext';
import { resolveSessionUser } from '../lib/resolveSessionUser';
import { getMobileAwareCacheTtlMs } from '../lib/mobileCache';
import { Link, useNavigate, useNavigationType, useLocation } from 'react-router-dom';
import { useCachedFetch } from '../hooks/useCachedFetch';
import { usePersistedState } from '../hooks/usePersistedState';
import { CalendarIcon, CalendarDaysIcon, FunnelIcon, UserIcon, CurrencyDollarIcon, VideoCameraIcon, MapPinIcon, ChevronDownIcon, DocumentArrowUpIcon, FolderIcon, ClockIcon, ChevronLeftIcon, ChevronRightIcon, AcademicCapIcon, QuestionMarkCircleIcon, XMarkIcon, PaperAirplaneIcon, FaceSmileIcon, PaperClipIcon, Bars3Icon, Squares2X2Icon, UserGroupIcon, UserPlusIcon, TruckIcon, BookOpenIcon, FireIcon, PencilIcon, PhoneIcon, EyeIcon, PencilSquareIcon, CheckIcon, CheckBadgeIcon, XCircleIcon, CheckCircleIcon, ExclamationTriangleIcon, EllipsisVerticalIcon, PlusIcon, MagnifyingGlassIcon, DocumentTextIcon, BuildingOfficeIcon } from '@heroicons/react/24/outline';
import MobileBottomSheet from './MobileBottomSheet';
import { MeetingJoinLinkMenu } from './MeetingJoinLinkMenu';
import {
  extractTeamsJoinUrlFromGraphPayload,
  getValidTeamsLink as normalizeMeetingJoinLink,
} from '../lib/meetingJoinLink';
import { queryTenantsMeetingLocations, resolveMeetingLocationJoinLink } from '../lib/meetingLocationUtils';
import DocumentModal from './DocumentModal';
import {
  resolveStaffMeetingDocumentsContext,
  resolveStaffMeetingLinkedLead,
  type StaffMeetingDocumentsContext,
} from '../lib/staffMeetingDocuments';
import { InternalMeetingTypeBadge } from '../lib/internalMeetingTypeBadge';
import { recruitmentUserDisplayName } from '../lib/recruitmentDigitalContracts';
import { ensureRecruitmentCandidateParticipant } from '../lib/recruitmentMeetingParticipants';
import {
  fetchParticipantNamesByMeetingIds,
  formatMeetingAttendeesDisplay,
} from '../lib/staffMeetingParticipants';
import { isMeetingBookedViaClientPortal } from '../lib/clientBookingApi';
import { buildCalendarClientRoute as buildClientRoute } from '../lib/calendarClientRoute';
import ClientPortalBookingBadge from './client-booking/ClientPortalBookingBadge';
import { FaFileExcel, FaWhatsapp } from 'react-icons/fa';
import { BellAlertIcon, EnvelopeIcon } from '@heroicons/react/24/outline';
import { createPortal } from 'react-dom';
import { useMsal } from '@azure/msal-react';
import { loginRequest } from '../msalConfig';
import { toast } from 'react-hot-toast';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import sanitizeHtml from '../lib/sanitizeHtml';
import { convertBodyToHtml } from '../lib/emailBodyHtml';
import { buildApiUrl } from '../lib/api';
import { fetchLeadActionPanelData } from '../lib/leadActionCounts';
import CalendarLeadRecentInteractions from './calendar/CalendarLeadRecentInteractions';
import CalendarLeadFilterSearch from './calendar/CalendarLeadFilterSearch';
import {
  fetchGlobalCalendarMeetings,
  isCalendarGlobalLeadSearchActive,
  meetingMatchesCalendarLeadFilter,
} from '../lib/calendarLeadFilter';
import { fetchStageNames, getStageName, refreshStageNames, getStageColour, getSoftStageBadgeStyle } from '../lib/stageUtils';
import TeamsMeetingModal from './TeamsMeetingModal';
import StaffMeetingEditModal from './StaffMeetingEditModal';
import MeetingNotifyControls from './MeetingNotifyControls';
import BulkMeetingRemindersDrawer from './calendar/BulkMeetingRemindersDrawer';
import { isBulkReminderEligibleMeeting } from '../lib/bulkMeetingReminders';
import {
  describeMeetingReminderMark,
  fetchMeetingReminderMarks,
  type MeetingReminderMark,
} from '../lib/meetingReminderSends';
import DepartmentList from './DepartmentList';
import SchedulerWhatsAppModal from './SchedulerWhatsAppModal';
import SchedulerEmailThreadModal from './SchedulerEmailThreadModal';
import PortalMeetingRequestsModal from './portal/PortalMeetingRequestsModal';
import { usePortalMeetingRequests } from '../hooks/usePortalMeetingRequests';
import * as XLSX from 'xlsx';
import { getRoleDisplayName } from '../lib/employeeRoles';

const DEBUG_CALENDAR = String(import.meta.env.VITE_DEBUG_CALENDAR || '').toLowerCase() === 'true';
const calDebug = (...args: any[]) => {
  if (!DEBUG_CALENDAR) return;
  // eslint-disable-next-line no-console
  console.log(...args);
};

let cachedCalendarEmailToName: Map<string, string> | null = null;
let cachedCalendarEmailToNameAtMs: number | null = null;
let cachedCalendarEmailToNamePromise: Promise<Map<string, string>> | null = null;
const CALENDAR_EMAILMAP_DESKTOP_TTL_MS = 30 * 60 * 1000;

function getCalendarEmailMapTtlMs(): number {
  return getMobileAwareCacheTtlMs(CALENDAR_EMAILMAP_DESKTOP_TTL_MS);
}

/** Lookup users row by auth user (auth_id first, email fallback). */
async function fetchCrmUserByAuthUser(
  user: { id: string; email?: string | null },
  select: string,
): Promise<Record<string, unknown> | null> {
  const byAuth = await supabase.from('users').select(select).eq('auth_id', user.id).maybeSingle();
  if (byAuth.data) return byAuth.data as unknown as Record<string, unknown>;
  if (user.email) {
    const byEmail = await supabase.from('users').select(select).eq('email', user.email).maybeSingle();
    if (byEmail.data) return byEmail.data as unknown as Record<string, unknown>;
  }
  return null;
}

// Email templates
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

// Helper to acquire token, falling back to popup/redirect if silent auth fails
const acquireToken = async (instance: any, account: any) => {
  const { getAccessTokenWithFallback } = await import('../lib/graph');
  const accessToken = await getAccessTokenWithFallback(instance, loginRequest, account, () => {
    toast('Your session has expired. Please sign in again.', { icon: '🔑' });
  });
  if (!accessToken) {
    throw new Error('Microsoft sign-in is required');
  }
  return { accessToken };
};

// Microsoft Graph API: Send email
async function sendClientEmail(token: string, subject: string, body: string, client: any, senderName: string, attachments: { name: string; contentType: string; contentBytes: string }[]) {
  // Get the user's email signature from the database
  const { getCurrentUserEmailSignature, inlineSignatureImagesForSend } = await import('../lib/emailSignature');
  const userSignature = await getCurrentUserEmailSignature();

  const htmlBody = convertBodyToHtml(body);

  // Handle signature (HTML or plain text)
  let signatureHtml = '';
  const inlineAttachments: Array<{
    name: string;
    contentType: string;
    contentBytes: string;
    contentId: string;
    isInline: true;
  }> = [];
  if (userSignature) {
    if (userSignature.includes('<') && userSignature.includes('>')) {
      const inlined = await inlineSignatureImagesForSend(userSignature);
      signatureHtml = `<div><br></div><div><br></div>${inlined.html}`;
      inlineAttachments.push(...inlined.inlineAttachments);
    } else {
      signatureHtml = convertBodyToHtml(userSignature);
    }
  } else {
    signatureHtml = convertBodyToHtml(`Best regards,\n${senderName}\nDecker Pex Levi Law Offices`);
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

  const message = {
    subject: subject,
    body: {
      contentType: 'HTML',
      content: fullBody,
    },
    toRecipients: [
      {
        emailAddress: {
          address: client.email,
        },
      },
    ],
    attachments: messageAttachments,
  };

  const response = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ message }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to send email: ${errorText}`);
  }
}

// Microsoft Graph API: Fetch emails for a client and sync to DB
async function syncClientEmails(token: string, client: any) {
  if (!client.email || !client.lead_number) return;

  // Use $search for a more robust query. It searches across common fields.
  // The search term should be enclosed in quotes for Graph API.
  const searchQuery = `"${client.lead_number}" OR "${client.email}"`;

  const url = `https://graph.microsoft.com/v1.0/me/messages?$search=${encodeURIComponent(searchQuery)}&$top=50&$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,conversationId,hasAttachments`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      ConsistencyLevel: 'eventual' // Required for $search
    }
  });
  if (!res.ok) {
    const errorText = await res.text();
    console.error("Microsoft Graph API error:", errorText);
    // Try to parse for a more specific error from Graph
    try {
      const errorJson = JSON.parse(errorText);
      if (errorJson?.error?.message) {
        throw new Error(`Graph API Error: ${errorJson.error.message}`);
      }
    } catch (e) { }
    throw new Error('Failed to fetch from Microsoft Graph');
  }

  const json = await res.json();
  const messages = json.value || [];

  // With a broad search, the client-side safeguard is even more important.
  const clientMessages = messages.filter((msg: any) =>
    (msg.subject && msg.subject.includes(client.lead_number!)) ||
    (msg.from?.emailAddress?.address.toLowerCase() === client.email!.toLowerCase()) ||
    (msg.toRecipients || []).some((r: any) => r.emailAddress.address.toLowerCase() === client.email!.toLowerCase()) ||
    (msg.ccRecipients || []).some((r: any) => r.emailAddress.address.toLowerCase() === client.email!.toLowerCase())
  );

  if (clientMessages.length === 0) {
    console.log("No relevant emails found after filtering.");
    return;
  }

  // Sort the messages by date on the client side.
  clientMessages.sort((a: any, b: any) => new Date(b.receivedDateTime).getTime() - new Date(a.receivedDateTime).getTime());

  // Fetch attachments for messages that have them
  for (const msg of clientMessages) {
    if (msg.hasAttachments) {
      const attachmentsUrl = `https://graph.microsoft.com/v1.0/me/messages/${msg.id}/attachments?$select=id,name,contentType,size,isInline`;
      const attachmentsRes = await fetch(attachmentsUrl, { headers: { Authorization: `Bearer ${token}` } });
      if (attachmentsRes.ok) {
        const attachmentsJson = await attachmentsRes.json();
        msg.attachments = (attachmentsJson.value || []).map((att: any) => ({
          ...att,
          sizeInBytes: att.size // Correcting the property name from sizeInBytes to size
        }));
      }
    }
  }

  // 4. Prepare data for Supabase (upsert to avoid duplicates)
  const emailsToUpsert = clientMessages.map((msg: any) => {
    const isOutgoing = msg.from?.emailAddress?.address.toLowerCase().includes('lawoffice.org.il');
    const originalBody = msg.body?.content || '';
    const processedBody = !isOutgoing ? stripSignatureAndQuotedText(originalBody) : originalBody;

    return {
      message_id: msg.id,
      client_id: client.id,
      thread_id: msg.conversationId,
      sender_name: msg.from?.emailAddress?.name,
      sender_email: msg.from?.emailAddress?.address,
      recipient_list: (msg.toRecipients || []).map((r: any) => r.emailAddress.address).join(', '),
      subject: msg.subject,
      body_preview: processedBody,
      sent_at: msg.receivedDateTime,
      direction: isOutgoing ? 'outgoing' : 'incoming',
      attachments: msg.attachments || null,
    };
  });

  await upsertEmailsKeepExistingLeadLinks(emailsToUpsert);
}

// Helper function to strip signatures and quoted text from emails
const stripSignatureAndQuotedText = (html: string): string => {
  if (!html) return '';

  // Remove HTML tags
  const text = html.replace(/<[^>]*>/g, '');

  // Remove common email signatures and quoted text
  const lines = text.split('\n');
  const cleanedLines = [];

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip signature lines
    if (trimmed.startsWith('--') ||
      trimmed.startsWith('Best regards') ||
      trimmed.startsWith('Sincerely') ||
      trimmed.startsWith('Thank you') ||
      trimmed.includes('Decker Pex Levi Law Offices') ||
      trimmed.includes('lawoffice.org.il')) {
      break;
    }

    // Skip quoted text (lines starting with >)
    if (trimmed.startsWith('>')) {
      continue;
    }

    cleanedLines.push(line);
  }

  return cleanedLines.join('\n').trim();
};

// Add a helper for currency symbol
const getCurrencySymbol = (currency?: string) => {
  switch (currency) {
    case 'USD': return '$';
    case 'EUR': return '€';
    case 'NIS':
    default: return '₪';
  }
};

/** Local calendar YYYY-MM-DD (matches appliedFromDate / date inputs; avoids UTC day shift from toISOString). */
const formatLocalDateYmd = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const parseLocalYmd = (ymd: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd).trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
};

const addDaysToYmd = (ymd: string, delta: number): string => {
  const d = parseLocalYmd(ymd);
  if (!d) return ymd;
  d.setDate(d.getDate() + delta);
  return formatLocalDateYmd(d);
};

const getCalendarRangeKey = (from: string, to: string) => `${from}|${to}`;

/** True if any meeting row falls in the applied range (guards stale persisted cache). */
const meetingsOverlapRange = (list: any[], from: string, to: string): boolean => {
  if (!from || !to || !Array.isArray(list) || list.length === 0) return false;
  return list.some((m) => {
    const d = m?.meeting_date;
    return typeof d === 'string' && d >= from && d <= to;
  });
};

// Module-level caches so they survive component unmount/remount when the user
// navigates away and comes back. Keyed by date-range so each range is independent.
const calendarMeetingsByRangeCache: Map<
  string,
  { meetings: any[]; staffMeetings: any[]; fetchedAt: number }
> = new Map();
const calendarLastMeetingsFetchedAtMsByRange: Map<string, number> = new Map();

type CalendarMeetingLocationCache = {
  locations: Record<number, string>;
  links: Record<string, string>;
  nameToId: Record<string, number>;
  physical: Record<number, boolean>;
};

let calendarMeetingLocationCache: CalendarMeetingLocationCache | null = null;

/** In-memory meetings cache TTL — shorter on mobile so resume shows fresher data. */
function getCalendarMeetingsCacheTtlMs(): number {
  if (typeof window === 'undefined') return 10 * 60 * 1000;
  return window.matchMedia('(max-width: 767px)').matches ? 2 * 60 * 1000 : 10 * 60 * 1000;
}

/** Refetch on tab resume when data is older than this threshold. */
function getCalendarResumeStaleMs(): number {
  if (typeof window === 'undefined') return 2 * 60 * 1000;
  return window.matchMedia('(max-width: 767px)').matches ? 45_000 : 2 * 60 * 1000;
}

// Department mapping is now loaded dynamically from database

type MeetingParticipantEntry = {
  key: string;
  label: string;
  employeeId: string | number | null | undefined;
};

function getMeetingParticipantEntries(meeting: any, lead: any): MeetingParticipantEntry[] {
  const entries: MeetingParticipantEntry[] = [];
  if (meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') return entries;

  if (meeting.calendar_type === 'active_client') {
    entries.push({
      key: 'handler',
      label: 'Handler',
      employeeId: lead.handler_id || lead.handler || meeting.handler,
    });
  } else {
    entries.push({
      key: 'manager',
      label: 'Manager',
      employeeId: lead.manager_id || lead.manager || meeting.meeting_manager_id || meeting.meeting_manager,
    });
    const helperId = lead.helper_id || lead.helper || meeting.helper;
    if (helperId && helperId !== '--' && helperId !== 'N/A' && helperId !== 'Not_assigned' && helperId !== '---') {
      entries.push({ key: 'helper', label: 'Helper', employeeId: helperId });
    }
  }

  if (meeting.calendar_type === 'active_client' || meeting.calendar_type === 'potential_client') {
    if (meeting.extern1 && meeting.extern1 !== '--' && meeting.extern1 !== '') {
      entries.push({ key: 'extern1', label: 'Guest 1', employeeId: meeting.extern1 });
    }
    if (meeting.extern2 && meeting.extern2 !== '--' && meeting.extern2 !== '') {
      entries.push({ key: 'extern2', label: 'Guest 2', employeeId: meeting.extern2 });
    }
  }

  return entries;
}

const CalendarPage: React.FC = () => {
  const debugCalendarRenderStart = performance.now();
  // #region agent log
  const debugCalendarSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugCalendarRenderStart);
    if (ms > 80 && debugCalendarSlowLogs.current < 12) {
      debugCalendarSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H7',location:'CalendarPage.tsx:render',message:'calendar render slow',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  // Persist meetings state so they're preserved when navigating back
  const [meetings, setMeetings] = usePersistedState<any[]>('calendar-meetings', [], {
    storage: 'sessionStorage',
  });
  const [filteredMeetings, setFilteredMeetings] = useState<any[]>([]);
  const [staff, setStaff] = useState<string[]>([]);

  // Persist date filters so they're preserved when navigating back
  const [fromDate, setFromDate] = usePersistedState('calendar-fromDate', new Date().toISOString().split('T')[0], {
    storage: 'sessionStorage',
  });
  const [toDate, setToDate] = usePersistedState('calendar-toDate', new Date().toISOString().split('T')[0], {
    storage: 'sessionStorage',
  });
  const [appliedFromDate, setAppliedFromDate] = usePersistedState('calendar-appliedFromDate', new Date().toISOString().split('T')[0], {
    storage: 'sessionStorage',
  });
  const [appliedToDate, setAppliedToDate] = usePersistedState('calendar-appliedToDate', new Date().toISOString().split('T')[0], {
    storage: 'sessionStorage',
  });
  const [datesManuallySet, setDatesManuallySet] = usePersistedState('calendar-datesManuallySet', false, {
    storage: 'sessionStorage',
  });
  const [meetingsRefreshTrigger, setMeetingsRefreshTrigger] = useState(0);
  // #region agent log
  useEffect(() => {
    fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H7',location:'CalendarPage.tsx:mount',message:'calendar mounted',data:{msSinceNav:Math.round(performance.now()),restoredMeetings:meetings.length},timestamp:Date.now()})}).catch(()=>{});
  }, []);
  // #endregion
  const [employeesCategoriesRefreshToken, setEmployeesCategoriesRefreshToken] = useState(0);
  const [selectedStaff, setSelectedStaff] = useState('');
  const [staffSearchTerm, setStaffSearchTerm] = useState('');
  const [calendarLeadFilterQuery, setCalendarLeadFilterQuery] = useState('');
  const [calendarGlobalSearchMeetings, setCalendarGlobalSearchMeetings] = useState<any[] | null>(null);
  const [calendarGlobalSearchLoading, setCalendarGlobalSearchLoading] = useState(false);
  const calendarGlobalSearchSeqRef = useRef(0);
  const [showStaffDropdown, setShowStaffDropdown] = useState(false);
  const [totalAmount, setTotalAmount] = useState(0);
  // Persisted meetings are available synchronously on Back navigation, so render
  // them immediately instead of flashing "Loading meetings".
  const [isLoading, setIsLoading] = useState(() => meetings.length === 0);
  const [isBackgroundLoading, setIsBackgroundLoading] = useState(false);
  const [isLegacyLoading, setIsLegacyLoading] = useState(false);
  const [expandedMeetingId, setExpandedMeetingId] = useState<number | null>(null);
  const [expandedMeetingBoxIds, setExpandedMeetingBoxIds] = useState<Set<string | number>>(() => new Set());
  const [expandedMeetingData, setExpandedMeetingData] = useState<{
    [meetingId: number]: {
      loading: boolean;
      expert_notes?: any;
      handler_notes?: any;
      facts?: string;
    }
  }>({});
  const [isDocumentModalOpen, setIsDocumentModalOpen] = useState(false);
  const [selectedMeeting, setSelectedMeeting] = useState<any>(null);
  const [isStaffMeetingDocumentModalOpen, setIsStaffMeetingDocumentModalOpen] = useState(false);
  const [staffMeetingDocsContext, setStaffMeetingDocsContext] = useState<StaffMeetingDocumentsContext | null>(null);
  const [leadsWithPastStages, setLeadsWithPastStages] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const navType = useNavigationType();

  // Row selection and action menu state
  const [selectedRowId, setSelectedRowId] = useState<string | number | null>(null);
  const [showActionMenu, setShowActionMenu] = useState(false);
  const [selectedLeadForActions, setSelectedLeadForActions] = useState<any>(null);
  const [leadActionPanel, setLeadActionPanel] = useState<Awaited<
    ReturnType<typeof fetchLeadActionPanelData>
  > | null>(null);
  const [leadActionPanelLoading, setLeadActionPanelLoading] = useState(false);

  // WhatsApp functionality
  const [isWhatsAppOpen, setIsWhatsAppOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'cards'>('list');

  // Bulk meeting reminders: a checkbox per lead row, then one send for all of them
  const [reminderSelectionMode, setReminderSelectionMode] = useState(false);
  const [selectedReminderRowIds, setSelectedReminderRowIds] = useState<Set<string>>(new Set());
  const [showBulkRemindersDrawer, setShowBulkRemindersDrawer] = useState(false);
  const [selectedClientForWhatsApp, setSelectedClientForWhatsApp] = useState<{
    id: string;
    name: string;
    lead_number: string;
    phone?: string;
    mobile?: string;
    lead_type?: string;
  } | null>(null);
  const { instance, accounts } = useMsal();
  const { user: authUser, userFullName: authUserFullName, sessionRefreshNonce } = useAuthContext();
  const realtimeRefreshTimerRef = useRef<number | null>(null);
  // Backed by a module-level Map keyed by range, so the staleness check survives
  // unmount/remount (navigating away and back) and we don't re-fetch unnecessarily.
  const lastMeetingsFetchedAtMsRef = useRef<{
    get: (key: string) => number | null;
    set: (key: string, value: number) => void;
  }>({
    get: (key: string) => calendarLastMeetingsFetchedAtMsByRange.get(key) ?? null,
    set: (key: string, value: number) => {
      calendarLastMeetingsFetchedAtMsByRange.set(key, value);
    },
  });

  // Currency conversion rates (same as DepartmentList)
  const currencyRates = {
    'USD': 3.7,  // 1 USD = 3.7 NIS (approximate)
    'EUR': 4.0,  // 1 EUR = 4.0 NIS (approximate)
    'GBP': 4.7,  // 1 GBP = 4.7 NIS (approximate)
    'NIS': 1,    // 1 NIS = 1 NIS
    '₪': 1,      // 1 ₪ = 1 NIS
    'ILS': 1     // 1 ILS = 1 NIS
  };

  // Helper function to convert any currency amount to NIS
  const convertToNIS = (amount: number, currency: string): number => {
    if (!amount || amount <= 0) return 0;

    const normalizedCurrency = currency?.toUpperCase().trim();
    const rate = currencyRates[normalizedCurrency as keyof typeof currencyRates] || 1;

    return amount * rate;
  };

  // Set default view mode based on screen size
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) {
        // Mobile: default to cards view
        setViewMode('cards');
      } else {
        // Desktop: default to list view
        setViewMode('list');
      }
    };

    // Set initial view mode
    handleResize();

    // Add event listener for window resize
    window.addEventListener('resize', handleResize);

    // Cleanup
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Keep this page automatically up-to-date when relevant DB tables change,
  // without doing a "full refresh" UX (no global loading/spinner resets).
  // We patch the in-memory state in place and only re-fetch small derived maps when needed.
  useEffect(() => {
    const debounce = (fn: () => void, ms: number) => {
      if (typeof window === 'undefined') return;
      if (realtimeRefreshTimerRef.current) window.clearTimeout(realtimeRefreshTimerRef.current);
      realtimeRefreshTimerRef.current = window.setTimeout(fn, ms);
    };

    const patchMeeting = (next: any) => {
      if (!next || next.id == null) return;
      const calType = String(next.calendar_type || '').trim();
      const needsParticipantEnrich =
        (calType === 'staff' || calType === 'recruitment') &&
        Number.isFinite(Number(next.id));

      setMeetings(prev => {
        const idx = prev.findIndex((m: any) => m?.id === next.id);
        if (idx === -1) {
          return [next, ...prev];
        }
        const existing = prev[idx];
        const merged = { ...existing, ...next };
        const mergedType = String(merged.calendar_type || existing.calendar_type || '').trim();
        // Realtime payloads are raw DB rows: meeting_manager is often '' for staff/
        // recruitment while the UI stores participant names there. Don't wipe them.
        if (mergedType === 'staff' || mergedType === 'recruitment') {
          const incomingManager = String(next.meeting_manager || '').trim();
          const existingManager = String(existing.meeting_manager || '').trim();
          if (!incomingManager && existingManager) {
            merged.meeting_manager = existing.meeting_manager;
          }
          if (
            (!Array.isArray(next.attendees) || next.attendees.length === 0) &&
            Array.isArray(existing.attendees) &&
            existing.attendees.length > 0
          ) {
            merged.attendees = existing.attendees;
          }
          if (existing.recruitment_user_name && !merged.recruitment_user_name) {
            merged.recruitment_user_name = existing.recruitment_user_name;
          }
          if (
            mergedType === 'recruitment' &&
            existing.lead &&
            (!merged.lead || merged.lead === next.lead)
          ) {
            merged.lead = existing.lead;
          }
        }
        const out = prev.slice();
        out[idx] = merged;
        return out;
      });

      if (needsParticipantEnrich) {
        const mid = Number(next.id);
        void fetchParticipantNamesByMeetingIds([mid])
          .then((namesById) => {
            const names = namesById[mid] || [];
            if (!names.length) return;
            const display = formatMeetingAttendeesDisplay(names);
            setMeetings((prev) =>
              prev.map((m: any) =>
                m?.id === next.id
                  ? { ...m, attendees: names, meeting_manager: display }
                  : m,
              ),
            );
          })
          .catch(() => {
            /* non-fatal */
          });
      }
    };

    const removeMeeting = (id: any) => {
      if (id == null) return;
      setMeetings(prev => prev.filter((m: any) => m?.id !== id));
    };

    const patchLeadIntoMeetings = (leadId: any, leadType: 'new' | 'legacy', patch: any) => {
      if (leadId == null || !patch) return;
      const patchRows = (rows: any[]) =>
        rows.map((m: any) => {
          const lead = m?.lead;
          if (!lead) return m;
          if (leadType === 'new') {
            if (lead.lead_type !== 'new') return m;
            if (lead.id?.toString?.() !== leadId?.toString?.()) return m;
            return { ...m, lead: { ...lead, ...patch } };
          }
          // legacy
          if (lead.lead_type !== 'legacy') return m;
          const normalizedMeetingLeadId = String(lead.id || '');
          const normalizedPayloadId = String(leadId || '');
          if (normalizedMeetingLeadId.replace(/^legacy_/, '') !== normalizedPayloadId.replace(/^legacy_/, '')) return m;
          return { ...m, lead: { ...lead, ...patch } };
        });

      setMeetings(prev => patchRows(prev));

      // Keep every date-range cache synchronized while Calendar is mounted.
      // Otherwise navigating away and back can restore pre-update role data.
      calendarMeetingsByRangeCache.forEach((cached, key) => {
        calendarMeetingsByRangeCache.set(key, {
          ...cached,
          meetings: patchRows(cached.meetings),
        });
      });
    };

    // Lightweight in-place refresh of the past-stages set so we never need to
    // re-fetch all meetings just because a single lead's stage changed.
    const refreshPastStagesInPlace = async () => {
      try {
        const [legacyRes, newRes] = await Promise.all([
          supabase.from('leads_leadstage').select('lead_id').in('stage', [35, 40]).not('lead_id', 'is', null),
          supabase.from('leads_leadstage').select('newlead_id').in('stage', [35, 40]).not('newlead_id', 'is', null),
        ]);
        const leadIds = new Set<string>();
        (legacyRes.data || []).forEach((e: any) => { if (e.lead_id) leadIds.add(`legacy_${e.lead_id}`); });
        (newRes.data || []).forEach((e: any) => { if (e.newlead_id) leadIds.add(e.newlead_id); });
        setLeadsWithPastStages(leadIds);
      } catch {
        // Non-fatal: keep the previous set.
      }
    };

    const refreshRealtimeAuth = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          await supabase.realtime.setAuth(session.access_token);
        }
      } catch {
        /* non-fatal */
      }
    };

    void refreshRealtimeAuth();
    document.addEventListener('visibilitychange', refreshRealtimeAuth);

    const channel = supabase
      .channel('calendar-page:realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, (payload: any) => {
        // Patch meeting rows in place (no heavy re-fetch).
        const eventType = payload?.eventType;
        if (eventType === 'DELETE') {
          removeMeeting(payload?.old?.id);
          return;
        }
        if (payload?.new) patchMeeting(payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tenants_employee' }, () => {
        // Employee list/photos and availability can affect the UI.
        debounce(() => {
          setEmployeesCategoriesRefreshToken((t) => t + 1);
          void fetchEmployeeAvailability();
        }, 250);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, () => {
        // Calendar staff lists depend on users.is_active/is_staff; refresh cached employee list.
        debounce(() => { setEmployeesCategoriesRefreshToken((t) => t + 1); }, 400);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, (payload: any) => {
        // Patch lead fields into any meeting that currently has this lead loaded.
        if (payload?.new?.id != null) patchLeadIntoMeetings(payload.new.id, 'new', payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads_lead' }, (payload: any) => {
        if (payload?.new?.id != null) patchLeadIntoMeetings(payload.new.id, 'legacy', payload.new);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leads_leadstage' }, () => {
        // Past-stage badge logic depends on this table; refresh ONLY the small derived
        // set in place (no full meetings refetch). Debounced to coalesce bursts.
        debounce(() => { void refreshPastStagesInPlace(); }, 500);
      })
      // Metadata tables: only refresh the small cached lookups (employees+categories).
      // Do NOT trigger a full meetings refetch; existing rows already hold their joined
      // names, and stale lookups will pick up updates next time the user navigates here
      // with an expired cache.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'misc_category' }, () => debounce(() => { setEmployeesCategoriesRefreshToken((t) => t + 1); }, 1500))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'misc_maincategory' }, () => debounce(() => { setEmployeesCategoriesRefreshToken((t) => t + 1); }, 1500))
      // misc_language / misc_leadsource / accounting_currencies rarely change at runtime;
      // skipping their listeners avoids spurious full-table refreshes.
      .subscribe();

    return () => {
      document.removeEventListener('visibilitychange', refreshRealtimeAuth);
      if (realtimeRefreshTimerRef.current && typeof window !== 'undefined') {
        window.clearTimeout(realtimeRefreshTimerRef.current);
      }
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setStaffSearchTerm(selectedStaff);
  }, [selectedStaff]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const inMain = staffDropdownRef.current?.contains(target);
      const inModal = staffDropdownModalRef.current?.contains(target);
      if (showStaffDropdown && !inMain && !inModal) {
        setShowStaffDropdown(false);
      }
    };

    if (showStaffDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showStaffDropdown]);

  // Email functionality
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [selectedClientForEmail, setSelectedClientForEmail] = useState<{
    id: string;
    name: string;
    lead_number: string;
    email?: string;
    lead_type?: string;
    topic?: string;
    user_internal_id?: string | number | null;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const quillRef = useRef<ReactQuill>(null);
  const staffDropdownRef = useRef<HTMLDivElement | null>(null);
  const staffDropdownModalRef = useRef<HTMLDivElement | null>(null);
  const actionMenuDropdownRef = useRef<HTMLDivElement | null>(null);
  const meetingsScrollRef = useRef<HTMLDivElement | null>(null);

  const scrollToCurrentTimeLine = () => {
    if (viewMode !== 'list') {
      toast.error('Switch to list view to jump to the current time.');
      return;
    }
    const todayStr = new Date().toISOString().split('T')[0];
    const showNowLine =
      appliedFromDate &&
      appliedToDate &&
      appliedFromDate <= todayStr &&
      todayStr <= appliedToDate;
    if (!showNowLine) {
      toast.error("Current time line is only shown when today's date is in the selected range.");
      return;
    }
    const line = document.getElementById('calendar-current-time-line');
    const container = meetingsScrollRef.current;
    if (!line) {
      toast.error('Current time line not found. Try again after meetings load.');
      return;
    }
    const overflowY = container ? getComputedStyle(container).overflowY : 'visible';
    const scrollsInContainer =
      container &&
      container.scrollHeight > container.clientHeight &&
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay');
    if (scrollsInContainer) {
      const lineRect = line.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const scrollTop =
        container.scrollTop +
        (lineRect.top - containerRect.top) -
        container.clientHeight / 2 +
        lineRect.height / 2;
      container.scrollTo({ top: Math.max(0, scrollTop), behavior: 'smooth' });
    } else {
      line.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const scrollToMeetingRow = (meetingId: string | number) => {
    const el = document.getElementById(`calendar-meeting-${meetingId}`);
    if (!el) return;

    const container = meetingsScrollRef.current;
    const overflowY = container ? getComputedStyle(container).overflowY : 'visible';
    const scrollsInContainer =
      container &&
      container.scrollHeight > container.clientHeight &&
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay');

    if (scrollsInContainer) {
      const elRect = el.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const scrollTop =
        container.scrollTop +
        (elRect.top - containerRect.top) -
        container.clientHeight / 2 +
        elRect.height / 2;
      container.scrollTo({ top: Math.max(0, scrollTop), behavior: 'smooth' });
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const isMeetingBoxExpanded = (meetingId: string | number) => expandedMeetingBoxIds.has(meetingId);

  const toggleMeetingBoxExpanded = (meetingId: string | number, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedMeetingBoxIds((prev) => {
      const next = new Set(prev);
      if (next.has(meetingId)) {
        next.delete(meetingId);
        if (expandedMeetingId != null && String(expandedMeetingId) === String(meetingId)) {
          setExpandedMeetingId(null);
        }
      } else {
        next.add(meetingId);
        if (typeof meetingId === 'number') {
          setExpandedMeetingId(meetingId);
        }
      }
      return next;
    });
  };

  // Assign Staff Modal State
  const [isAssignStaffModalOpen, setIsAssignStaffModalOpen] = useState(false);
  const [assignStaffMeetings, setAssignStaffMeetings] = useState<any[]>([]);
  const [assignStaffLoading, setAssignStaffLoading] = useState(false);
  const [availableStaff, setAvailableStaff] = useState<string[]>([]);
  const [modalSelectedDate, setModalSelectedDate] = useState<string>('');
  const [selectedStaffFilters, setSelectedStaffFilters] = useState<string[]>([]);
  const [staffFilterSearch, setStaffFilterSearch] = useState('');
  const [staffFilterDropdownOpen, setStaffFilterDropdownOpen] = useState(false);
  const staffFilterRef = useRef<HTMLDivElement>(null);
  const [allLanguages, setAllLanguages] = useState<Array<{ id: number; name: string }>>([]);

  // Guest Selection Modal State
  const [isGuestSelectionModalOpen, setIsGuestSelectionModalOpen] = useState(false);
  const [selectedMeetingForGuest, setSelectedMeetingForGuest] = useState<any>(null);
  const [guestSelectionType, setGuestSelectionType] = useState<'extern1' | 'extern2' | null>(null);
  const [guestSearchTerm, setGuestSearchTerm] = useState('');

  // Notes Modal State
  const [isNotesModalOpen, setIsNotesModalOpen] = useState(false);
  const [selectedMeetingForNotes, setSelectedMeetingForNotes] = useState<any>(null);

  // Employee Availability State
  const [employeeAvailability, setEmployeeAvailability] = useState<{ [key: string]: any[] }>({});
  const [unavailableEmployees, setUnavailableEmployees] = useState<{ [key: string]: any[] }>({});
  const [showMoreUnavailableDropdown, setShowMoreUnavailableDropdown] = useState(false);
  const [meetingCounts, setMeetingCounts] = useState<{ [clientId: string]: number }>({});
  const [previousManagers, setPreviousManagers] = useState<{ [meetingId: number]: string }>({});
  const [meetingLocations, setMeetingLocations] = useState<{ [locationId: number]: string }>(
    () => calendarMeetingLocationCache?.locations || {},
  );
  const [meetingLocationIsPhysical, setMeetingLocationIsPhysical] = useState<{ [locationId: number]: boolean }>(
    () => calendarMeetingLocationCache?.physical || {},
  );
  // Map of meeting location name -> default_link (from tenants_meetinglocation)
  const [meetingLocationLinks, setMeetingLocationLinks] = useState<{ [locationName: string]: string }>(
    () => calendarMeetingLocationCache?.links || {},
  );
  // Map of meeting location name -> location ID (for reverse lookup)
  const [meetingLocationNameToId, setMeetingLocationNameToId] = useState<{ [locationName: string]: number }>(
    () => calendarMeetingLocationCache?.nameToId || {},
  );
  // Set of location IDs that should show a meeting link button (from tenants_meetinglocation with default_link)
  const meetingLocationIdsWithLink = new Set([3, 4, 15, 16, 17, 19, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
  const [dropdownPosition, setDropdownPosition] = useState<{ x: number; y: number; width: number; openUpward?: boolean } | null>(null);
  const [activeDropdown, setActiveDropdown] = useState<{ meetingId: string | number; type: 'manager' | 'helper' } | null>(null);
  const [dropdownStates, setDropdownStates] = useState<{
    [meetingId: string | number]: {
      managerSearch: string;
      helperSearch: string;
      showManagerDropdown: boolean;
      showHelperDropdown: boolean;
    };
  }>({});


  // State to store all employees and categories for name lookup
  const [allEmployees, setAllEmployees] = useState<any[]>([]);
  const [allCategories, setAllCategories] = useState<any[]>([]);
  const [currentEmployeeId, setCurrentEmployeeId] = useState<number | null>(null);
  // On-demand display name cache when allEmployees not yet loaded (avoids console spam and shows names after fetch)
  const [employeeNameCache, setEmployeeNameCache] = useState<Record<string, string>>({});
  const emptyEmployeesLoggedRef = useRef(false);
  const pendingNameFetchesRef = useRef<Set<string>>(new Set());
  const [currentEmployeeName, setCurrentEmployeeName] = useState<string>('');
  const [meetingConfirmationLoadingId, setMeetingConfirmationLoadingId] = useState<string | number | null>(null);

  useEffect(() => {
    if (!authUser?.id) {
      setCurrentEmployeeId(null);
      setCurrentEmployeeName('');
      return;
    }

    let cancelled = false;
    const loadEmployeeMetadata = async () => {
      try {
        const data = await fetchCrmUserByAuthUser(
          authUser,
          'employee_id, full_name, email',
        ) as { employee_id: number | null; full_name: string; email?: string } | null;
        if (cancelled || !data) return;
        if (data.employee_id != null && !Number.isNaN(Number(data.employee_id))) {
          setCurrentEmployeeId(Number(data.employee_id));
        }
        setCurrentEmployeeName(data.full_name || authUserFullName || authUser.email || '');
      } catch (error) {
        console.warn('CalendarPage: failed to load current employee metadata', error);
      }
    };

    void loadEmployeeMetadata();
    return () => {
      cancelled = true;
    };
  }, [authUser?.id, authUser?.email, authUserFullName, sessionRefreshNonce]);

  // State to track legacy loading failures
  const [legacyLoadingDisabled, setLegacyLoadingDisabled] = useState(false);

  // Meeting type filter state
  type CalendarMeetingTypeFilter =
    | 'all'
    | 'potential'
    | 'active'
    | 'staff'
    | 'paid'
    | 'physical'
    | 'online';
  const [selectedMeetingType, setSelectedMeetingType] = useState<CalendarMeetingTypeFilter>('all');

  // Staff meetings state
  const [staffMeetings, setStaffMeetings] = useState<any[]>([]);
  const [isStaffMeetingsLoading, setIsStaffMeetingsLoading] = useState(false);

  // Teams meeting modal state
  const [isTeamsMeetingModalOpen, setIsTeamsMeetingModalOpen] = useState(false);
  const [selectedDateForMeeting, setSelectedDateForMeeting] = useState<Date | null>(null);
  const [selectedTimeForMeeting, setSelectedTimeForMeeting] = useState<string>('');

  // Staff meeting edit modal state
  const [isStaffMeetingEditModalOpen, setIsStaffMeetingEditModalOpen] = useState(false);
  const [selectedStaffMeeting, setSelectedStaffMeeting] = useState<any>(null);
  const [isStaffParticipantsModalOpen, setIsStaffParticipantsModalOpen] = useState(false);
  const [selectedStaffMeetingForParticipants, setSelectedStaffMeetingForParticipants] = useState<any>(null);
  const [staffParticipantsLoading, setStaffParticipantsLoading] = useState(false);
  const [staffParticipants, setStaffParticipants] = useState<any[]>([]);
  const [staffMeetingDbId, setStaffMeetingDbId] = useState<number | null>(null);
  const [staffParticipantSegment, setStaffParticipantSegment] = useState<'all' | 'staff' | 'firm' | 'extern'>('all');
  const [staffParticipantSearch, setStaffParticipantSearch] = useState('');
  const [participantRowActionMenuId, setParticipantRowActionMenuId] = useState<string | null>(null);
  const [removingParticipantId, setRemovingParticipantId] = useState<string | null>(null);

  const openStaffParticipantsModal = async (m: any) => {
    try {
      setSelectedStaffMeetingForParticipants(m);
      setIsStaffParticipantsModalOpen(true);
      setStaffParticipantSegment('all');
      setStaffParticipantSearch('');
      setParticipantRowActionMenuId(null);
      setRemovingParticipantId(null);
      setStaffParticipants([]);
      setStaffMeetingDbId(null);
      setStaffParticipantsLoading(true);

      // Resolve DB meeting id: prefer numeric meetings.id (recruitment / already-hydrated rows), then teams_id
      let dbMeetingId: number | null = null;
      if (typeof m?.id === 'number' && Number.isFinite(m.id)) {
        dbMeetingId = m.id;
      } else if (typeof m?.id === 'string' && /^\d+$/.test(m.id)) {
        dbMeetingId = Number(m.id);
      }

      const outlookEventId = m?.teams_meeting_id || m?.teams_id || (typeof m?.id === 'string' && m.id.startsWith('staff-') ? m.id.replace('staff-', '') : null);

      if (outlookEventId) {
        const { data: otRow } = await supabase
          .from('outlook_teams_meetings')
          .select('start_date_time,end_date_time')
          .eq('teams_meeting_id', String(outlookEventId))
          .maybeSingle();
        if (otRow?.start_date_time && otRow?.end_date_time) {
          setSelectedStaffMeetingForParticipants((prev: any) =>
            prev
              ? {
                  ...prev,
                  staff_event_start_iso: otRow.start_date_time,
                  staff_event_end_iso: otRow.end_date_time,
                }
              : prev
          );
        }
      }

      if (!dbMeetingId && outlookEventId) {
        const byTeams = await supabase
          .from('meetings')
          .select('id')
          .eq('teams_id', String(outlookEventId))
          .order('id', { ascending: false })
          .limit(1);
        const id = byTeams.data?.[0]?.id;
        if (typeof id === 'number') dbMeetingId = id;
      }

      if (!dbMeetingId) {
        // Fallback: match by date/time/subject/location
        const subject = String(m?.meeting_subject || m?.lead?.name || m?.subject || '').trim();
        const date = String(m?.meeting_date || '').trim();
        const time = String(m?.meeting_time || '').trim();
        const location = String(m?.meeting_location || m?.location || '').trim();
        if (subject && date && time) {
          const base = supabase
            .from('meetings')
            .select('id')
            .in('calendar_type', ['staff', 'recruitment'])
            .eq('meeting_date', date)
            .eq('meeting_time', time)
            .eq('meeting_subject', subject)
            .order('id', { ascending: false })
            .limit(1);
          const res = location ? await base.eq('meeting_location', location) : await base;
          const id = res.data?.[0]?.id;
          if (typeof id === 'number') dbMeetingId = id;
        }
      }

      if (typeof dbMeetingId === 'number') {
        const { data: mtMeta } = await supabase
          .from('meetings')
          .select(
            'internal_meeting_type_id, meeting_location, manual_address, custom_address, custom_link, meeting_brief, calendar_type, user_id, client_id, legacy_lead_id, meeting_subject, internal_meeting_types ( id, code, label ), leads!meetings_client_id_fkey ( id, name, lead_number, email ), leads_lead!meetings_legacy_lead_id_fkey ( id, name, lead_number, email )',
          )
          .eq('id', dbMeetingId)
          .maybeSingle();
        if (mtMeta) {
          const joinedLead = Array.isArray((mtMeta as any).leads) ? (mtMeta as any).leads[0] : (mtMeta as any).leads;
          const joinedLegacy = Array.isArray((mtMeta as any).leads_lead)
            ? (mtMeta as any).leads_lead[0]
            : (mtMeta as any).leads_lead;
          setSelectedStaffMeetingForParticipants((prev: any) =>
            prev
              ? {
                  ...prev,
                  calendar_type: mtMeta.calendar_type ?? prev.calendar_type ?? 'staff',
                  user_id: (mtMeta as any).user_id ?? prev.user_id,
                  meeting_location: mtMeta.meeting_location ?? prev.meeting_location,
                  manual_address: mtMeta.manual_address ?? prev.manual_address,
                  custom_address: mtMeta.custom_address ?? prev.custom_address,
                  custom_link: mtMeta.custom_link ?? prev.custom_link,
                  meeting_brief: mtMeta.meeting_brief ?? prev.meeting_brief,
                  meeting_subject: mtMeta.meeting_subject ?? prev.meeting_subject,
                  client_id: mtMeta.client_id ?? prev.client_id,
                  legacy_lead_id: mtMeta.legacy_lead_id ?? prev.legacy_lead_id,
                  internal_meeting_type_id: mtMeta.internal_meeting_type_id ?? prev.internal_meeting_type_id,
                  internal_meeting_types: mtMeta.internal_meeting_types ?? prev.internal_meeting_types,
                  lead: joinedLead ?? prev.lead,
                  legacy_lead: joinedLegacy ?? prev.legacy_lead,
                }
              : prev
          );

          const recruitmentUserId =
            (mtMeta.calendar_type === 'recruitment' || m?.calendar_type === 'recruitment') &&
            ((mtMeta as any).user_id || m?.user_id)
              ? String((mtMeta as any).user_id || m.user_id)
              : null;
          if (recruitmentUserId) {
            await ensureRecruitmentCandidateParticipant(
              dbMeetingId,
              recruitmentUserId,
              getRecruitmentMeetingCandidateName(m),
            ).catch(() => false);
          }
        } else if (m?.calendar_type === 'recruitment' && m?.user_id) {
          await ensureRecruitmentCandidateParticipant(
            dbMeetingId,
            String(m.user_id),
            getRecruitmentMeetingCandidateName(m),
          ).catch(() => false);
        }
      }

      setStaffMeetingDbId(dbMeetingId);

      if (!dbMeetingId) {
        // Best-effort: just show the already-rendered attendee names
        const fallbackNames = Array.isArray(m?.attendees) ? m.attendees : [];
        setStaffParticipants(
          fallbackNames.map((name: string) => ({ type: 'extern', name: String(name), badge: 'Extern', imageUrl: null, participantRowId: null }))
        );
        return;
      }

      const { data: partData, error: partErr } = await supabase
        .from('meeting_participants')
        .select('id, employee_id, firm_contact_id, free_name, free_email, free_phone, notes')
        .eq('meeting_id', dbMeetingId);
      if (partErr) throw partErr;

      const employeeIds = Array.from(
        new Set((partData || []).map((r: any) => (r.employee_id != null ? Number(r.employee_id) : null)).filter((n: any) => Number.isFinite(n) && n > 0))
      ) as number[];
      const firmIds = Array.from(new Set((partData || []).map((r: any) => (r.firm_contact_id ? String(r.firm_contact_id) : null)).filter(Boolean))) as string[];

      const fetchEmployeesWithPhones = async () => {
        if (!employeeIds.length) return { data: [] as any[], error: null as any };
        const res = await supabase
          .from('tenants_employee')
          .select('id, display_name, photo_url, photo, phone, mobile, phone_ext')
          .in('id', employeeIds);
        if (!res.error) return res;
        const err: any = res.error;
        // Fallback for environments missing phone columns
        if (err?.code === '42703') {
          return await supabase.from('tenants_employee').select('id, display_name, photo_url, photo').in('id', employeeIds);
        }
        return res;
      };

      const [empsRes, usersRes, firmsRes] = await Promise.all([
        fetchEmployeesWithPhones(),
        employeeIds.length
          ? supabase.from('users').select('employee_id, email').in('employee_id', employeeIds).not('email', 'is', null)
          : Promise.resolve({ data: [] as any[] }),
        firmIds.length
          ? supabase
              .from('firm_contacts')
              .select('id, name, profile_image_url, email, second_email, phone, notes, firm_id, firms!firm_contacts_firm_id_fkey(id, name)')
              .in('id', firmIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const empById = new Map<number, any>();
      (empsRes as any).data?.forEach((e: any) => empById.set(Number(e.id), e));
      const emailByEmployeeId = new Map<number, string>();
      (usersRes as any).data?.forEach((u: any) => {
        const eid = Number(u.employee_id);
        if (Number.isFinite(eid) && eid > 0 && u.email) emailByEmployeeId.set(eid, String(u.email));
      });
      const firmById = new Map<string, any>();
      (firmsRes as any).data?.forEach((f: any) => firmById.set(String(f.id), f));

      const rows: any[] = (partData || []).map((r: any) => {
        if (r.employee_id != null) {
          const e = empById.get(Number(r.employee_id));
          const phoneCandidate = e?.mobile || e?.phone || null;
          const phoneExt = e?.phone_ext ? String(e.phone_ext) : '';
          const phone = phoneCandidate ? `${String(phoneCandidate)}${phoneExt ? ` ext ${phoneExt}` : ''}` : null;
          return {
            participantRowId: r.id != null ? String(r.id) : null,
            type: 'staff',
            badge: 'Staff',
            name: e?.display_name || `#${r.employee_id}`,
            imageUrl: e?.photo_url || null,
            details: {
              email: emailByEmployeeId.get(Number(r.employee_id)) || null,
              phone,
              notes: null
            }
          };
        }
        if (r.firm_contact_id) {
          const f = firmById.get(String(r.firm_contact_id));
          const firmObj = Array.isArray(f?.firms) ? f.firms[0] : f?.firms;
          const firmName = firmObj?.name ? String(firmObj.name) : null;
          return {
            participantRowId: r.id != null ? String(r.id) : null,
            type: 'firm',
            badge: 'Firm',
            name: f?.name || 'Firm contact',
            subtitle: firmName,
            imageUrl: f?.profile_image_url || null,
            details: {
              email: f?.email || f?.second_email || null,
              phone: f?.phone || null,
              notes: null
            }
          };
        }
        return {
          participantRowId: r.id != null ? String(r.id) : null,
          type: 'extern',
          badge: String(r.notes || '').trim() === 'Candidate' ? 'Candidate' : 'Extern',
          name: String(r.free_name || '').trim() || 'Extern participant',
          imageUrl: null,
          details: {
            email: r.free_email || null,
            phone: r.free_phone || null,
            notes: r.notes || null,
          }
        };
      });

      setStaffParticipants(rows);
    } catch (e) {
      console.error('Failed to load internal meeting participants', e);
      toast.error('Failed to load participants');
    } finally {
      setStaffParticipantsLoading(false);
    }
  };

  const filteredStaffParticipants = useMemo(() => {
    const q = staffParticipantSearch.trim().toLowerCase();
    return (staffParticipants || []).filter((p: any) => {
      if (staffParticipantSegment !== 'all' && String(p?.type) !== staffParticipantSegment) return false;
      if (!q) return true;
      const hay = [
        p?.name,
        p?.subtitle,
        p?.details?.email,
        p?.details?.phone,
        p?.details?.notes,
        p?.badge,
      ]
        .filter(Boolean)
        .map((x: any) => String(x).toLowerCase())
        .join(' | ');
      return hay.includes(q);
    });
  }, [staffParticipants, staffParticipantSegment, staffParticipantSearch]);

  const { clientMeetingCount, staffMeetingCount } = useMemo(() => {
    let staff = 0;
    for (const m of filteredMeetings) {
      if (m.calendar_type === 'staff') staff += 1;
    }
    return {
      clientMeetingCount: filteredMeetings.length - staff,
      staffMeetingCount: staff,
    };
  }, [filteredMeetings]);

  /** Meetings already reminded, keyed by calendar row id — drives the hook on the row / card. */
  const [reminderMarks, setReminderMarks] = useState<Map<string, MeetingReminderMark>>(new Map());

  const reminderMarkRowKeys = useMemo(
    () => filteredMeetings.map((m) => String(m.id)).sort().join(','),
    [filteredMeetings],
  );

  const refreshReminderMarks = useCallback(async () => {
    const rowKeys = reminderMarkRowKeys ? reminderMarkRowKeys.split(',') : [];
    if (rowKeys.length === 0) {
      setReminderMarks(new Map());
      return;
    }
    setReminderMarks(await fetchMeetingReminderMarks(rowKeys));
  }, [reminderMarkRowKeys]);

  useEffect(() => {
    void refreshReminderMarks();
  }, [refreshReminderMarks]);

  /** Rows that can actually be reminded — internal meetings and rows without a lead are left out. */
  const remindableMeetings = useMemo(
    () => filteredMeetings.filter((m) => isBulkReminderEligibleMeeting(m)),
    [filteredMeetings],
  );

  const selectedReminderMeetings = useMemo(
    () => remindableMeetings.filter((m) => selectedReminderRowIds.has(String(m.id))),
    [remindableMeetings, selectedReminderRowIds],
  );

  const toggleReminderRow = (meetingId: string | number) => {
    const key = String(meetingId);
    setSelectedReminderRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const exitReminderSelectionMode = () => {
    setReminderSelectionMode(false);
    setSelectedReminderRowIds(new Set());
  };

  const staffParticipantAggregatedNotes = useMemo(() => {
    const lines: string[] = [];
    for (const p of staffParticipants || []) {
      if (String(p?.type) === 'firm') continue;
      const note = String(p?.details?.notes || '').trim();
      if (!note) continue;
      const who = String(p?.name || 'Participant').trim();
      lines.push(`${who}: ${note}`);
    }
    return lines;
  }, [staffParticipants]);

  useEffect(() => {
    if (!participantRowActionMenuId) return;
    const onDocMouseDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('[data-staff-participant-actions]')) return;
      setParticipantRowActionMenuId(null);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [participantRowActionMenuId]);

  const removeStaffMeetingParticipant = async (participantRowId: string) => {
    if (!participantRowId) return;
    setRemovingParticipantId(participantRowId);
    try {
      const { error } = await supabase.from('meeting_participants').delete().eq('id', participantRowId);
      if (error) throw error;
      setStaffParticipants((prev) => (prev || []).filter((p: any) => String(p?.participantRowId) !== participantRowId));
      setParticipantRowActionMenuId(null);
      toast.success('Participant removed');
    } catch (e: any) {
      console.error('Remove participant failed', e);
      toast.error(e?.message || 'Failed to remove participant');
    } finally {
      setRemovingParticipantId(null);
    }
  };

  // Action menu dropdown state
  const [showActionMenuDropdown, setShowActionMenuDropdown] = useState(false);
  const [showDepartmentFooter, setShowDepartmentFooter] = useState(false);
  const [actionDropdownPosition, setActionDropdownPosition] = useState<{ top: number; right: number } | null>(null);

  // Mobile filters modal (date, staff, meeting type)
  const [showMobileFiltersModal, setShowMobileFiltersModal] = useState(false);
  const [showDateRangePicker, setShowDateRangePicker] = useState(false);
  const dateRangePickerRef = useRef<HTMLDivElement>(null);
  const [showPortalMeetingRequestsModal, setShowPortalMeetingRequestsModal] = useState(false);
  const {
    requests: portalMeetingRequests,
    count: portalMeetingRequestCount,
    loading: portalMeetingRequestsLoading,
    refresh: refreshPortalMeetingRequests,
  } = usePortalMeetingRequests();

  useEffect(() => {
    if (showPortalMeetingRequestsModal) {
      void refreshPortalMeetingRequests();
    }
  }, [showPortalMeetingRequestsModal, refreshPortalMeetingRequests]);
  // Desktop filter row collapse state (defaults to closed; user can toggle open)
  const [showDesktopFilters, setShowDesktopFilters] = usePersistedState<boolean>(
    'calendar-showDesktopFilters',
    false,
    { storage: 'sessionStorage' }
  );
  const [isCustomAddressModalOpen, setIsCustomAddressModalOpen] = useState(false);
  const [selectedCustomAddress, setSelectedCustomAddress] = useState('');

  // Unavailable staff section collapse state
  const [isUnavailableStaffExpanded, setIsUnavailableStaffExpanded] = useState(false);

  useEffect(() => {
    if (!showDateRangePicker) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (dateRangePickerRef.current?.contains(event.target as Node)) return;
      setShowDateRangePicker(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showDateRangePicker]);

  // Handle clicking outside action menu dropdown (trigger or portaled menu)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (actionMenuDropdownRef.current?.contains(target)) return;
      if ((target as Element).closest?.('[data-action-dropdown]')) return;
      setShowActionMenuDropdown(false);
    };

    if (showActionMenuDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showActionMenuDropdown]);

  // Position the action dropdown when it opens (for portal) - useLayoutEffect so position is set before paint
  useLayoutEffect(() => {
    if (!showActionMenuDropdown || !actionMenuDropdownRef.current) {
      setActionDropdownPosition(null);
      return;
    }
    const rect = actionMenuDropdownRef.current.getBoundingClientRect();
    setActionDropdownPosition({
      top: rect.bottom + 8,
      right: window.innerWidth - rect.right,
    });
  }, [showActionMenuDropdown]);

  // Helper function to get employee display name from ID
  const getEmployeeDisplayName = (employeeId: string | number | null | undefined) => {
    if (!employeeId || employeeId === '---' || employeeId === '--') return '--';

    const idStr = String(employeeId).trim();
    if (!idStr || idStr === '') return '--';

    // When allEmployees not yet loaded: use cache or trigger on-demand fetch (avoids console spam)
    if (allEmployees.length === 0) {
      if (employeeNameCache[idStr]) return employeeNameCache[idStr];
      if (!emptyEmployeesLoggedRef.current) {
        emptyEmployeesLoggedRef.current = true;
        console.warn('⚠️ CalendarPage - getEmployeeDisplayName called while allEmployees is empty. Fetching names on demand.');
      }
      const numericId = Number(idStr);
      if (!pendingNameFetchesRef.current.has(idStr) && !isNaN(numericId) && numericId > 0) {
        pendingNameFetchesRef.current.add(idStr);
        void supabase
          .from('tenants_employee')
          .select('id, display_name')
          .eq('id', numericId)
          .maybeSingle()
          .then(
            ({ data }) => {
              pendingNameFetchesRef.current.delete(idStr);
              if (data?.display_name) {
                setEmployeeNameCache((prev) => ({ ...prev, [idStr]: data.display_name }));
              }
            },
            () => { pendingNameFetchesRef.current.delete(idStr); }
          );
      }
      return employeeNameCache[idStr] ?? idStr;
    }

    // Find employee in the loaded employees array
    const employee = allEmployees.find((emp: any) => {
      return emp.id.toString() === idStr ||
        emp.id === employeeId ||
        String(emp.id) === idStr ||
        Number(emp.id) === Number(employeeId);
    });

    return employee ? employee.display_name : (employeeNameCache[idStr] ?? idStr);
  };

  // Helper function to get employee object by ID or display name
  const getEmployeeById = (employeeIdOrName: string | number | null | undefined) => {
    if (!employeeIdOrName || employeeIdOrName === '---' || employeeIdOrName === '--') {
      return null;
    }

    // First, try to match by ID (for legacy leads and new leads with ID fields)
    const employeeById = allEmployees.find((emp: any) => {
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
      const searchId = typeof employeeIdOrName === 'string' ? parseInt(employeeIdOrName, 10) : employeeIdOrName;

      // Skip if searchId is NaN (not a valid number)
      if (isNaN(Number(searchId))) return false;

      // Try exact match
      if (empId.toString() === searchId.toString()) return true;
      if (Number(empId) === Number(searchId)) return true;

      return false;
    });

    if (employeeById) {
      return employeeById;
    }

    // If not found by ID, try to match by display name (for new leads where display_name is saved)
    if (typeof employeeIdOrName === 'string') {
      const employeeByName = allEmployees.find((emp: any) => {
        if (!emp.display_name) return false;
        // Case-insensitive match, trim whitespace
        return emp.display_name.trim().toLowerCase() === employeeIdOrName.trim().toLowerCase();
      });

      if (employeeByName) {
        return employeeByName;
      }
    }

    return null;
  };

  /** New leads: primary role column (manager/helper) wins over mirrored *_id column — matches RolesTab. */
  const resolveNewLeadRoleDisplay = (
    primary: string | number | null | undefined,
    idFallback: string | number | null | undefined
  ): string => {
    const raw =
      primary != null && primary !== '' && primary !== '--' && primary !== '---'
        ? primary
        : idFallback;
    if (raw == null || raw === '' || raw === '--' || raw === '---') return '--';
    if (typeof raw === 'number' || (typeof raw === 'string' && !isNaN(Number(raw)) && String(raw).trim() !== '')) {
      return getEmployeeDisplayName(raw) || '--';
    }
    return String(raw);
  };

  const resolveEmployeeIdFromDisplayName = async (displayName: string): Promise<number | null> => {
    if (!displayName || displayName.trim() === '') return null;
    const employee = getEmployeeById(displayName.trim());
    if (employee) return employee.id;
    const { data: employeeData, error: empError } = await supabase
      .from('tenants_employee')
      .select('id')
      .ilike('display_name', displayName.trim())
      .maybeSingle();
    if (!empError && employeeData) return employeeData.id;
    throw new Error(`Employee not found for display name: ${displayName}`);
  };

  const resolveCanonicalEmployeeDisplayName = (input: string): string => {
    if (!input || !input.trim()) return '';
    const employee = getEmployeeById(input.trim());
    return employee?.display_name?.trim() || input.trim();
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

  // Track image errors per employee to prevent flickering (persists across re-renders)
  const imageErrorCache = useRef<Map<string | number, boolean>>(new Map());

  // Track previous fetch deps so we don't refetch when navigating back with cached meetings
  const prevFetchDepsRef = useRef({
    pathname: location.pathname,
    appliedFromDate,
    appliedToDate,
    datesManuallySet,
    meetingsRefreshTrigger,
  });

  /** When fetch was skipped because the tab was hidden, refetch once the user returns. */
  const skippedCalendarFetchWhileHiddenRef = useRef(false);

  /** Ignore stale responses when date range changes quickly (staff meetings are a separate query). */
  const staffMeetingsFetchSeqRef = useRef(0);
  const meetingsFetchSeqRef = useRef(0);
  // Realtime events are missed while this route is unmounted. Show cached rows
  // immediately, but validate them once in the background on every page visit.
  const needsMountMeetingsRevalidationRef = useRef(true);
  // Reference the module-level cache map so cached meetings survive unmount/remount.
  const meetingsByDateRangeRef = useRef(calendarMeetingsByRangeCache);
  const legacyFetchRangeKeyRef = useRef<string | null>(null);

  const saveMeetingsRangeCache = (
    from: string,
    to: string,
    nextMeetings: any[],
    nextStaffMeetings: any[]
  ) => {
    meetingsByDateRangeRef.current.set(getCalendarRangeKey(from, to), {
      meetings: nextMeetings,
      staffMeetings: nextStaffMeetings,
      fetchedAt: Date.now(),
    });
  };

  const applyCalendarDateRange = (newFrom: string, newTo: string) => {
    setFromDate(newFrom);
    setToDate(newTo);
    setAppliedFromDate(newFrom);
    setAppliedToDate(newTo);
    setDatesManuallySet(true);
    const cached = meetingsByDateRangeRef.current.get(getCalendarRangeKey(newFrom, newTo));
    if (cached) {
      setMeetings(cached.meetings);
      setStaffMeetings(cached.staffMeetings);
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }
  };

  // Helper component for employee avatar with image error fallback (like CallsLedgerPage)
  const EmployeeAvatar: React.FC<{
    employeeId: string | number | null | undefined;
    size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
    showPlaceholder?: boolean; // If false, return null when no employee (for unassigned roles)
  }> = ({ employeeId, size = 'md', showPlaceholder = false }) => {
    const [imageError, setImageError] = useState(false);
    const employee = getEmployeeById(employeeId);

    // Check cache first to prevent flickering
    const cacheKey = employeeId?.toString() || '';
    const cachedError = imageErrorCache.current.get(cacheKey) || false;

    if (!employee) {
      // Return null if no placeholder should be shown (for unassigned roles)
      if (!showPlaceholder) {
        return null;
      }
      // Return placeholder only if showPlaceholder is true
      const sizeMap = {
        'sm': 'w-8 h-8 text-xs',
        'md': 'w-10 h-10 text-sm',
        'lg': 'w-14 h-14 text-base',
        'xl': 'w-20 h-20 text-lg',
        '2xl': 'w-28 h-28 text-xl'
      };
      return (
        <div className={`${sizeMap[size]} rounded-full flex items-center justify-center bg-gray-200 text-gray-500 font-semibold flex-shrink-0`}>
          --
        </div>
      );
    }

    const photoUrl = employee.photo_url || employee.photo;
    const initials = getEmployeeInitials(employee.display_name);
    const sizeMap = {
      'sm': 'w-8 h-8 text-xs',
      'md': 'w-10 h-10 text-sm',
      'lg': 'w-14 h-14 text-base',
      'xl': 'w-20 h-20 text-lg',
      '2xl': 'w-28 h-28 text-xl'
    };
    const sizeClasses = sizeMap[size];

    // Use cached error if available, otherwise use state
    const hasError = cachedError || imageError;

    // If we know there's no photo URL or we have a cached error, show initials immediately
    if (hasError || !photoUrl) {
      return (
        <div className={`${sizeClasses} rounded-full flex items-center justify-center bg-green-100 text-green-700 font-semibold flex-shrink-0`}>
          {initials}
        </div>
      );
    }

    // Try to render image
    return (
      <img
        src={photoUrl}
        alt={employee.display_name}
        className={`${sizeClasses} rounded-full object-cover flex-shrink-0`}
        onError={(e) => {
          // Cache the error to prevent flickering on re-renders
          if (cacheKey) {
            imageErrorCache.current.set(cacheKey, true);
          }
          setImageError(true);
        }}
      />
    );
  };

  // Helper function to render employee avatar (wrapper for backward compatibility)
  const renderEmployeeAvatar = (employeeId: string | number | null | undefined, size: 'sm' | 'md' | 'lg' | 'xl' | '2xl' = 'md', showPlaceholder: boolean = false) => {
    return <EmployeeAvatar employeeId={employeeId} size={size} showPlaceholder={showPlaceholder} />;
  };

  // Helper function to get role display name
  

  const handleStaffSelect = (name: string) => {
    setSelectedStaff(name);
    setStaffSearchTerm(name);
    setShowStaffDropdown(false);
  };

  const filteredStaffOptions = staff.filter(option =>
    option.toLowerCase().includes((staffSearchTerm || '').toLowerCase())
  );

  const parseMeetingConfirmationValue = (value: any): boolean | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const trimmed = value.toLowerCase().trim();
      if (trimmed === 'true') return true;
      if (trimmed === 'false') return false;
      const parsedDate = Date.parse(value);
      if (!Number.isNaN(parsedDate)) return true;
    }
    if (typeof value === 'number') {
      return value !== 0;
    }
    return null;
  };

  const getMeetingConfirmationState = (meeting: any): boolean => {
    if (!meeting) return false;
    if (meeting.legacy_lead) {
      const legacyValue = parseMeetingConfirmationValue(meeting.legacy_lead.meeting_confirmation);
      if (legacyValue !== null) return legacyValue;
    }
    if (meeting.lead) {
      const leadValue = parseMeetingConfirmationValue(meeting.lead.meeting_confirmation);
      if (leadValue !== null) return leadValue;
    }
    if (meeting.meeting_confirmation !== undefined) {
      const directValue = parseMeetingConfirmationValue(meeting.meeting_confirmation);
      if (directValue !== null) return directValue;
    }
    return false;
  };

  // Send notification message to employee when added as guest
  const sendGuestNotification = async (employeeId: string | number, meeting: any, guestType: 'extern1' | 'extern2') => {
    try {
      const user = authUser ?? (await resolveSessionUser(null, tryRefreshThenExpire));
      if (!user?.id) return;

      const currentUserData = await fetchCrmUserByAuthUser(user, 'id') as { id: string } | null;
      if (!currentUserData?.id) return;

      // Get target employee's user_id from users table
      const { data: targetUserData } = await supabase
        .from('users')
        .select('id')
        .eq('employee_id', employeeId)
        .single();

      if (!targetUserData?.id) {
        console.error('Target employee not found in users table');
        return;
      }

      // Format meeting date as dd/mm/yyyy
      const formatDate = (dateString: string): string => {
        if (!dateString) return 'TBD';
        try {
          const date = new Date(dateString);
          const day = String(date.getDate()).padStart(2, '0');
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const year = date.getFullYear();
          return `${day}/${month}/${year}`;
        } catch (error) {
          return dateString;
        }
      };

      // Format meeting time without seconds
      const formatTime = (timeString: string): string => {
        if (!timeString) return 'TBD';
        // If time includes seconds (HH:MM:SS), remove them
        if (timeString.includes(':') && timeString.split(':').length === 3) {
          return timeString.substring(0, 5); // Return HH:MM
        }
        return timeString;
      };

      // Get meeting details for the message
      const meetingDate = formatDate(meeting.meeting_date || '');
      const meetingTime = formatTime(meeting.meeting_time || '');
      const clientName = meeting.lead?.name || meeting.legacy_lead?.name || 'Client';
      const leadNumber = meeting.lead?.lead_number || meeting.legacy_lead?.lead_number || '';
      const location = meeting.meeting_location || meeting.location || 'TBD';

      // Create or find direct conversation
      const { data: conversationId, error: convError } = await supabase.rpc(
        'create_direct_conversation',
        {
          user1_uuid: currentUserData.id,
          user2_uuid: targetUserData.id
        }
      );

      if (convError) {
        console.error('Error creating conversation:', convError);
        return;
      }

      // Wait a bit for conversation to be created
      await new Promise(resolve => setTimeout(resolve, 500));

      // Create notification message with icons
      const guestNumber = guestType === 'extern1' ? '1' : '2';
      const messageContent = `You've been added as Guest ${guestNumber} to a meeting!\n\n` +
        `📅 Date: ${meetingDate}\n` +
        `🕐 Time: ${meetingTime}\n` +
        `👥 Client: ${clientName}${leadNumber ? ` (${leadNumber})` : ''}\n` +
        `📍 Location: ${location}\n\n` +
        `Please check your calendar for more details.`;

      // Insert message into database
      const { error: messageError } = await supabase
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender_id: currentUserData.id,
          content: messageContent,
          message_type: 'text'
        });

      if (messageError) {
        console.error('Error sending notification message:', messageError);
      }
    } catch (error) {
      console.error('Error in sendGuestNotification:', error);
      // Don't show error to user as this is a background notification
    }
  };

  const handleSaveGuest = async (meetingId: string | number, guestType: 'extern1' | 'extern2', employeeId: string | number) => {
    try {
      const { error } = await supabase
        .from('meetings')
        .update({ [guestType]: employeeId.toString() })
        .eq('id', meetingId);

      if (error) {
        console.error('Error saving guest:', error);
        toast.error('Failed to save guest');
        return;
      }

      // Get the meeting object for notification
      const meeting = meetings.find(m => m.id === meetingId);

      // Update local state
      setMeetings(prev =>
        prev.map(m => {
          if (m.id === meetingId) {
            return {
              ...m,
              [guestType]: employeeId.toString(),
            };
          }
          return m;
        })
      );

      // Send notification message
      if (meeting) {
        sendGuestNotification(employeeId, meeting, guestType);
      }

      toast.success(`Guest ${guestType === 'extern1' ? '1' : '2'} added successfully`);
      setIsGuestSelectionModalOpen(false);
      setSelectedMeetingForGuest(null);
      setGuestSelectionType(null);
      setGuestSearchTerm('');
    } catch (error) {
      console.error('Error saving guest:', error);
      toast.error('Failed to save guest');
    }
  };

  const handleRemoveGuest = async (meetingId: string | number, guestType: 'extern1' | 'extern2') => {
    try {
      const { error } = await supabase
        .from('meetings')
        .update({ [guestType]: null })
        .eq('id', meetingId);

      if (error) {
        console.error('Error removing guest:', error);
        toast.error('Failed to remove guest');
        return;
      }

      // Update local state
      setMeetings(prev =>
        prev.map(m => {
          if (m.id === meetingId) {
            return {
              ...m,
              [guestType]: null,
            };
          }
          return m;
        })
      );

      toast.success(`Guest ${guestType === 'extern1' ? '1' : '2'} removed successfully`);
    } catch (error) {
      console.error('Error removing guest:', error);
      toast.error('Failed to remove guest');
    }
  };

  const handleMeetingConfirmationToggle = async (meeting: any) => {
    if (!meeting || meeting.calendar_type === 'staff') return;
    const meetingId = meeting.id;
    const currentValue = getMeetingConfirmationState(meeting);
    const newValue = !currentValue;
    setMeetingConfirmationLoadingId(meetingId);

    let employeeIdToUse = currentEmployeeId;

    try {
      if (employeeIdToUse === null || !currentEmployeeName) {
        const user = authUser ?? (await resolveSessionUser(null, tryRefreshThenExpire));
        if (user?.id) {
          const userRecord = await fetchCrmUserByAuthUser(
            user,
            'employee_id, full_name, email',
          ) as { employee_id: number | null; full_name: string; email?: string } | null;
          if (userRecord) {
            if (employeeIdToUse === null && userRecord.employee_id != null && !Number.isNaN(Number(userRecord.employee_id))) {
              employeeIdToUse = Number(userRecord.employee_id);
              setCurrentEmployeeId(Number(userRecord.employee_id));
            }
            if (!currentEmployeeName) {
              setCurrentEmployeeName(userRecord.full_name || user.email || authUserFullName || '');
            }
          }
        }
      }

      const isLegacyMeeting = !!meeting.legacy_lead;
      const targetTable = isLegacyMeeting ? 'leads_lead' : 'leads';
      const targetId = isLegacyMeeting
        ? (meeting.legacy_lead?.id ??
          (typeof meeting.id === 'string' && meeting.id.startsWith('legacy_')
            ? meeting.id.replace('legacy_', '')
            : meeting.legacy_lead_id))
        : meeting.lead?.id || meeting.client_id;

      if (!targetId) {
        throw new Error('Missing lead ID for meeting confirmation update');
      }

      const updatePayload = {
        meeting_confirmation: newValue,
        meeting_confirmation_by: newValue ? employeeIdToUse : null,
      };
      const fallbackPayload = {
        meeting_confirmation: newValue ? new Date().toISOString() : null,
        meeting_confirmation_by: newValue ? employeeIdToUse : null,
      };

      const { error } = await supabase
        .from(targetTable)
        .update(updatePayload)
        .eq('id', targetId);

      if (error) {
        if (error.code === '22007') {
          const { error: fallbackError } = await supabase
            .from(targetTable)
            .update(fallbackPayload)
            .eq('id', targetId);
          if (fallbackError) {
            throw fallbackError;
          }
        } else {
          throw error;
        }
      }

      setMeetings(prev =>
        prev.map(m => {
          if (m.id !== meetingId) return m;
          if (isLegacyMeeting) {
            return {
              ...m,
              meeting_confirmation: newValue,
              legacy_lead: m.legacy_lead
                ? {
                  ...m.legacy_lead,
                  meeting_confirmation: newValue,
                  meeting_confirmation_by: newValue ? employeeIdToUse : null,
                }
                : m.legacy_lead,
            };
          }
          return {
            ...m,
            meeting_confirmation: newValue,
            lead: m.lead
              ? {
                ...m.lead,
                meeting_confirmation: newValue,
                meeting_confirmation_by: newValue ? employeeIdToUse : null,
              }
              : m.lead,
          };
        })
      );

      toast.success(newValue ? 'Meeting confirmed' : 'Meeting confirmation cleared');
    } catch (error) {
      console.error('Failed to update meeting confirmation from calendar:', error);
      toast.error('Failed to update meeting confirmation');
    } finally {
      setMeetingConfirmationLoadingId(null);
    }
  };

  // Helper function to get category name from ID or name with main category
  const getCategoryName = (categoryId: string | number | null | undefined, fallbackCategory?: string | number) => {

    if (!categoryId || categoryId === '---' || categoryId === '--') {
      // If no category_id but we have a fallback category, try to find it in the loaded categories
      if (fallbackCategory && String(fallbackCategory).trim() !== '') {

        // Try to find the fallback category in the loaded categories
        // First try by ID if fallbackCategory is a number
        let foundCategory = null;
        if (typeof fallbackCategory === 'number') {
          foundCategory = allCategories.find((cat: any) =>
            cat.id.toString() === fallbackCategory.toString()
          );
        }

        // If not found by ID, try by name
        if (!foundCategory) {
          foundCategory = allCategories.find((cat: any) =>
            cat.name.toLowerCase().trim() === String(fallbackCategory).toLowerCase().trim()
          );
        }

        if (foundCategory) {
          // Return category name with main category in parentheses
          if (foundCategory.misc_maincategory?.name) {
            return `${foundCategory.name} (${foundCategory.misc_maincategory.name})`;
          } else {
            return foundCategory.name; // Fallback if no main category
          }
        } else {
          return String(fallbackCategory); // Use as-is if not found in loaded categories
        }
      }
      return '--';
    }

    // If allCategories is not loaded yet, prefer plain text from leads.category when present
    if (!allCategories || allCategories.length === 0) {
      if (fallbackCategory && String(fallbackCategory).trim() !== '') {
        return String(fallbackCategory).trim();
      }
      return categoryId != null && String(categoryId).trim() !== '' ? String(categoryId) : '--';
    }

    // First try to find by ID
    const categoryById = allCategories.find((cat: any) => cat.id.toString() === categoryId.toString());
    if (categoryById) {

      // Return category name with main category in parentheses
      if (categoryById.misc_maincategory?.name) {
        return `${categoryById.name} (${categoryById.misc_maincategory.name})`;
      } else {
        return categoryById.name; // Fallback if no main category
      }
    }

    // If not found by ID, try to find by name (in case it's already a name)
    const categoryByName = allCategories.find((cat: any) => cat.name === categoryId);
    if (categoryByName) {

      // Return category name with main category in parentheses
      if (categoryByName.misc_maincategory?.name) {
        return `${categoryByName.name} (${categoryByName.misc_maincategory.name})`;
      } else {
        return categoryByName.name; // Fallback if no main category
      }
    }

    // New leads: no valid category_id join but category (text) saved on leads row
    if (fallbackCategory && String(fallbackCategory).trim() !== '') {
      return String(fallbackCategory).trim();
    }

    return String(categoryId); // Fallback to original value if not found
  };

  // Format category from joined misc_category (avoids waiting for allCategories / extra lookups)
  const getCategoryDisplayFromJoin = (lead: any): string | null => {
    const cat = lead?.misc_category;
    if (!cat || !cat.name) return null;
    const main = Array.isArray(cat.misc_maincategory) ? cat.misc_maincategory[0] : cat.misc_maincategory;
    return main?.name ? `${cat.name} (${main.name})` : (cat.name || null);
  };

  /** Meeting card category: subcategory + main on two lines when present. */
  const formatCategoryCardDisplay = (
    categoryId: string | number | null | undefined,
    fallbackCategory?: string | number,
  ) => {
    const full = getCategoryName(categoryId, fallbackCategory) || 'N/A';
    const parenMatch = full.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
      return { primary: parenMatch[1].trim(), secondary: `(${parenMatch[2].trim()})` };
    }
    return { primary: full, secondary: null };
  };
  // Format source from joined misc_leadsource
  const getSourceDisplayFromJoin = (lead: any): string | null => {
    const src = lead?.misc_leadsource;
    if (!src || !src.name) return null;
    return typeof src.name === 'string' ? src.name.trim() || null : null;
  };
  // Format language from joined misc_language
  const getLanguageDisplayFromJoin = (lead: any): string | null => {
    const lang = lead?.misc_language;
    if (!lang) return null;
    const record = Array.isArray(lang) ? lang[0] : lang;
    return record?.name && typeof record.name === 'string' ? record.name.trim() || null : null;
  };

  // Navigation functions for date range switching (local dates — avoids UTC day shift)
  const goToPreviousDay = () => {
    if (!appliedFromDate || !appliedToDate) return;
    applyCalendarDateRange(
      addDaysToYmd(appliedFromDate, -1),
      addDaysToYmd(appliedToDate, -1)
    );
  };

  const goToNextDay = () => {
    if (!appliedFromDate || !appliedToDate) return;
    applyCalendarDateRange(
      addDaysToYmd(appliedFromDate, 1),
      addDaysToYmd(appliedToDate, 1)
    );
  };

  const goToToday = () => {
    const today = formatLocalDateYmd(new Date());
    applyCalendarDateRange(today, today);
  };

  const handleShowButton = () => {
    setAppliedFromDate(fromDate);
    setAppliedToDate(toDate);
    setDatesManuallySet(true);
    // Trigger legacy meeting fetch when Show button is clicked
    if (fromDate && toDate) {
      setIsLegacyLoading(true);
      const rangeKey = getCalendarRangeKey(fromDate, toDate);
      legacyFetchRangeKeyRef.current = rangeKey;
      loadLegacyForDateRange(fromDate, toDate, rangeKey);
    }
  };

  // Helper function to get employee display name from ID (local version that takes employees array)
  const getEmployeeDisplayNameLocal = (employeeId: string | number | null | undefined, employees: any[]) => {
    if (!employeeId || employeeId === '---' || employeeId === '--') return '--';
    // Find employee in the provided employees array
    // Convert both to string for comparison since employeeId might be bigint
    const employee = employees.find((emp: any) => emp.id.toString() === employeeId.toString());
    return employee ? employee.display_name : employeeId.toString(); // Fallback to ID if not found
  };

  // Helper function to fetch legacy meetings and return them (doesn't update state)
  const fetchLegacyMeetingsForDateRange = async (fromDate: string, toDate: string, employees: any[] = []): Promise<any[]> => {
    console.log('🔍 [fetchLegacyMeetingsForDateRange] Called with:', { fromDate, toDate, legacyLoadingDisabled, employeesCount: employees.length });

    if (!fromDate || !toDate || legacyLoadingDisabled) {
      console.warn('🔍 [fetchLegacyMeetingsForDateRange] Early return:', { fromDate: !!fromDate, toDate: !!toDate, legacyLoadingDisabled });
      return [];
    }

    try {
      // Limit date range to max 7 days to prevent timeouts on large tables
      const from = new Date(fromDate);
      const to = new Date(toDate);
      const daysDiff = Math.ceil((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));

      console.log('🔍 [fetchLegacyMeetingsForDateRange] Date range check:', { daysDiff, from: fromDate, to: toDate });

      if (daysDiff > 7) {
        console.warn('Date range too large for legacy meetings, limiting to 7 days');
        const limitedTo = new Date(from);
        limitedTo.setDate(limitedTo.getDate() + 7);
        toDate = limitedTo.toISOString().split('T')[0];
      }

      if (daysDiff > 14) {
        console.warn('Date range too large, skipping legacy meeting fetch');
        return [];
      }

      // Fetch legacy leads with minimal fields
      console.log('🔍 [fetchLegacyMeetingsForDateRange] Querying leads_lead table...');
      const { data: legacyData, error: legacyError } = await supabase
        .from('leads_lead')
        .select(`
          id, name, meeting_date, meeting_time, lead_number, category, category_id, stage, 
          meeting_manager_id, meeting_lawyer_id, meeting_scheduler_id, total, total_base, currency_id, meeting_total_currency_id, 
          expert_id, probability, phone, email, mobile, meeting_location_id, expert_examination, language_id, case_handler_id,
          accounting_currencies!leads_lead_currency_id_fkey (
            id,
            name,
            iso_code
          ),
          misc_language!leads_lead_language_id_fkey ( id, name ),
          misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
          misc_leadsource!leads_lead_source_id_fkey ( id, name )
        `)
        .gte('meeting_date', fromDate)
        .lte('meeting_date', toDate)
        .not('meeting_date', 'is', null)
        .limit(1000)
        .order('meeting_date', { ascending: true });

      console.log('🔍 [fetchLegacyMeetingsForDateRange] Query result:', {
        dataCount: legacyData?.length || 0,
        error: legacyError?.message || null,
        sampleIds: legacyData?.slice(0, 3).map((l: any) => l.id) || []
      });

      if (legacyError) {
        console.error('Error fetching legacy leads:', legacyError);
        if (legacyError.code === '57014' || legacyError.message?.includes('timeout')) {
          console.warn('Legacy query timed out');
        }
        return [];
      }

      if (!legacyData || legacyData.length === 0) {
        console.warn('🔍 [fetchLegacyMeetingsForDateRange] No legacy data found for date range:', { fromDate, toDate });
        return [];
      }

      // Filter out inactive leads (status = 10 means inactive/spam, stage 91 = inactive/dropped) - do this client-side to avoid query issues
      const activeLegacyData = legacyData.filter((lead: any) => {
        const status = lead.status;
        const stage = lead.stage;
        // Exclude if status is 10 (inactive/spam) or stage is 91 (inactive/dropped)
        if (status === 10 || status === '10') return false;
        if (stage === 91 || stage === '91') return false;
        // Include if status is 0, null, or undefined (active leads)
        return status === null || status === undefined || status === 0 || status === '0';
      });

      console.log('🔍 [fetchLegacyMeetingsForDateRange] After status filter:', {
        beforeFilter: legacyData.length,
        afterFilter: activeLegacyData.length
      });

      if (activeLegacyData.length === 0) {
        console.warn('🔍 [fetchLegacyMeetingsForDateRange] No active legacy leads after status filter');
        return [];
      }

      // Process legacy data: currency from join only (same as Clients.tsx total value badge)
      activeLegacyData.forEach((legacyLead: any) => {
        const currencyRecord = legacyLead.accounting_currencies
          ? (Array.isArray(legacyLead.accounting_currencies) ? legacyLead.accounting_currencies[0] : legacyLead.accounting_currencies)
          : null;
        if (currencyRecord) {
          legacyLead.balance_currency = (currencyRecord.name || currencyRecord.iso_code || '₪').trim() || '₪';
        } else {
          legacyLead.balance_currency = legacyLead.balance_currency || '₪';
        }
      });

      // Process legacy meetings
      const processedLegacyMeetings = legacyData.map((legacyLead: any) => {
        const languageName = getLanguageDisplayFromJoin(legacyLead) ?? '';
        const categoryDisplay = getCategoryDisplayFromJoin(legacyLead) ?? getCategoryName(legacyLead.category_id, legacyLead.category) ?? legacyLead.category ?? 'Unassigned';

        const meeting = {
          id: `legacy_${legacyLead.id}`,
          created_at: legacyLead.meeting_date || new Date().toISOString(),
          meeting_date: legacyLead.meeting_date,
          meeting_time: legacyLead.meeting_time || '09:00',
          meeting_manager: getEmployeeDisplayNameLocal(legacyLead.meeting_manager_id, employees),
          helper: getEmployeeDisplayNameLocal(legacyLead.meeting_lawyer_id, employees),
          scheduler: getEmployeeDisplayNameLocal(legacyLead.meeting_scheduler_id, employees),
          meeting_location: getLegacyMeetingLocation(legacyLead.meeting_location_id) || 'Teams',
          meeting_location_id: legacyLead.meeting_location_id,
          teams_meeting_url: null,
          custom_link: null,
          custom_address: null,
          meeting_brief: null,
          meeting_amount: parseFloat(legacyLead.total || '0'),
          // Use balance_currency that's already set to a symbol from JOIN processing above
          meeting_currency: legacyLead.balance_currency || '₪',
          meeting_complexity: 'Simple',
          meeting_car_no: null,
          meeting_paid: false,
          meeting_confirmation: false,
          meeting_scheduling_notes: '',
          status: null,
          lead: {
            id: `legacy_${legacyLead.id}`,
            lead_number: legacyLead.lead_number || legacyLead.id?.toString() || 'Unknown',
            name: legacyLead.name || 'Legacy Lead',
            email: legacyLead.email || '',
            phone: legacyLead.phone || '',
            mobile: legacyLead.mobile || '',
            topic: '',
            stage: legacyLead.stage || 'Unknown',
            manager: getEmployeeDisplayNameLocal(legacyLead.meeting_manager_id, employees),
            helper: getEmployeeDisplayNameLocal(legacyLead.meeting_lawyer_id, employees),
            scheduler: getEmployeeDisplayNameLocal(legacyLead.meeting_scheduler_id, employees),
            scheduler_id: legacyLead.meeting_scheduler_id,
            handler_id: legacyLead.case_handler_id,
            handler: legacyLead.case_handler_id
              ? getEmployeeDisplayNameLocal(legacyLead.case_handler_id, employees)
              : '--',
            balance: parseFloat(legacyLead.total || '0'),
            // balance_currency is already set to a symbol (₪, $, €, £, etc.) from the JOIN processing above
            // Use it directly (same as Clients.tsx balance badge which uses selectedClient.balance_currency)
            balance_currency: legacyLead.balance_currency || '₪',
            expert: getEmployeeDisplayNameLocal(legacyLead.expert_id, employees),
            expert_examination: legacyLead.expert_examination || '',
            probability: parseFloat(legacyLead.probability || '0'),
            category_id: legacyLead.category_id || null,
            category: categoryDisplay,
            language: languageName || null,
            language_id: legacyLead.language_id || null,
            onedrive_folder_link: '',
            expert_notes: '',
            manual_interactions: [],
            lead_type: 'legacy' as const,
            department_name: 'Unassigned',
            department_id: null
          }
        };
        return meeting;
      });

      console.log('🔍 [fetchLegacyMeetingsForDateRange] Processed legacy meetings:', {
        count: processedLegacyMeetings.length,
        sampleIds: processedLegacyMeetings.slice(0, 3).map((m: any) => m.id)
      });

      return processedLegacyMeetings;
    } catch (error: any) {
      console.error('Error in fetchLegacyMeetingsForDateRange:', error);
      return [];
    }
  };

  // Helper function to combine meetings without duplicates
  const dedupeMeetingsByLeadAndDate = (items: any[]): any[] => {
    const byLeadAndDate = new Map<string, any>();
    const passthrough: any[] = [];

    const getDateKey = (value: any): string | null => {
      if (!value) return null;
      if (typeof value === 'string') return value.split('T')[0];
      const d = new Date(value);
      if (isNaN(d.getTime())) return null;
      return d.toISOString().split('T')[0];
    };

    const getLeadKey = (meeting: any): string | null => {
      const legacyId = meeting?.legacy_lead_id ?? (typeof meeting?.id === 'string' && meeting.id.startsWith('legacy_')
        ? meeting.id.replace('legacy_', '')
        : null);
      if (legacyId != null && legacyId !== '') return `legacy:${legacyId}`;
      const clientId = meeting?.client_id ?? meeting?.lead?.id;
      if (clientId != null && clientId !== '') return `new:${clientId}`;
      return null;
    };

    const getCreatedRank = (meeting: any): number => {
      const created = meeting?.created_at ? new Date(meeting.created_at).getTime() : 0;
      return Number.isFinite(created) ? created : 0;
    };

    const getIdRank = (meeting: any): number => {
      const raw = String(meeting?.id ?? '');
      const parsed = Number(raw.replace(/[^\d]/g, ''));
      return Number.isFinite(parsed) ? parsed : 0;
    };

    items.forEach((meeting) => {
      const leadKey = getLeadKey(meeting);
      const dateKey = getDateKey(meeting?.meeting_date);

      // Keep non-lead or invalid-date meetings untouched (e.g., staff meetings)
      if (!leadKey || !dateKey) {
        passthrough.push(meeting);
        return;
      }

      const dedupeKey = `${leadKey}|${dateKey}`;
      const existing = byLeadAndDate.get(dedupeKey);
      if (!existing) {
        byLeadAndDate.set(dedupeKey, meeting);
        return;
      }

      const existingCreated = getCreatedRank(existing);
      const currentCreated = getCreatedRank(meeting);
      if (currentCreated > existingCreated) {
        byLeadAndDate.set(dedupeKey, meeting);
        return;
      }

      if (currentCreated === existingCreated && getIdRank(meeting) > getIdRank(existing)) {
        byLeadAndDate.set(dedupeKey, meeting);
      }
    });

    return [...passthrough, ...Array.from(byLeadAndDate.values())];
  };

  const combineMeetingsWithoutDuplicates = (regularMeetings: any[], legacyMeetings: any[]): any[] => {
    // Build a Set of existing meeting IDs to prevent duplicates
    const existingMeetingIds = new Set<string | number>();
    const existingLegacyLeadIds = new Set<string>();

    regularMeetings.forEach(meeting => {
      existingMeetingIds.add(meeting.id);
      if (meeting.legacy_lead_id) {
        existingLegacyLeadIds.add(String(meeting.legacy_lead_id));
      }
      if (typeof meeting.id === 'string' && meeting.id.startsWith('legacy_')) {
        const legacyLeadId = meeting.id.replace('legacy_', '');
        existingLegacyLeadIds.add(legacyLeadId);
      }
    });

    // Filter out legacy meetings that already exist
    const newLegacyMeetings = legacyMeetings.filter((legacyMeeting: any) => {
      const legacyLeadId = legacyMeeting.id?.toString().replace('legacy_', '');
      const isDuplicate = existingMeetingIds.has(legacyMeeting.id) || existingLegacyLeadIds.has(legacyLeadId);
      if (isDuplicate) {
        calDebug('🔍 [combineMeetingsWithoutDuplicates] Filtering out duplicate legacy meeting:', {
          id: legacyMeeting.id,
          legacyLeadId,
          reason: existingMeetingIds.has(legacyMeeting.id) ? 'existingMeetingIds' : 'existingLegacyLeadIds'
        });
      }
      return !isDuplicate;
    });

    calDebug('🔍 [combineMeetingsWithoutDuplicates] Combining:', {
      regularCount: regularMeetings.length,
      legacyInputCount: legacyMeetings.length,
      legacyAfterFilterCount: newLegacyMeetings.length,
      totalOutput: regularMeetings.length + newLegacyMeetings.length
    });

    // Combine all meetings and enforce one meeting per lead/date (latest created wins)
    return dedupeMeetingsByLeadAndDate([...regularMeetings, ...newLegacyMeetings]);
  };

  // Function to load legacy meetings for a specific date
  // Fetch staff meetings from shared-staffcalendar@lawoffice.org.il
  const fetchStaffMeetings = async (fromDate: string, toDate: string): Promise<any[]> => {
    const seq = ++staffMeetingsFetchSeqRef.current;
    setIsStaffMeetingsLoading(true);

    try {
      // Fetch staff meetings from database for date range (filter in SQL, not client-side).
      const fromIso = `${fromDate}T00:00:00`;
      const toIso = `${toDate}T23:59:59`;
      const { data: staffMeetingsData, error: allMeetingsError } = await supabase
        .from('outlook_teams_meetings')
        .select('teams_meeting_id, start_date_time, end_date_time, subject, location, teams_join_url, attendees, description')
        .gte('start_date_time', fromIso)
        .lte('start_date_time', toIso)
        .order('start_date_time');

      if (allMeetingsError) {
        console.error('Error fetching staff meetings from database:', allMeetingsError);
        if (seq === staffMeetingsFetchSeqRef.current) setStaffMeetings([]);
        return [];
      }

      if (!staffMeetingsData || staffMeetingsData.length === 0) {
        if (seq === staffMeetingsFetchSeqRef.current) setStaffMeetings([]);
        return [];
      }

      // Cache email->displayName mapping (used to label staff attendees).
        const now = Date.now();
        const isFresh =
          cachedCalendarEmailToName &&
          typeof cachedCalendarEmailToNameAtMs === 'number' &&
          now - cachedCalendarEmailToNameAtMs < getCalendarEmailMapTtlMs();

        if (!isFresh) {
          if (!cachedCalendarEmailToNamePromise) {
            cachedCalendarEmailToNamePromise = (async () => {
              const [employeesResult, usersResult] = await Promise.all([
                supabase
                  .from('tenants_employee')
                  .select('id, display_name')
                  .not('display_name', 'is', null),
                supabase
                  .from('users')
                  .select('employee_id, email')
                  .not('email', 'is', null)
              ]);

              if (employeesResult.error || usersResult.error) {
                throw employeesResult.error || usersResult.error;
              }

              const employeeIdToEmail = new Map<number, string>();
              usersResult.data?.forEach((user: any) => {
                if (user.employee_id && user.email) {
                  employeeIdToEmail.set(user.employee_id, String(user.email).toLowerCase());
                }
              });

              const emailToNameMap = new Map<string, string>();
              employeesResult.data?.forEach((emp: any) => {
                if (!emp.display_name) return;
                const displayName = String(emp.display_name);
                const emailFromUsers = employeeIdToEmail.get(emp.id);
                if (emailFromUsers) {
                  emailToNameMap.set(emailFromUsers, displayName);
                }
                const patternEmail = `${displayName.toLowerCase().replace(/\s+/g, '.')}@lawoffice.org.il`;
                emailToNameMap.set(patternEmail, displayName);
              });

              return emailToNameMap;
            })().finally(() => {
              cachedCalendarEmailToNamePromise = null;
            });
          }

          try {
            cachedCalendarEmailToName = await cachedCalendarEmailToNamePromise;
            cachedCalendarEmailToNameAtMs = Date.now();
          } catch (e) {
            console.error('Error fetching employees/users for email mapping:', e);
            // Continue with empty map so staff meetings still list (raw emails / subject)
          }
        }

        const emailToNameMap = cachedCalendarEmailToName || new Map<string, string>();

        const formattedStaffMeetings = staffMeetingsData.map((meeting: any) => {
          // Extract attendees from JSONB
          const attendees = meeting.attendees || [];

          // Convert attendee emails to display names
          const attendeeNames = attendees.map((email: string) => {
            // Normalize email to lowercase for matching
            const normalizedEmail = email.toLowerCase();
            return emailToNameMap.get(normalizedEmail) || email;
          }).filter(Boolean);

          // Create display text for attendees
          let attendeesDisplay = '--';
          if (attendeeNames.length > 0) {
            if (attendeeNames.length > 10) {
              attendeesDisplay = 'All Staff';
            } else if (attendeeNames.length === 1) {
              attendeesDisplay = attendeeNames[0];
            } else if (attendeeNames.length <= 3) {
              attendeesDisplay = attendeeNames.join(', ');
            } else {
              attendeesDisplay = `${attendeeNames.slice(0, 2).join(', ')} +${attendeeNames.length - 2} more`;
            }
          }

          // Parse the start_date_time to get time
          const startDate = new Date(meeting.start_date_time);
          const time = `${String(startDate.getHours()).padStart(2, '0')}:${String(startDate.getMinutes()).padStart(2, '0')}`;
          const endDate = meeting.end_date_time ? new Date(meeting.end_date_time) : null;
          const endTime = endDate
            ? `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`
            : null;
          const durationMinutes =
            endDate && Number.isFinite(endDate.getTime())
              ? Math.max(0, Math.round((endDate.getTime() - startDate.getTime()) / 60000))
              : null;

          return {
            id: `staff-${meeting.teams_meeting_id}`,
            staff_event_start_iso: meeting.start_date_time,
            staff_event_end_iso: meeting.end_date_time,
            meeting_date: formatLocalDateYmd(startDate),
            meeting_time: time,
            meeting_end_time: endTime,
            meeting_duration_minutes: durationMinutes,
            meeting_manager: attendeesDisplay,
            helper: '--',
            meeting_location: meeting.location || 'Teams',
            teams_meeting_url: meeting.teams_join_url || '',
            custom_link: null,
            custom_address: null,
            meeting_amount: '--',
            meeting_currency: '',
            status: 'scheduled',
            client_id: null,
            legacy_lead_id: null,
            calendar_type: 'staff',
            teams_meeting_id: meeting.teams_meeting_id,
            attendees: attendeeNames, // Store display names instead of emails
            description: meeting.description || '',
            lead: {
              id: `staff-${meeting.teams_meeting_id}`,
              name: meeting.subject || 'Staff Meeting',
              lead_number: 'STAFF',
              stage: 'Staff Meeting',
              manager: attendeesDisplay,
              category: '--',
              balance: '--',
              balance_currency: '',
              expert: '--',
              probability: '--',
              phone: '--',
              email: '--'
            }
          };
        });

        if (seq === staffMeetingsFetchSeqRef.current) {
          setStaffMeetings(formattedStaffMeetings);
        }
        return formattedStaffMeetings;
    } catch (error) {
      console.error('Error fetching staff meetings:', error);
      if (seq === staffMeetingsFetchSeqRef.current) setStaffMeetings([]);
      return [];
    } finally {
      if (seq === staffMeetingsFetchSeqRef.current) setIsStaffMeetingsLoading(false);
    }
    return [];
  };

  const loadLegacyForDateRange = async (fromDate: string, toDate: string, rangeKey: string) => {
    if (!fromDate || !toDate || legacyLoadingDisabled) return;

    setIsLegacyLoading(true);

    try {
      // Fetch legacy meetings using the helper function
      const legacyMeetings = await fetchLegacyMeetingsForDateRange(fromDate, toDate, allEmployees);

      if (legacyMeetings.length > 0) {
        // Add legacy meetings to the current meetings (without duplicates)
        setMeetings(prevMeetings => {
          if (legacyFetchRangeKeyRef.current !== rangeKey) return prevMeetings;
          const next = combineMeetingsWithoutDuplicates(prevMeetings, legacyMeetings);
          const cached = meetingsByDateRangeRef.current.get(rangeKey);
          if (cached) {
            meetingsByDateRangeRef.current.set(rangeKey, { ...cached, meetings: next });
          }
          return next;
        });
      }
    } catch (error: any) {
      console.error('Error in loadLegacyForDateRange:', error);
      const message = typeof error?.message === 'string' ? error.message : '';
      const code = error?.code;
      // If we hit a statement timeout, permanently disable legacy loading
      if (message.includes('timeout') || code === '57014') {
        setLegacyLoadingDisabled(true);
      }
    } finally {
      setIsLegacyLoading(false);
    }
  };

  // Cache employees and categories data to prevent refetches when navigating back
  // Changed cache key to force refresh with new photo_url fetching
  const { data: employeesAndCategoriesData } = useCachedFetch(
    `calendar-employees-categories-v3:${employeesCategoriesRefreshToken}`,
    async () => {
      // Fetch employees directly from tenants_employee table (like CallsLedgerPage does)
      // This ensures we get photo_url and photo fields correctly
      const { data: allEmployeesData, error: allEmployeesError } = await supabase
        .from('tenants_employee')
        .select('id, display_name, user_id, photo_url, photo, bonuses_role')
        .not('display_name', 'is', null)
        .order('display_name', { ascending: true });

      if (allEmployeesError) {
        console.error('❌ CalendarPage - Error fetching all employees:', allEmployeesError);
        throw allEmployeesError;
      }

      if (!allEmployeesData || allEmployeesData.length === 0) {
        console.log('⚠️ CalendarPage - No employees found in tenants_employee table');
        return { employees: [], categories: [] };
      }

      console.log('🔍 CalendarPage - Fetched', allEmployeesData.length, 'employees from tenants_employee');
      if (allEmployeesData && allEmployeesData.length > 0) {
        console.log('🔍 CalendarPage - Sample employee (first):', JSON.stringify(allEmployeesData[0], null, 2));
        console.log('🔍 CalendarPage - Sample employee photo_url:', allEmployeesData[0]?.photo_url);
        console.log('🔍 CalendarPage - Sample employee photo:', allEmployeesData[0]?.photo);
        // Check a few employees for photos
        const employeesWithPhotos = allEmployeesData.filter((e: any) => e.photo_url || e.photo);
        console.log('🔍 CalendarPage - Employees with photos in raw data:', employeesWithPhotos.length, 'out of', allEmployeesData.length);
        if (employeesWithPhotos.length > 0) {
          console.log('🔍 CalendarPage - Sample employee WITH photo:', JSON.stringify(employeesWithPhotos[0], null, 2));
        }
      }

      // Get employee IDs for querying users table to filter by active users
      const employeeIds = allEmployeesData
        .map((emp: any) => emp.id)
        .filter((id: any) => id !== null && id !== undefined);

      if (employeeIds.length === 0) {
        return { employees: [], categories: [] };
      }

      // Fetch active staff users by employee_id to filter employees (is_staff = true for attendees dropdown)
      const { data: activeUsers, error: usersError } = await supabase
        .from('users')
        .select('employee_id, is_active, is_staff')
        .in('employee_id', employeeIds)
        .eq('is_active', true)
        .eq('is_staff', true);

      let uniqueEmployees;

      if (usersError) {
        console.error('❌ CalendarPage - Error fetching active users:', usersError);
        // Fallback: return all employees if user check fails
        const allEmployees = allEmployeesData.map((emp: any) => ({
          id: emp.id,
          display_name: emp.display_name,
          bonuses_role: emp.bonuses_role,
          photo_url: emp.photo_url || null,
          photo: emp.photo || null
        }));
        console.log('⚠️ CalendarPage - Using all employees (user check failed), count:', allEmployees.length);
        uniqueEmployees = allEmployees.sort((a, b) => a.display_name.localeCompare(b.display_name));
      } else {
        // Create a set of active employee IDs for quick lookup
        const activeEmployeeIds = new Set(
          (activeUsers || []).map((user: any) => user.employee_id?.toString())
        );
        // Filter employees to only those with active staff users (is_staff = true)
        const activeEmployees = allEmployeesData
          .filter((emp: any) => activeEmployeeIds.has(emp.id.toString()))
          .map((emp: any) => ({
            id: emp.id,
            display_name: emp.display_name,
            bonuses_role: emp.bonuses_role,
            photo_url: emp.photo_url || null,
            photo: emp.photo || null
          }));

        console.log('✅ CalendarPage - Active staff employees:', activeEmployees.length);
        console.log('🔍 CalendarPage - Employees with photos:', activeEmployees.filter(e => e.photo_url || e.photo).length);
        if (activeEmployees.length > 0) {
          console.log('🔍 CalendarPage - Sample active employee:', activeEmployees[0]);
        }

        const processedEmployees = activeEmployees.sort((a, b) => a.display_name.localeCompare(b.display_name));

        console.log('🔍 CalendarPage - Processed employees:', processedEmployees.length, 'items');
        console.log('🔍 CalendarPage - Employees with photos:', processedEmployees.filter(e => e.photo_url || e.photo).length);

        // Deduplicate by employee ID to prevent duplicates
        const uniqueEmployeesMap = new Map();
        processedEmployees.forEach(emp => {
          if (!uniqueEmployeesMap.has(emp.id)) {
            uniqueEmployeesMap.set(emp.id, emp);
          }
        });
        uniqueEmployees = Array.from(uniqueEmployeesMap.values());
      }

      // Fetch all categories with their parent main category names using JOINs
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

      if (categoriesError) throw categoriesError;

      return {
        employees: uniqueEmployees,
        categories: categoriesData || []
      };
    }
  );

  // Reset "empty" log flag when employees load so we can log again if list becomes empty later
  useEffect(() => {
    if (allEmployees.length > 0) emptyEmployeesLoggedRef.current = false;
  }, [allEmployees.length]);

  // Update state when cached data is available
  useEffect(() => {
    if (employeesAndCategoriesData) {
      calDebug('🔍 CalendarPage - Setting employees from cache:', employeesAndCategoriesData.employees.length);
      setAllEmployees(employeesAndCategoriesData.employees);
      setAllCategories(employeesAndCategoriesData.categories);
    } else {
      // If cached data is not available, fetch employees directly as fallback
      calDebug('⚠️ CalendarPage - No cached employee data, fetching directly...');
      const fetchEmployeesFallback = async () => {
        try {
          const { data: allEmployeesData, error: allEmployeesError } = await supabase
            .from('tenants_employee')
            .select('id, display_name, user_id, photo_url, photo, bonuses_role')
            .not('display_name', 'is', null)
            .order('display_name', { ascending: true });

          if (allEmployeesError) {
            console.error('❌ CalendarPage - Error fetching employees (fallback):', allEmployeesError);
            return;
          }

          if (allEmployeesData && allEmployeesData.length > 0) {
            const employeeIds = allEmployeesData.map((e: any) => e.id).filter((id: any) => id != null);
            const { data: staffUsers } = await supabase
              .from('users')
              .select('employee_id')
              .in('employee_id', employeeIds)
              .eq('is_active', true)
              .eq('is_staff', true);
            const staffEmployeeIds = new Set((staffUsers || []).map((u: any) => u.employee_id?.toString()));
            const employees = allEmployeesData
              .filter((emp: any) => staffEmployeeIds.has(emp.id?.toString()))
              .map((emp: any) => ({
                id: emp.id,
                display_name: emp.display_name,
                bonuses_role: emp.bonuses_role,
                photo_url: emp.photo_url || null,
                photo: emp.photo || null
              }));
            calDebug('✅ CalendarPage - Fetched staff employees (fallback):', employees.length);
            setAllEmployees(employees);
          }
        } catch (error) {
          console.error('❌ CalendarPage - Error in fetchEmployeesFallback:', error);
        }
      };
      fetchEmployeesFallback();
    }
  }, [employeesAndCategoriesData]);

  useEffect(() => {
    const prev = prevFetchDepsRef.current;
    const pathname = location.pathname;
    const depsUnchanged =
      prev.appliedFromDate === appliedFromDate &&
      prev.appliedToDate === appliedToDate &&
      prev.datesManuallySet === datesManuallySet &&
      prev.meetingsRefreshTrigger === meetingsRefreshTrigger &&
      prev.pathname === pathname;

    const today = formatLocalDateYmd(new Date());
    const dateRangeFrom = appliedFromDate || today;
    const dateRangeTo = appliedToDate || today;
    const rangeKey = getCalendarRangeKey(dateRangeFrom, dateRangeTo);

    const nowMs = Date.now();
    const lastMs = lastMeetingsFetchedAtMsRef.current.get(rangeKey);
    const isStale = typeof lastMs === 'number' ? nowMs - lastMs > getCalendarMeetingsCacheTtlMs() : true;
    const rangeCache = meetingsByDateRangeRef.current.get(rangeKey);
    const meetingsMatchAppliedRange = meetingsOverlapRange(meetings, dateRangeFrom, dateRangeTo);

    if (!depsUnchanged) {
      if (rangeCache) {
        setMeetings(rangeCache.meetings);
        setStaffMeetings(rangeCache.staffMeetings);
        setIsLoading(false);
      } else if (!meetingsMatchAppliedRange) {
        setIsLoading(true);
      }
    }

    // Fast path: we have a fresh cache for this range. Skip the heavy fetch entirely.
    // Realtime patches (meetings + leads + leads_lead) keep the cached data in sync.
    // Staff meetings (Outlook) are still refreshed lightly in the background so internal
    // attendees stay up-to-date.
    if (rangeCache && !isStale && !needsMountMeetingsRevalidationRef.current) {
      if (rangeCache.meetings !== meetings) {
        setMeetings(rangeCache.meetings);
      }
      if (rangeCache.staffMeetings !== staffMeetings) {
        setStaffMeetings(rangeCache.staffMeetings);
      }
      setIsLoading(false);
      prevFetchDepsRef.current = { pathname, appliedFromDate, appliedToDate, datesManuallySet, meetingsRefreshTrigger };
      void fetchStaffMeetings(dateRangeFrom, dateRangeTo).then((staffRows) => {
        saveMeetingsRangeCache(dateRangeFrom, dateRangeTo, rangeCache.meetings, staffRows);
      });
      return;
    }

    const canSkipFullFetch =
      !needsMountMeetingsRevalidationRef.current &&
      depsUnchanged &&
      !isStale &&
      meetings.length > 0 &&
      meetingsMatchAppliedRange;

    if (canSkipFullFetch) {
      setIsLoading(false);
      void fetchStaffMeetings(dateRangeFrom, dateRangeTo).then((staffRows) => {
        saveMeetingsRangeCache(dateRangeFrom, dateRangeTo, meetings, staffRows);
      });
      return;
    }

    if (
      !needsMountMeetingsRevalidationRef.current &&
      navType === 'POP' &&
      meetings.length > 0 &&
      !isStale &&
      meetingsMatchAppliedRange
    ) {
      setIsLoading(false);
      void fetchStaffMeetings(dateRangeFrom, dateRangeTo);
      return;
    }

    const isMountRevalidation = needsMountMeetingsRevalidationRef.current;
    prevFetchDepsRef.current = { pathname, appliedFromDate, appliedToDate, datesManuallySet, meetingsRefreshTrigger };
    needsMountMeetingsRevalidationRef.current = false;

    const fetchSeq = ++meetingsFetchSeqRef.current;
    legacyFetchRangeKeyRef.current = rangeKey;

    const fetchMeetingsAndStaff = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        // Avoid heavy meeting loads while app is backgrounded (mobile).
        skippedCalendarFetchWhileHiddenRef.current = true;
        setIsLoading(false);
        return;
      }
      if (!rangeCache || isStale) setIsLoading(true);

      try {

        // Helper to get category name from allCategories (from useCachedFetch)
        const getCategoryNameFromData = (categoryId: string | number | null | undefined) => {
          if (!categoryId || categoryId === '---') return '';
          const categoryById = allCategories.find((cat: any) => cat.id.toString() === categoryId.toString());
          if (categoryById) return categoryById.name;
          const categoryByName = allCategories.find((cat: any) => cat.name === categoryId);
          if (categoryByName) return categoryByName.name;
          return String(categoryId);
        };

        // Process a single lead's currency/category/language from joins only (no client-side currency_id mapping)
        const processLeadFromJoin = (lead: any) => {
          if (!lead) return;
          const currencyRecord = lead.accounting_currencies
            ? (Array.isArray(lead.accounting_currencies) ? lead.accounting_currencies[0] : lead.accounting_currencies)
            : null;
          if (currencyRecord) {
            lead.balance_currency = (currencyRecord.name || currencyRecord.iso_code || '₪').trim() || '₪';
          } else {
            lead.balance_currency = lead.balance_currency || '₪';
          }
          lead.category = getCategoryDisplayFromJoin(lead) ?? getCategoryName(lead.category_id, lead.category) ?? lead.category;
          lead.language = getLanguageDisplayFromJoin(lead) ?? lead.language;
        };

        // Fetch past stages (small query)
        const fetchPastStagesData = async () => {
          try {
            const [legacyRes, newRes] = await Promise.all([
              supabase.from('leads_leadstage').select('lead_id').in('stage', [35, 40]).not('lead_id', 'is', null),
              supabase.from('leads_leadstage').select('newlead_id').in('stage', [35, 40]).not('newlead_id', 'is', null)
            ]);
            const leadIds = new Set<string>();
            (legacyRes.data || []).forEach((e: any) => { if (e.lead_id) leadIds.add(`legacy_${e.lead_id}`); });
            (newRes.data || []).forEach((e: any) => { if (e.newlead_id) leadIds.add(e.newlead_id); });
            return leadIds;
          } catch {
            return new Set<string>();
          }
        };

        // Build meetings query WITH joins so one round-trip gets meetings + leads (no separate lead fetches)
        const meetingsSelect = `
          id, created_at, meeting_date, meeting_time,
          meeting_subject, meeting_brief,
          meeting_manager, helper, meeting_location, manual_address,
          teams_id, teams_meeting_url, custom_link, custom_address,
          meeting_amount, meeting_currency, status, client_id, legacy_lead_id, user_id,
          attendance_probability, complexity, car_number, calendar_type, extern1, extern2,
          scheduler, client_booking_timezone,
          internal_meeting_type_id,
          internal_meeting_types ( id, code, label, sort_order ),
          leads!meetings_client_id_fkey (
            id, name, lead_number, manual_id, master_id, onedrive_folder_link, stage, manager, helper, scheduler, category, category_id,
            balance, balance_currency, currency_id, expert, probability, phone, email, language, language_id,
            meeting_confirmation, meeting_confirmation_by, eligibility_status, unactivated_at,
            number_of_applicants_meeting, meeting_collection_id,
            meeting_manager_id, meeting_lawyer_id, handler, case_handler_id,
            accounting_currencies!leads_currency_id_fkey (id, name, iso_code),
            misc_category!fk_leads_category_id (id, name, parent_id, misc_maincategory!parent_id (id, name, department_id, tenant_departement!department_id (id, name))),
            misc_leadsource!fk_leads_source_id (id, name),
            misc_language!fk_leads_language_id (id, name)
          ),
          leads_lead!meetings_legacy_lead_id_fkey (
            id, name, lead_number, master_id, stage, meeting_manager_id, meeting_lawyer_id, meeting_scheduler_id, category, category_id,
            total, total_base, currency_id, meeting_total_currency_id, expert_id, probability, phone, email, no_of_applicants, expert_examination,
            meeting_location_id, meeting_collection_id, meeting_confirmation, meeting_confirmation_by, case_handler_id, status,
            accounting_currencies!leads_lead_currency_id_fkey (id, name, iso_code),
            misc_category!leads_lead_category_id_fkey (id, name, parent_id, misc_maincategory!parent_id (id, name, department_id, tenant_departement!department_id (id, name))),
            misc_leadsource!leads_lead_source_id_fkey (id, name),
            misc_language!leads_lead_language_id_fkey (id, name)
          )
        `;

        const runRegularMeetingsQuery = async (selectStr: string) => {
          let q = supabase
            .from('meetings')
            .select(selectStr)
            .or('status.is.null,status.neq.canceled');

          if (datesManuallySet && dateRangeFrom && dateRangeTo) {
            q = q.gte('meeting_date', dateRangeFrom).lte('meeting_date', dateRangeTo);
          }

          return await q.order('meeting_date', { ascending: false });
        };

        // Do NOT block meetings load on stage-names refresh; kick it off in the background.
        void (async () => {
          try {
            const stageNames = await fetchStageNames();
            if (!stageNames || Object.keys(stageNames).length === 0) await refreshStageNames();
          } catch (e) {
            calDebug('CalendarPage: stage names load failed (non-fatal)', e);
          }
        })();

        const [{ data: allMeetingsData, error: allMeetingsError }, pastStagesData] = await Promise.all([
          (async () => {
            const withAddress = await runRegularMeetingsQuery(meetingsSelect);
            if (!withAddress.error) return withAddress;

            return withAddress;
          })(),
          fetchPastStagesData(),
        ]);

        setLeadsWithPastStages(pastStagesData);

        let allProcessedMeetings: any[] = [];

        if (!allMeetingsError && allMeetingsData && allMeetingsData.length > 0) {
          const newLeadsMap = new Map<string | number, any>();
          const legacyLeadsMap = new Map<string | number, any>();

          // Build lead maps from joined data (no extra fetches); currency from accounting_currencies join only
          allMeetingsData.forEach((row: any) => {
            const lead = Array.isArray(row.leads) ? row.leads[0] : row.leads;
            const legacyLead = Array.isArray(row.leads_lead) ? row.leads_lead[0] : row.leads_lead;
            if (lead && lead.id != null) {
              if (!newLeadsMap.has(lead.id)) {
                processLeadFromJoin(lead);
                newLeadsMap.set(lead.id, lead);
              }
            }
            if (legacyLead && legacyLead.id != null) {
              const key = legacyLead.id;
              if (!legacyLeadsMap.has(key)) {
                processLeadFromJoin(legacyLead);
                legacyLeadsMap.set(key, legacyLead);
                legacyLeadsMap.set(String(key), legacyLead);
              }
            }
          });

          // Combine meetings with their lead data from joins (no separate lead fetches)
          const allMeetingsWithLeads = allMeetingsData.map((row: any) => {
            const lead = row.client_id ? (newLeadsMap.get(row.client_id) ?? (Array.isArray(row.leads) ? row.leads[0] : row.leads)) : null;
            const legacyLead = row.legacy_lead_id
              ? ((legacyLeadsMap.get(row.legacy_lead_id) || legacyLeadsMap.get(String(row.legacy_lead_id)) || legacyLeadsMap.get(Number(row.legacy_lead_id))) ?? (Array.isArray(row.leads_lead) ? row.leads_lead[0] : row.leads_lead))
              : null;
            return { ...row, lead, legacy_lead: legacyLead };
          });

          // Process ALL meetings at once
          allProcessedMeetings = allMeetingsWithLeads
            .filter((meeting: any) => {
              if (!meeting.meeting_date) return false;
              const date = new Date(meeting.meeting_date);
              if (isNaN(date.getTime())) return false;

              // Filter out meetings with inactive leads early
              // Staff + recruitment meetings are always allowed (no CRM lead)
              if (meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') {
                return true;
              }

              const lead = meeting.lead || {};
              const legacyLead = meeting.legacy_lead || {};

              // If meeting has a client_id or legacy_lead_id but no lead data, exclude it
              // This means the lead was filtered out as inactive
              if ((meeting.client_id || meeting.legacy_lead_id) && !lead.id && !legacyLead.id) {
                return false;
              }

              // Check for new leads - exclude if stage is 91 or unactivated_at is set
              if (lead.id && !lead.id.toString().startsWith('legacy_')) {
                if (lead.stage === 91 || lead.stage === '91') return false;
                if (lead.unactivated_at) return false;
              }

              // Check for legacy leads - exclude if stage is 91 or status is 10
              if (legacyLead.id || lead.id?.toString().startsWith('legacy_')) {
                const stage = legacyLead.stage || lead.stage;
                const status = legacyLead.status || lead.status;
                if (stage === 91 || stage === '91') return false;
                if (status === 10 || status === '10') return false;
              }

              return true;
            })
            .map((meeting: any) => {
              let leadData = null;

              if (meeting.legacy_lead) {
                // Format lead_number for legacy subleads (similar to CollectionDueReportPage)
                const actualLegacyLeadNumber = meeting.legacy_lead.lead_number || meeting.legacy_lead.id?.toString() || '';
                let displayLegacyLeadNumber = actualLegacyLeadNumber;
                if (meeting.legacy_lead.master_id) {
                  // It's a sublead - format appropriately
                  if (displayLegacyLeadNumber && displayLegacyLeadNumber.includes('/')) {
                    // lead_number already has /, use it as is
                    displayLegacyLeadNumber = displayLegacyLeadNumber;
                  } else {
                    // Find master lead number to format properly
                    const masterLegacyLead = legacyLeadsMap.get(meeting.legacy_lead.master_id) || legacyLeadsMap.get(String(meeting.legacy_lead.master_id)) || legacyLeadsMap.get(Number(meeting.legacy_lead.master_id));
                    const masterLegacyLeadNumber = masterLegacyLead?.lead_number || meeting.legacy_lead.master_id?.toString() || '';
                    displayLegacyLeadNumber = `${masterLegacyLeadNumber}/2`; // Default to /2
                  }
                }

                leadData = {
                  ...meeting.legacy_lead,
                  lead_type: 'legacy',
                  name: meeting.legacy_lead.name || '',
                  stage: meeting.legacy_lead.stage || null,
                  // Store original IDs for employee lookup (for avatars)
                  manager_id: meeting.legacy_lead.meeting_manager_id,
                  helper_id: meeting.legacy_lead.meeting_lawyer_id,
                  scheduler_id: meeting.legacy_lead.meeting_scheduler_id,
                  expert_id: meeting.legacy_lead.expert_id,
                  handler_id: meeting.legacy_lead.case_handler_id,
                  // Convert IDs to display names for display
                  manager: getEmployeeDisplayName(meeting.legacy_lead.meeting_manager_id),
                  helper: getEmployeeDisplayName(meeting.legacy_lead.meeting_lawyer_id),
                  scheduler: getEmployeeDisplayName(meeting.legacy_lead.meeting_scheduler_id),
                  handler: meeting.legacy_lead.case_handler_id
                    ? getEmployeeDisplayName(meeting.legacy_lead.case_handler_id)
                    : '--',
                  // Store total_base and total for balance logic
                  total_base: meeting.legacy_lead.total_base ?? null,
                  total: meeting.legacy_lead.total ?? null,
                  currency_id: meeting.legacy_lead.currency_id ?? null,
                  // Calculate balance based on currency_id (same logic as Clients.tsx)
                  balance: (() => {
                    const currencyId = meeting.legacy_lead.currency_id;
                    let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
                    if (!numericCurrencyId || isNaN(numericCurrencyId)) {
                      numericCurrencyId = 1; // Default to NIS
                    }
                    if (numericCurrencyId === 1) {
                      return meeting.legacy_lead.total_base ?? null;
                    } else {
                      return meeting.legacy_lead.total ?? null;
                    }
                  })(),
                  // balance_currency is already set to a symbol (₪, $, €, £, etc.) from the JOIN processing above
                  // Use it directly (same as Clients.tsx balance badge which uses selectedClient.balance_currency)
                  balance_currency: meeting.legacy_lead.balance_currency || '₪',
                  expert: getEmployeeDisplayName(meeting.legacy_lead.expert_id),
                  category: meeting.legacy_lead.category || meeting.legacy_lead.category_id,
                  // Store formatted lead_number for display (with sublead suffix if applicable)
                  lead_number: displayLegacyLeadNumber,
                  manual_interactions: [],
                  department_name: meeting.legacy_lead.misc_category?.misc_maincategory?.tenant_departement?.name || 'Unassigned',
                  department_id: meeting.legacy_lead.misc_category?.misc_maincategory?.department_id
                };
              } else if (meeting.lead) {
                // Format lead_number for subleads (similar to CollectionDueReportPage)
                // Keep the actual lead_number for navigation, but format for display if it's a sublead
                const actualLeadNumber = meeting.lead.lead_number || meeting.lead.id?.toString() || '';
                let displayLeadNumber = actualLeadNumber;
                if (meeting.lead.master_id) {
                  // It's a sublead - format appropriately for display
                  if (displayLeadNumber && displayLeadNumber.includes('/')) {
                    // lead_number already has /, use it as is
                    displayLeadNumber = displayLeadNumber;
                  } else {
                    // Find master lead number to format properly
                    // For new leads subleads, use manual_id first, then lead_number, then master_id
                    const masterLead = newLeadsMap.get(meeting.lead.master_id);
                    const masterLeadNumber = masterLead?.manual_id || masterLead?.lead_number || meeting.lead.master_id?.toString() || '';
                    displayLeadNumber = `${masterLeadNumber}/2`; // Default to /2
                  }
                }

                // Get full lead data from newLeadsMap to ensure we have manual_id
                const fullLeadData = newLeadsMap.get(meeting.lead.id) || meeting.lead;

                leadData = {
                  ...meeting.lead,
                  ...fullLeadData, // Merge full data to ensure manual_id is included
                  lead_type: 'new',
                  // Store original IDs for employee lookup (for avatars) — manager/helper columns match RolesTab
                  manager_id: meeting.lead.manager ?? meeting.lead.meeting_manager_id,
                  helper_id: meeting.lead.helper ?? meeting.lead.meeting_lawyer_id,
                  scheduler_id: meeting.lead.scheduler,
                  expert_id: meeting.lead.expert,
                  handler_id: meeting.lead.case_handler_id,
                  manager: resolveNewLeadRoleDisplay(meeting.lead.manager, meeting.lead.meeting_manager_id),
                  helper: resolveNewLeadRoleDisplay(meeting.lead.helper, meeting.lead.meeting_lawyer_id),
                  scheduler: meeting.lead.scheduler
                    ? (typeof meeting.lead.scheduler === 'number' || (typeof meeting.lead.scheduler === 'string' && !isNaN(Number(meeting.lead.scheduler))))
                      ? getEmployeeDisplayName(meeting.lead.scheduler)
                      : meeting.lead.scheduler
                    : '--',
                  expert: meeting.lead.expert
                    ? (typeof meeting.lead.expert === 'number' || (typeof meeting.lead.expert === 'string' && !isNaN(Number(meeting.lead.expert))))
                      ? getEmployeeDisplayName(meeting.lead.expert)
                      : meeting.lead.expert
                    : '--',
                  handler: meeting.lead.case_handler_id
                    ? getEmployeeDisplayName(meeting.lead.case_handler_id)
                    : (meeting.lead.handler || '--'),
                  // Language: preserve from meeting.lead (spread above) and also store language_id if available
                  language: meeting.lead.language || null,
                  language_id: meeting.lead.language_id || null,
                  // Store formatted lead_number for display (with sublead suffix if applicable)
                  lead_number: displayLeadNumber,
                  // Keep original lead_number for navigation (buildClientRoute uses lead_number which should have / if sublead)
                  // Store currency_id for reference
                  currency_id: meeting.lead.currency_id ?? null,
                  // balance_currency is already set to a symbol (₪, $, €, £, etc.) from the JOIN processing above
                  // Use it directly (same as Clients.tsx balance badge which uses selectedClient.balance_currency)
                  balance_currency: meeting.lead.balance_currency || '₪',
                  department_name: meeting.lead.misc_category?.misc_maincategory?.tenant_departement?.name || 'Unassigned',
                  department_id: meeting.lead.misc_category?.misc_maincategory?.department_id
                };
              }

              return {
                ...meeting,
                meeting_confirmation: getMeetingConfirmationState(meeting),
                meeting_location: getMeetingLocationName(meeting.meeting_location),
                lead: leadData
              };
            });

          // Enrich recruitment meetings with candidate user display names
          const recruitmentUserIds = [
            ...new Set(
              allProcessedMeetings
                .filter((m: any) => m.calendar_type === 'recruitment' && m.user_id)
                .map((m: any) => String(m.user_id)),
            ),
          ];
          if (recruitmentUserIds.length > 0) {
            const { data: recruitmentUsers } = await supabase
              .from('users')
              .select('id, first_name, last_name, full_name, email')
              .in('id', recruitmentUserIds);
            const userById = new Map(
              (recruitmentUsers || []).map((u: any) => [String(u.id), u]),
            );
            allProcessedMeetings = allProcessedMeetings.map((m: any) => {
              if (m.calendar_type !== 'recruitment') return m;
              const u = userById.get(String(m.user_id));
              const name = u ? recruitmentUserDisplayName(u) : 'Candidate';
              return {
                ...m,
                meeting_amount: '--',
                recruitment_user_name: name,
                lead: {
                  name: `Job Interview with (${name})`,
                  lead_number: '',
                  balance: '--',
                },
              };
            });
          }

          // Recruitment (and staff rows without Outlook attendees) store guests in
          // meeting_participants — hydrate Attendees column from that table.
          const participantMeetingIds = allProcessedMeetings
            .filter((m: any) => {
              if (m?.id == null || !Number.isFinite(Number(m.id))) return false;
              if (m.calendar_type === 'recruitment') return true;
              if (m.calendar_type === 'staff') {
                const hasManager = String(m.meeting_manager || '').trim();
                const hasAttendees =
                  Array.isArray(m.attendees) && m.attendees.length > 0;
                return !hasManager && !hasAttendees;
              }
              return false;
            })
            .map((m: any) => Number(m.id));

          if (participantMeetingIds.length > 0) {
            try {
              const namesByMeetingId =
                await fetchParticipantNamesByMeetingIds(participantMeetingIds);
              const healIds: Array<{ id: number; display: string }> = [];
              allProcessedMeetings = allProcessedMeetings.map((m: any) => {
                const mid = Number(m.id);
                const names = namesByMeetingId[mid] || [];
                if (names.length > 0) {
                  const display = formatMeetingAttendeesDisplay(names);
                  if (
                    (m.calendar_type === 'recruitment' || m.calendar_type === 'staff') &&
                    !String(m.meeting_manager || '').trim()
                  ) {
                    healIds.push({ id: mid, display });
                  }
                  return {
                    ...m,
                    attendees: names,
                    meeting_manager: display,
                  };
                }
                if (
                  m.calendar_type === 'recruitment' &&
                  !String(m.meeting_manager || '').trim() &&
                  m.recruitment_user_name
                ) {
                  return {
                    ...m,
                    attendees: [m.recruitment_user_name],
                    meeting_manager: m.recruitment_user_name,
                  };
                }
                return m;
              });
              // Heal empty attendees labels in DB so realtime patches keep showing names.
              if (healIds.length > 0) {
                void Promise.all(
                  healIds.map(({ id, display }) =>
                    supabase
                      .from('meetings')
                      .update({ meeting_manager: display })
                      .eq('id', id),
                  ),
                ).catch(() => {
                  /* non-fatal */
                });
              }
            } catch (participantErr) {
              console.warn(
                'Failed to enrich calendar attendees from meeting_participants:',
                participantErr,
              );
            }
          }
        }

        if (fetchSeq !== meetingsFetchSeqRef.current) return;

        const dedupedMeetings = dedupeMeetingsByLeadAndDate(allProcessedMeetings);
        // A mount revalidation fetches legacy meetings separately. Keep their
        // cached rows visible instead of briefly removing and adding them again.
        const cachedLegacyMeetings = isMountRevalidation
          ? meetings.filter((meeting: any) => {
              const lead = meeting?.lead || meeting?.legacy_lead || {};
              return Boolean(
                meeting?.legacy_lead_id ||
                lead?.lead_type === 'legacy' ||
                String(lead?.id || '').startsWith('legacy_'),
              );
            })
          : [];
        const visibleMeetings =
          cachedLegacyMeetings.length > 0
            ? combineMeetingsWithoutDuplicates(dedupedMeetings, cachedLegacyMeetings)
            : dedupedMeetings;
        setMeetings(visibleMeetings);
        setIsLoading(false);
        setIsBackgroundLoading(false);

        // Load legacy meetings in background and merge when ready (don't block initial paint)
        const employeesForLegacy = allEmployees.length > 0 ? allEmployees : (employeesAndCategoriesData?.employees || []);
        const legacyRangeKey = rangeKey;
        fetchLegacyMeetingsForDateRange(dateRangeFrom, dateRangeTo, employeesForLegacy)
          .then(legacyMeetings => {
            if (fetchSeq !== meetingsFetchSeqRef.current) return;
            if (legacyFetchRangeKeyRef.current !== legacyRangeKey) return;
            if (legacyMeetings.length > 0) {
              setMeetings((prev) => {
                const freshLegacyIds = new Set(
                  legacyMeetings.map((meeting: any) =>
                    String(meeting?.id || meeting?.legacy_lead_id || '').replace(/^legacy_/, ''),
                  ),
                );
                const base = isMountRevalidation
                  ? prev.filter((meeting: any) => {
                      const lead = meeting?.lead || meeting?.legacy_lead || {};
                      const isLegacy = Boolean(
                        meeting?.legacy_lead_id ||
                        lead?.lead_type === 'legacy' ||
                        String(lead?.id || meeting?.id || '').startsWith('legacy_'),
                      );
                      if (!isLegacy) return true;
                      const legacyId = String(
                        meeting?.legacy_lead_id || lead?.id || meeting?.id || '',
                      ).replace(/^legacy_/, '');
                      return !freshLegacyIds.has(legacyId);
                    })
                  : prev;
                const next = combineMeetingsWithoutDuplicates(base, legacyMeetings);
                const cached = meetingsByDateRangeRef.current.get(legacyRangeKey);
                if (cached) {
                  meetingsByDateRangeRef.current.set(legacyRangeKey, { ...cached, meetings: next });
                }
                return next;
              });
            }
          })
          .catch(err => {
            console.error('Background legacy meetings fetch failed:', err);
            const msg = typeof err?.message === 'string' ? err.message : '';
            if (msg.includes('timeout') || err?.code === '57014') setLegacyLoadingDisabled(true);
          });

        // Staff meetings: same window as applied dates (was today-only and raced the range effect).
        const staffRows = await fetchStaffMeetings(dateRangeFrom, dateRangeTo);
        if (fetchSeq !== meetingsFetchSeqRef.current) return;
        saveMeetingsRangeCache(dateRangeFrom, dateRangeTo, visibleMeetings, staffRows);

        // Fetch all staff from tenants_employee table for the main calendar filter
        const { data: allStaffData, error: allStaffError } = await supabase
          .from('tenants_employee')
          .select('display_name')
          .not('display_name', 'is', null)
          .order('display_name');

        if (allStaffError) {
          console.error('Error fetching all staff:', allStaffError);
          setStaff([]);
        } else {
          const allStaffNames = allStaffData?.map(employee => employee.display_name).filter(Boolean) || [];
          setStaff(allStaffNames);
        }

        // Note: Past stages data is now fetched in parallel with legacy meetings above
        // This ensures it's available before meetings are displayed
      } catch (error) {
        console.error('Error in fetchMeetingsAndStaff:', error);
        if (fetchSeq === meetingsFetchSeqRef.current) {
          setMeetings([]);
          setStaff([]);
        }
      } finally {
        if (fetchSeq === meetingsFetchSeqRef.current) {
          lastMeetingsFetchedAtMsRef.current.set(rangeKey, Date.now());
          setIsLoading(false);
        }
      }
    };

    fetchMeetingsAndStaff();
    fetchMeetingLocations();

    // DISABLED: Meeting counts query removed to prevent timeouts
    // fetchMeetingCountsAndPreviousManagers().catch(error => {
    // });
  }, [location.pathname, appliedFromDate, appliedToDate, datesManuallySet, meetingsRefreshTrigger]); // Run when pathname/date range changes or when explicitly refreshed (e.g. after Teams modal close)

  // Resume / focus: refetch when hidden fetch was skipped or data is stale (mobile-friendly thresholds).
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const bumpRefreshIfNeeded = () => {
      if (document.visibilityState !== 'visible') return;

      const today = formatLocalDateYmd(new Date());
      const dateRangeFrom = appliedFromDate || today;
      const dateRangeTo = appliedToDate || today;
      const rangeKey = getCalendarRangeKey(dateRangeFrom, dateRangeTo);
      const lastMs = lastMeetingsFetchedAtMsRef.current.get(rangeKey);
      const resumeStaleMs = getCalendarResumeStaleMs();
      const isStale = typeof lastMs !== 'number' || Date.now() - lastMs > resumeStaleMs;

      if (skippedCalendarFetchWhileHiddenRef.current || isStale) {
        skippedCalendarFetchWhileHiddenRef.current = false;
        setMeetingsRefreshTrigger((t) => t + 1);
      }
    };

    document.addEventListener('visibilitychange', bumpRefreshIfNeeded);
    window.addEventListener('focus', bumpRefreshIfNeeded);
    return () => {
      document.removeEventListener('visibilitychange', bumpRefreshIfNeeded);
      window.removeEventListener('focus', bumpRefreshIfNeeded);
    };
  }, [appliedFromDate, appliedToDate]);

  // Refetch meetings when auth user becomes available or changes (no duplicate onAuthStateChange).
  const calendarAuthUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const id = authUser?.id ?? null;
    const prev = calendarAuthUserIdRef.current;
    calendarAuthUserIdRef.current = id;
    if (id && prev !== id) {
      setMeetingsRefreshTrigger((t) => t + 1);
    }
  }, [authUser?.id]);

  // Re-render when categories are loaded to update category names
  useEffect(() => {
    if (allCategories.length > 0) {
      // Force a re-render by updating a dummy state or just let React handle it
    }
  }, [allCategories]);

  // Fetch latest notes from leads table when a meeting is expanded
  useEffect(() => {
    const fetchExpandedMeetingData = async (meeting: any) => {
      setExpandedMeetingData(prev => ({
        ...prev,
        [meeting.id]: { ...prev[meeting.id], loading: true }
      }));
      try {
        // Determine which table to query based on lead type
        const tableName = meeting.lead?.lead_type === 'legacy' ? 'leads_lead' : 'leads';
        let leadId;

        if (meeting.lead?.lead_type === 'legacy') {
          // For legacy meetings, extract the original ID from the prefixed ID
          leadId = meeting.id.startsWith('legacy_') ? meeting.id.replace('legacy_', '') : meeting.legacy_lead_id;
        } else {
          leadId = meeting.client_id;
        }

        if (!leadId) {
          throw new Error('Missing lead ID');
        }

        // Fetch expert_notes, handler_notes, and facts/description
        const fieldsToSelect = meeting.lead?.lead_type === 'legacy'
          ? 'expert_notes,handler_notes,description'
          : 'expert_notes,handler_notes,facts';

        const { data, error } = await supabase
          .from(tableName)
          .select(fieldsToSelect)
          .eq('id', leadId)
          .single();
        if (error) throw error;
        setExpandedMeetingData(prev => ({
          ...prev,
          [meeting.id]: {
            loading: false,
            expert_notes: data.expert_notes,
            handler_notes: data.handler_notes,
            facts: meeting.lead?.lead_type === 'legacy' ? (data as any).description : (data as any).facts
          }
        }));
      } catch (error) {
        setExpandedMeetingData(prev => ({
          ...prev,
          [meeting.id]: { ...prev[meeting.id], loading: false }
        }));
        console.error('Failed to load meeting details:', error);
      }
    };

    // Fetch when meeting is expanded
    if (expandedMeetingId) {
      const meeting = meetings.find(m => m.id === expandedMeetingId);
      if (meeting && meeting.lead && meeting.lead.id) {
        fetchExpandedMeetingData(meeting);
      }
    }

    // Fetch when notes modal opens if not already loaded
    if (isNotesModalOpen && selectedMeetingForNotes) {
      const meetingNotes = expandedMeetingData[selectedMeetingForNotes.id];
      // If notes haven't been loaded yet, trigger the fetch
      if (!meetingNotes || meetingNotes.loading === undefined) {
        fetchExpandedMeetingData(selectedMeetingForNotes);
      }
    }
  }, [expandedMeetingId, meetings, isNotesModalOpen, selectedMeetingForNotes]);

  // Legacy meetings when applied date range changes (staff meetings load inside fetchMeetingsAndStaff with the same range)
  useEffect(() => {
    if (appliedFromDate && appliedToDate && appliedFromDate.trim() !== '' && appliedToDate.trim() !== '' && datesManuallySet) {
      const rangeKey = getCalendarRangeKey(appliedFromDate, appliedToDate);
      legacyFetchRangeKeyRef.current = rangeKey;
      loadLegacyForDateRange(appliedFromDate, appliedToDate, rangeKey);
    }
  }, [appliedFromDate, appliedToDate, datesManuallySet]);

  useEffect(() => {
    const trimmed = calendarLeadFilterQuery.trim();
    if (!isCalendarGlobalLeadSearchActive(trimmed)) {
      setCalendarGlobalSearchMeetings(null);
      setCalendarGlobalSearchLoading(false);
      return;
    }

    const seq = ++calendarGlobalSearchSeqRef.current;
    setCalendarGlobalSearchLoading(true);

    const timer = window.setTimeout(() => {
      void fetchGlobalCalendarMeetings(trimmed)
        .then((results) => {
          if (calendarGlobalSearchSeqRef.current !== seq) return;
          setCalendarGlobalSearchMeetings(results);
        })
        .catch((error) => {
          if (calendarGlobalSearchSeqRef.current !== seq) return;
          console.error('CalendarPage global search', error);
          setCalendarGlobalSearchMeetings([]);
        })
        .finally(() => {
          if (calendarGlobalSearchSeqRef.current !== seq) return;
          setCalendarGlobalSearchLoading(false);
        });
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [calendarLeadFilterQuery]);

  useEffect(() => {
    // Combine meetings table rows + staff Outlook meta rows.
    // IMPORTANT: internal meetings can exist in BOTH sources (meetings.calendar_type='staff' and outlook_teams_meetings),
    // so we dedupe by the underlying Outlook event id (meetings.teams_id == staffMeeting.teams_meeting_id) and
    // fall back to a stable composite key when teams_id is missing.
    const meetingsMap = new Map<string | number, any>();

    // Index staff meetings from DB so we can merge them into Outlook-meta rows.
    const staffDbByOutlookId = new Map<string, any>();
    const staffDbByCompositeKey = new Map<string, any>();
    const makeStaffCompositeKey = (m: any) =>
      `${String(m?.meeting_date || '')}__${String(m?.meeting_time || '')}__${String(m?.meeting_subject || m?.lead?.name || m?.subject || '').trim()}__${String(m?.meeting_location || m?.location || '').trim()}`;

    // Add regular meetings first
    meetings.forEach(meeting => {
      if (meeting?.calendar_type === 'staff') {
        const tid = meeting?.teams_id || meeting?.teams_meeting_id || meeting?.teamsMeetingId;
        if (tid) staffDbByOutlookId.set(String(tid), meeting);
        staffDbByCompositeKey.set(makeStaffCompositeKey(meeting), meeting);
        // Do NOT add staff DB rows yet — we'll prefer the Outlook-meta row for display,
        // and merge DB fields into it when present to avoid duplicates.
        return;
      }

      meetingsMap.set(meeting.id, meeting);
    });

    // Add staff meetings (they should have different IDs, but deduplicate anyway)
    staffMeetings.forEach(meeting => {
      const metaTid = meeting?.teams_meeting_id || meeting?.teams_id;
      const metaKey = makeStaffCompositeKey(meeting);
      const dbMatch = (metaTid && staffDbByOutlookId.get(String(metaTid))) || staffDbByCompositeKey.get(metaKey) || null;
      const merged = dbMatch
        ? {
            // Keep Outlook-meta as base for display (attendees, join url).
            ...meeting,
            // Merge DB fields (meeting id, subject/brief/location, etc) for editing/participants.
            ...dbMatch,
            internal_meeting_type_id: dbMatch.internal_meeting_type_id ?? meeting.internal_meeting_type_id,
            internal_meeting_types: dbMatch.internal_meeting_types ?? meeting.internal_meeting_types,
            // Ensure calendar_type stays staff.
            calendar_type: 'staff',
            // Ensure we keep Outlook-meta unique id so the row doesn't flip/flop in UI.
            id: meeting.id,
            // Preserve meta teams_meeting_id for edit modal resolution.
            teams_meeting_id: meeting.teams_meeting_id || dbMatch.teams_id || dbMatch.teams_meeting_id,
            teams_id: dbMatch.teams_id || meeting.teams_meeting_id || meeting.teams_id,
            // Preserve meta attendees array (display names)
            attendees: Array.isArray(meeting.attendees) ? meeting.attendees : (dbMatch.attendees || []),
            meeting_manager: meeting.meeting_manager ?? dbMatch.meeting_manager,
            teams_meeting_url: meeting.teams_meeting_url ?? dbMatch.teams_meeting_url,
            lead: meeting.lead || dbMatch.lead,
            // Outlook row is the source of truth for event length; DB row may lack duration.
            staff_event_start_iso: meeting.staff_event_start_iso ?? (dbMatch as any).staff_event_start_iso,
            staff_event_end_iso: meeting.staff_event_end_iso ?? (dbMatch as any).staff_event_end_iso,
            meeting_end_time: meeting.meeting_end_time ?? dbMatch.meeting_end_time,
            meeting_duration_minutes: (() => {
              const a = meeting.meeting_duration_minutes;
              const b = dbMatch?.meeting_duration_minutes;
              if (typeof a === 'number' && a > 0) return a;
              if (typeof b === 'number' && b > 0) return b;
              if (typeof a === 'number') return a;
              if (typeof b === 'number') return b;
              return null;
            })(),
          }
        : meeting;

      if (!meetingsMap.has(meeting.id)) {
        meetingsMap.set(meeting.id, merged);
      }
    });

    // If there are staff DB rows WITHOUT any matching Outlook-meta row (rare), add them so they are still visible.
    // We key them by their numeric id so they won't collide with staff-<outlookId>.
    staffDbByOutlookId.forEach((dbRow) => {
      const tid = dbRow?.teams_id || dbRow?.teams_meeting_id;
      if (!tid) return;
      const existsMeta = staffMeetings.some((m: any) => String(m?.teams_meeting_id || m?.teams_id || '') === String(tid));
      if (!existsMeta) meetingsMap.set(dbRow.id, dbRow);
    });

    const allMeetings = Array.from(meetingsMap.values());
    const globalSearchActive = isCalendarGlobalLeadSearchActive(calendarLeadFilterQuery);
    let filtered = allMeetings;

    if (globalSearchActive) {
      const globalResults = calendarGlobalSearchMeetings ?? [];
      const staffMatches = allMeetings.filter(
        (meeting) =>
          meeting.calendar_type === 'staff' &&
          meetingMatchesCalendarLeadFilter(meeting, calendarLeadFilterQuery),
      );
      const merged = new Map<string | number, any>();
      [...globalResults, ...staffMatches].forEach((meeting) => {
        if (meeting?.id != null) merged.set(meeting.id, meeting);
      });
      filtered = Array.from(merged.values());
    } else if (appliedFromDate && appliedToDate) {
      const beforeFilter = filtered.length;
      filtered = filtered.filter(m => m.meeting_date >= appliedFromDate && m.meeting_date <= appliedToDate);
    }

    if (!globalSearchActive && selectedStaff) {
      const beforeFilter = filtered.length;
      // Normalize selectedStaff for comparison (trim and lowercase)
      const normalizedSelectedStaff = selectedStaff.trim().toLowerCase();

      // Helper function to convert ID to display name if needed
      const getDisplayNameOrValue = (value: any): string => {
        if (!value || value === '---' || value === '--') return '';
        const valueStr = value.toString().trim();
        // Check if it's a numeric ID
        if (!isNaN(Number(valueStr)) && Number(valueStr) > 0) {
          // Try to convert ID to display name
          const employee = allEmployees.find((emp: any) => emp.id.toString() === valueStr);
          if (employee) {
            return employee.display_name;
          }
        }
        // Return as-is (already a display name)
        return valueStr;
      };

      filtered = filtered.filter(m => {
        if (m.calendar_type === 'staff') {
          const names = Array.isArray(m.attendees) ? m.attendees : [];
          const parts = [
            ...names.map((a: string) => String(a).toLowerCase()),
            String(m.meeting_manager || '').toLowerCase(),
            String((m.lead || {}).manager || '').toLowerCase(),
          ].filter(Boolean);
          return parts.some(
            (s) =>
              s === normalizedSelectedStaff ||
              s.includes(normalizedSelectedStaff) ||
              normalizedSelectedStaff.includes(s)
          );
        }

        const lead = m.lead || {};

        // Get display names (convert IDs if needed)
        const managerDisplayName = getDisplayNameOrValue(lead.manager);
        const helperDisplayName = getDisplayNameOrValue(lead.helper);
        const schedulerDisplayName = getDisplayNameOrValue(lead.scheduler || lead.scheduler_id);
        const expertDisplayName = getDisplayNameOrValue(lead.expert);
        const meetingManagerDisplayName = getDisplayNameOrValue(m.meeting_manager);
        const meetingHelperDisplayName = getDisplayNameOrValue(m.helper);
        const meetingSchedulerDisplayName = getDisplayNameOrValue(m.scheduler || (m as any).scheduler_id);
        const meetingExpertDisplayName = getDisplayNameOrValue(m.expert);

        // Normalize all fields for comparison (trim and lowercase)
        const normalizedManager = managerDisplayName.toLowerCase();
        const normalizedHelper = helperDisplayName.toLowerCase();
        const normalizedScheduler = schedulerDisplayName.toLowerCase();
        const normalizedExpert = expertDisplayName.toLowerCase();
        const normalizedMeetingManager = meetingManagerDisplayName.toLowerCase();
        const normalizedMeetingHelper = meetingHelperDisplayName.toLowerCase();
        const normalizedMeetingScheduler = meetingSchedulerDisplayName.toLowerCase();
        const normalizedMeetingExpert = meetingExpertDisplayName.toLowerCase();

        const matches = (
          normalizedManager === normalizedSelectedStaff ||
          normalizedHelper === normalizedSelectedStaff ||
          normalizedScheduler === normalizedSelectedStaff ||
          normalizedMeetingManager === normalizedSelectedStaff ||
          normalizedMeetingHelper === normalizedSelectedStaff ||
          normalizedMeetingScheduler === normalizedSelectedStaff ||
          normalizedExpert === normalizedSelectedStaff ||
          normalizedMeetingExpert === normalizedSelectedStaff
        );

        return matches;
      });
    }

    // Filter by meeting type
    if (!globalSearchActive && selectedMeetingType !== 'all') {
      const resolveMeetingLocationId = (m: any): number => {
        const lead = m.lead || {};
        const legacyLead = m.legacy_lead || {};
        const locationIdRaw =
          (m as any).meeting_location_id ??
          (lead as any).meeting_location_id ??
          (legacyLead as any).meeting_location_id ??
          null;
        if (locationIdRaw != null) {
          const fromExplicitId = Number(locationIdRaw);
          if (Number.isFinite(fromExplicitId)) return fromExplicitId;
        }

        const locationRaw =
          (m as any).meeting_location ??
          (m as any).location ??
          (lead as any).meeting_location ??
          (legacyLead as any).meeting_location ??
          null;
        if (locationRaw == null) return NaN;

        if (/^\d+$/.test(String(locationRaw))) {
          const fromNumericField = Number(locationRaw);
          if (Number.isFinite(fromNumericField)) return fromNumericField;
        }

        const fromName = meetingLocationNameToId[String(locationRaw)];
        return fromName != null ? Number(fromName) : NaN;
      };

      const isPhysicalMeetingLocation = (m: any): boolean => {
        const locationId = resolveMeetingLocationId(m);
        return Number.isFinite(locationId) ? meetingLocationIsPhysical[locationId] === true : false;
      };

      filtered = filtered.filter(m => {
        // Physical / Online by tenants_meetinglocation (client + physical internal meetings)
        if (selectedMeetingType === 'physical' || selectedMeetingType === 'online') {
          const isPhysical = isPhysicalMeetingLocation(m);
          return selectedMeetingType === 'physical' ? isPhysical : !isPhysical;
        }
        if (selectedMeetingType === 'potential' && m.calendar_type !== 'potential_client') {
          return false;
        }
        if (selectedMeetingType === 'active' && m.calendar_type !== 'active_client') {
          return false;
        }
        if (selectedMeetingType === 'staff' && m.calendar_type !== 'staff' && m.calendar_type !== 'recruitment') {
          return false;
        }
        if (selectedMeetingType === 'paid') {
          const lead = m.lead || {};
          const hasPaidMarker =
            (lead && lead.meeting_collection_id) ||
            m.legacy_lead?.meeting_collection_id;
          if (!hasPaidMarker) {
            return false;
          }
        }
        return true;
      });
    }

    // Final filter: Exclude inactive leads (stage 91 or unactivated_at is not null)
    // Also exclude meetings that have a client_id or legacy_lead_id but no lead (because lead was filtered out as inactive)
    if (!globalSearchActive) {
    filtered = filtered.filter(m => {
      // Staff + recruitment meetings are always allowed (they don't have leads)
      if (m.calendar_type === 'staff' || m.calendar_type === 'recruitment') {
        return true;
      }

      const lead = m.lead || {};
      const legacyLead = m.legacy_lead || {};

      // If meeting has a client_id or legacy_lead_id but no lead data, exclude it
      // This means the lead was filtered out as inactive
      if ((m.client_id || m.legacy_lead_id) && !lead.id && !legacyLead.id) {
        return false;
      }

      // Check for new leads
      if (lead.id && !lead.id.toString().startsWith('legacy_')) {
        // Exclude if stage is 91 or unactivated_at is set
        if (lead.stage === 91 || lead.stage === '91') return false;
        if (lead.unactivated_at) return false;
      }

      // Check for legacy leads
      if (legacyLead.id || lead.id?.toString().startsWith('legacy_')) {
        // Exclude if stage is 91 or status is 10
        const stage = legacyLead.stage || lead.stage;
        const status = legacyLead.status || lead.status;
        if (stage === 91 || stage === '91') return false;
        if (status === 10 || status === '10') return false;
      }

      return true;
    });
    }

    // Sort meetings by time (earliest first) or by date when searching globally
    if (globalSearchActive) {
      filtered = filtered.sort((a, b) => {
        const dateCmp = String(b.meeting_date || '').localeCompare(String(a.meeting_date || ''));
        if (dateCmp !== 0) return dateCmp;
        return String(a.meeting_time || '').localeCompare(String(b.meeting_time || ''));
      });
    } else {
    filtered = filtered.sort((a, b) => {
      const timeA = a.meeting_time || '';
      const timeB = b.meeting_time || '';

      // If both have times, compare them
      if (timeA && timeB) {
        return timeA.localeCompare(timeB);
      }

      // If only one has time, prioritize the one with time
      if (timeA && !timeB) return -1;
      if (!timeA && timeB) return 1;

      // If neither has time, keep original order
      return 0;
    });
    }

    setFilteredMeetings(filtered);

    // Calculate total balance for the day - include both regular and legacy meetings
    // Convert all currencies to NIS and sum them up
    const totalAmountInNIS = filtered.reduce((sum, meeting) => {
      const lead = meeting.lead || {};
      let amount = 0;
      let currency = 'NIS'; // Default currency
      let source = 'none';

      // Determine if this is a legacy lead
      const isLegacy = lead.lead_type === 'legacy' || lead.id?.toString().startsWith('legacy_');

      // Get balance value using same logic as balance badge
      if (isLegacy) {
        // For legacy leads: if currency_id is 1 (NIS/ILS), use total_base; otherwise use total
        const currencyId = (lead as any).currency_id;
        let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
        if (!numericCurrencyId || isNaN(numericCurrencyId)) {
          numericCurrencyId = 1; // Default to NIS
        }
        if (numericCurrencyId === 1) {
          amount = (lead as any).total_base ?? 0;
        } else {
          amount = (lead as any).total ?? 0;
        }
        // Get currency symbol - balance_currency should already be set from JOIN
        currency = lead.balance_currency || '₪';
        source = isLegacy ? 'legacy_lead.total_base_or_total' : 'lead.balance';
      } else if (typeof lead.balance === 'number' && lead.balance > 0) {
        // For new leads, use balance
        amount = lead.balance;
        currency = lead.balance_currency || '₪';
        source = 'lead.balance';
      } else if ((lead as any).proposal_total && typeof (lead as any).proposal_total === 'number') {
        // Fallback to proposal_total for new leads
        amount = (lead as any).proposal_total;
        currency = (lead as any).proposal_currency || lead.balance_currency || '₪';
        source = 'lead.proposal_total';
      }
      // Fallback to meeting_amount if lead balance is not available
      else if (typeof meeting.meeting_amount === 'number' && meeting.meeting_amount > 0) {
        amount = meeting.meeting_amount;
        currency = meeting.meeting_currency || 'NIS';
        source = 'meeting.meeting_amount';
      }
      // Handle "--" values for staff meetings
      else if (lead.balance === '--' || meeting.meeting_amount === '--') {
        amount = 0; // Don't include in total calculation
        currency = 'NIS';
        source = 'staff_meeting';
      }

      // Normalize currency symbol to code for conversion
      let currencyCode = currency;
      if (currency === '₪') currencyCode = 'NIS';
      else if (currency === '€') currencyCode = 'EUR';
      else if (currency === '$') currencyCode = 'USD';
      else if (currency === '£') currencyCode = 'GBP';
      else if (currency === 'ILS') currencyCode = 'NIS';

      // Convert to NIS and add to total
      const amountInNIS = convertToNIS(amount, currencyCode);
      return sum + amountInNIS;
    }, 0);

    setTotalAmount(totalAmountInNIS);


  }, [appliedFromDate, appliedToDate, selectedStaff, selectedMeetingType, meetingLocationIsPhysical, meetingLocationNameToId, meetings, staffMeetings, calendarLeadFilterQuery, calendarGlobalSearchMeetings]);





  const exportMeetingsToExcel = () => {
    try {
      const resolveEmployeeNameForExport = (raw: any) => {
        if (raw === null || raw === undefined) return '';
        const rawStr = String(raw).trim();
        if (!rawStr) return '';

        // If it's a plain numeric ID, resolve it to display name (legacy data often stores IDs).
        if (/^\d+$/.test(rawStr)) {
          return getEmployeeDisplayName(rawStr);
        }

        return rawStr;
      };

      const rows = (filteredMeetings || []).map((m: any) => {
        const lead = m.lead || {};
        const legacyLead = m.legacy_lead || {};
        const leadNumber = lead.lead_number || legacyLead.lead_number || '';
        const clientName = lead.name || legacyLead.name || m.client_name || '';
        const typeLabel =
          m.calendar_type === 'staff'
            ? 'Staff'
            : m.calendar_type === 'potential_client'
              ? 'Potential'
              : m.calendar_type === 'active_client'
                ? 'Active'
                : String(m.calendar_type || '');
        const locationIdRaw =
          (m as any).meeting_location_id ??
          (lead as any).meeting_location_id ??
          (legacyLead as any).meeting_location_id ??
          null;
        const locationId = locationIdRaw != null ? Number(locationIdRaw) : NaN;
        const locationName = Number.isFinite(locationId)
          ? (meetingLocations[locationId] || '')
          : (m.meeting_location || m.location || '');
        return {
          Date: m.meeting_date || '',
          Time: (m.meeting_time || '').slice(0, 5),
          Type: typeLabel,
          Lead: leadNumber,
          Client: clientName,
          Manager: resolveEmployeeNameForExport(m.meeting_manager || lead.manager || ''),
          Helper: resolveEmployeeNameForExport(m.helper || lead.helper || ''),
          Location: locationName,
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Meetings');
      const from = appliedFromDate || fromDate || '';
      const to = appliedToDate || toDate || '';
      const fileName = `meetings_${from || 'from'}_${to || 'to'}.xlsx`;
      XLSX.writeFile(wb, fileName);
      toast.success('Excel exported');
    } catch (e) {
      console.error('Excel export failed:', e);
      toast.error('Failed to export to Excel');
    }
  };

  const getContrastingTextColor = (hexColor?: string | null) => {
    if (!hexColor) return '#1f2937';
    const color = hexColor.replace('#', '');
    if (color.length !== 6) return '#1f2937';

    const r = parseInt(color.substring(0, 2), 16);
    const g = parseInt(color.substring(2, 4), 16);
    const b = parseInt(color.substring(4, 6), 16);

    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6 ? '#111827' : '#ffffff';
  };

  const resolveStageColour = (stageValue: string | number | null | undefined) => {
    if (stageValue === null || stageValue === undefined) {
      return '';
    }

    const raw = String(stageValue).trim();
    if (!raw) return '';

    const candidates = [raw];
    const numericCandidate = Number(raw);
    if (!Number.isNaN(numericCandidate)) {
      candidates.push(String(numericCandidate));
    }
    const lower = raw.toLowerCase();
    if (lower !== raw) {
      candidates.push(lower);
    }

    for (const candidate of candidates) {
      const colour = getStageColour(candidate);
      if (colour) {
        return colour;
      }
    }

    return '';
  };

  const getStageBadge = (stage: string | number | null | undefined) => {
    if (!stage && stage !== 0) {
      return (
        <span className="badge stage-badge rounded-full shrink-0 border-0 text-xs px-2.5 py-0.5 max-w-full bg-gray-100 text-gray-600">
          No Stage
        </span>
      );
    }

    const stageStr = String(stage);
    const stageName = formatStageLabel(stage) || getStageName(stageStr);
    const stageColour = resolveStageColour(stage) || getStageColour(stageStr);
    const softBadgeStyle = getSoftStageBadgeStyle(stageColour, stageStr);

    return (
      <span
        className="badge stage-badge rounded-full shrink-0 border-0 hover:opacity-90 transition-opacity duration-200 text-xs px-2.5 py-0.5 max-w-full"
        style={{
          backgroundColor: softBadgeStyle.backgroundColor,
          color: softBadgeStyle.color,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          display: 'inline-block',
        }}
        title={stageName}
      >
        {stageName}
      </span>
    );
  };

  /** Lookup row from meetings → internal_meeting_types embed (Supabase may return object or single-element array). */
  const getInternalMeetingTypeRow = (meeting: any) => {
    const rel = meeting?.internal_meeting_types;
    if (Array.isArray(rel)) return rel[0] ?? null;
    return rel ?? null;
  };

  /** Badge for internal meeting classification (calendar status column + participants modal). Defaults to Staff when unset. */
  const renderInternalMeetingTypeBadge = (meeting: any) => {
    const typeRow = getInternalMeetingTypeRow(meeting);
    return (
      <InternalMeetingTypeBadge
        typeLabel={typeRow?.label}
        typeCode={typeRow?.code}
        internalMeetingTypeId={meeting?.internal_meeting_type_id}
      />
    );
  };

  /** Status column: pipeline stage for client meetings; Staff type badge for staff/recruitment */
  const getCalendarMeetingStatusBadge = (meeting: any, lead: any) => {
    if (meeting?.calendar_type === 'recruitment') {
      return <InternalMeetingTypeBadge typeLabel="Staff" typeCode="staff" />;
    }
    if (meeting?.calendar_type !== 'staff') {
      return getStageBadge(lead?.stage ?? meeting?.stage);
    }
    return renderInternalMeetingTypeBadge(meeting);
  };

  const getRecruitmentMeetingCandidateName = (meeting: any): string => {
    const fromMeeting = String(meeting?.recruitment_user_name || '').trim();
    if (fromMeeting) return fromMeeting;
    const leadName = String(meeting?.lead?.name || '').trim();
    const match = leadName.match(/^Job Interview with \((.+)\)$/i);
    if (match?.[1]) return match[1];
    return 'Candidate';
  };

  /** Attendees label for staff / recruitment calendar rows. */
  const getStaffOrRecruitmentAttendeesLabel = (meeting: any): string => {
    const manager = String(meeting?.meeting_manager || '').trim();
    if (manager && manager !== '--' && manager !== '---') return manager;
    const attendees = Array.isArray(meeting?.attendees)
      ? meeting.attendees.map((a: unknown) => String(a || '').trim()).filter(Boolean)
      : [];
    if (attendees.length > 0) return formatMeetingAttendeesDisplay(attendees);
    if (meeting?.calendar_type === 'recruitment') {
      const candidate = getRecruitmentMeetingCandidateName(meeting);
      if (candidate && candidate !== 'Candidate') return candidate;
    }
    return 'No attendees';
  };

  const renderRecruitmentMeetingLeadLabel = (meeting: any) => {
    const name = getRecruitmentMeetingCandidateName(meeting);
    return (
      <div className="flex flex-col min-w-0">
        <span className="text-black text-sm sm:text-base font-bold break-words line-clamp-2">
          Job Interview with ({name})
        </span>
      </div>
    );
  };

  const copyTextToClipboard = async (text: string) => {
    if (!text) return false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through
    }
    try {
      // Fallback for older browsers / restricted contexts
      const el = document.createElement('textarea');
      el.value = text;
      el.setAttribute('readonly', '');
      el.style.position = 'fixed';
      el.style.left = '-9999px';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(el);
      return ok;
    } catch {
      return false;
    }
  };

  const getMeetingJoinUrl = (meeting: any) => {
    const locationName = getMeetingLocationName(meeting?.meeting_location || meeting?.location);
    const defaultLink = meetingLocationLinks[locationName] || '';

    // Prefer Graph's actual onlineMeeting.joinUrl/joinWebUrl. Never open an
    // Outlook calendar-item webLink: that URL requires mailbox authentication
    // and commonly causes repeated Microsoft sign-in prompts.
    const graphJoinUrl = extractTeamsJoinUrlFromGraphPayload(meeting);
    if (graphJoinUrl) return graphJoinUrl;

    const teamsUrl = normalizeMeetingJoinLink(
      meeting?.teams_meeting_url || meeting?.teams_join_url || meeting?.link,
    );
    if (teamsUrl) return teamsUrl;

    const customUrl = normalizeMeetingJoinLink(meeting?.custom_link);
    if (customUrl) return customUrl;

    return normalizeMeetingJoinLink(defaultLink);
  };

  const renderStaffMeetingLeadLabel = (meeting: any, lead: any) => {
    const displayText = String(lead?.name || meeting?.meeting_subject || meeting?.name || '').trim() || '—';
    const linkedLead = resolveStaffMeetingLinkedLead(meeting);
    if (!linkedLead?.lead_number) {
      return (
        <span className="text-black text-sm sm:text-base break-words line-clamp-2">{displayText}</span>
      );
    }

    const leadNumber = String(linkedLead.lead_number);
    const hashToken = `[#${leadNumber}]`;
    const stopNav = (e: React.MouseEvent) => e.stopPropagation();
    const linkClass = 'hover:opacity-80 font-semibold';
    const linkStyle = { color: '#3b28c7' };

    if (displayText.includes(hashToken)) {
      const rest = displayText.slice(displayText.indexOf(hashToken) + hashToken.length);
      return (
        <span className="text-black text-sm sm:text-base break-words line-clamp-2">
          <Link
            to={buildClientRoute(linkedLead)}
            className={linkClass}
            style={linkStyle}
            onClick={stopNav}
            title={`Open client ${leadNumber}`}
          >
            {hashToken}
          </Link>
          {rest}
        </span>
      );
    }

    return (
      <div className="flex flex-col min-w-0">
        <span className="text-black text-sm sm:text-base break-words line-clamp-2">{displayText}</span>
        <Link
          to={buildClientRoute(linkedLead)}
          className={`text-xs sm:text-sm ${linkClass}`}
          style={linkStyle}
          onClick={stopNav}
          title={`Open client ${leadNumber}`}
        >
          ({leadNumber})
        </Link>
      </div>
    );
  };

  // Handle row selection (for action menu)
  const handleRowSelect = (meetingId: string | number) => {
    setSelectedRowId(meetingId);
    setShowActionMenu(true);
    const meeting = meetings.find(m => m.id === meetingId) || filteredMeetings.find(m => m.id === meetingId);
    if (meeting && meeting.lead) {
      setSelectedLeadForActions(meeting.lead);
    }
  };

  useEffect(() => {
    if (!selectedRowId || !selectedLeadForActions) {
      setLeadActionPanel(null);
      setLeadActionPanelLoading(false);
      return;
    }

    let cancelled = false;
    setLeadActionPanelLoading(true);
    fetchLeadActionPanelData(selectedLeadForActions)
      .then((data) => {
        if (!cancelled) {
          setLeadActionPanel(data);
          setLeadActionPanelLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLeadActionPanel({
            counts: { calls: 0, emails: 0, whatsapp: 0, documents: 0 },
            recent: { calls: [], emails: [], whatsapp: [] },
          });
          setLeadActionPanelLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedRowId, selectedLeadForActions]);

  // Action handlers
  const handleCall = (lead: any) => {
    const phoneNumber = lead.phone || lead.mobile;
    if (phoneNumber) {
      window.open(`tel:${phoneNumber}`, '_self');
    } else {
      toast.error('No phone number available for this lead');
    }
  };

  const handleViewClient = (lead: any, event?: React.MouseEvent) => {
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

  const handleEmail = (lead: any, meeting: any) => {
    handleEmailClick(lead, meeting);
  };

  const handleWhatsApp = (lead: any, meeting: any) => {
    handleWhatsAppClick(lead, meeting);
  };

  const handleTimeline = (lead: any) => {
    const baseUrl = buildClientRoute(lead);
    // Add tab parameter if baseUrl already has query params, otherwise use &
    const separator = baseUrl.includes('?') ? '&' : '?';
    navigate(`${baseUrl}${separator}tab=interactions`);
  };

  const handleEditLead = (lead: any) => {
    const baseUrl = buildClientRoute(lead);
    // Add tab parameter if baseUrl already has query params, otherwise use &
    const separator = baseUrl.includes('?') ? '&' : '?';
    navigate(`${baseUrl}${separator}tab=info`);
  };

  const handleDocuments = (lead: any, meeting: any) => {
    setSelectedMeeting(meeting);
    setIsDocumentModalOpen(true);
  };

  const openStaffMeetingDocuments = (meeting: any, dbMeetingId: number | null) => {
    const ctx = resolveStaffMeetingDocumentsContext(meeting, dbMeetingId);
    if (!ctx) {
      toast.error('Save this meeting first before uploading documents.');
      return;
    }
    setStaffMeetingDocsContext(ctx);
    setIsStaffMeetingDocumentModalOpen(true);
  };

  // Helper function to handle Email button click
  const handleEmailClick = (lead: any, meeting: any) => {
    // Format lead as client object for SchedulerEmailThreadModal
    // For new leads: id is UUID string, for legacy: id is number
    const isLegacy = lead.lead_type === 'legacy' ||
      (typeof lead.id === 'string' && lead.id.startsWith('legacy_')) ||
      (meeting.legacy_lead_id && !meeting.client_id);

    let clientId: string;
    if (isLegacy) {
      // For legacy leads, use the numeric ID (remove 'legacy_' prefix if present)
      const legacyId = typeof lead.id === 'string' && lead.id.startsWith('legacy_')
        ? lead.id.replace('legacy_', '')
        : (meeting.legacy_lead_id || lead.id || '').toString();
      clientId = legacyId;
    } else {
      // For new leads, use the UUID
      clientId = lead.id || meeting.client_id || '';
    }

    const client = {
      id: clientId,
      name: lead.name || '',
      lead_number: lead.lead_number || (isLegacy ? clientId : ''),
      email: lead.email || '',
      lead_type: isLegacy ? 'legacy' : 'new',
      topic: lead.topic || '',
      user_internal_id: lead.user_internal_id || null
    };
    setSelectedClientForEmail(client);
    setIsEmailModalOpen(true);
  };

  // Helper function to handle WhatsApp button click
  const handleWhatsAppClick = (lead: any, meeting: any) => {
    // Format lead as client object for SchedulerWhatsAppModal
    // For new leads: id is UUID string, for legacy: id is number
    const isLegacy = lead.lead_type === 'legacy' ||
      (typeof lead.id === 'string' && lead.id.startsWith('legacy_')) ||
      (meeting.legacy_lead_id && !meeting.client_id);

    let clientId: string;
    if (isLegacy) {
      // For legacy leads, use the numeric ID (remove 'legacy_' prefix if present)
      const legacyId = typeof lead.id === 'string' && lead.id.startsWith('legacy_')
        ? lead.id.replace('legacy_', '')
        : (meeting.legacy_lead_id || lead.id || '').toString();
      clientId = legacyId;
    } else {
      // For new leads, use the UUID
      clientId = lead.id || meeting.client_id || '';
    }

    const client = {
      id: clientId,
      name: lead.name || '',
      lead_number: lead.lead_number || (isLegacy ? clientId : ''),
      phone: lead.phone || '',
      mobile: lead.mobile || '',
      lead_type: isLegacy ? 'legacy' : 'new'
    };
    setSelectedClientForWhatsApp(client);
    setIsWhatsAppOpen(true);
  };



  // Assign Staff Modal Functions
  const fetchAssignStaffData = async () => {
    setAssignStaffLoading(true);
    try {
      // Get date range: 7 days ago to 30 days in the future
      const today = new Date().toISOString().split('T')[0];
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

      // Initialize modal date to today if not set
      if (!modalSelectedDate) {
        setModalSelectedDate(today);
      }

      // Step 1: Fetch only basic meeting data from meetings table (no joins)
      // Only select minimal fields that definitely exist - we'll get the rest from leads/leads_lead tables
      const { data: meetingsData, error: meetingsError } = await supabase
        .from('meetings')
        .select(`
          id, created_at, meeting_date, meeting_time, meeting_manager, helper, meeting_location, 
          teams_meeting_url, custom_link, custom_address, meeting_brief, status, client_id, legacy_lead_id
        `)
        .gte('meeting_date', sevenDaysAgo)
        .lte('meeting_date', thirtyDaysFromNow)
        .or('status.is.null,status.neq.canceled')
        .order('meeting_date', { ascending: true })
        .order('meeting_time', { ascending: true })
        .limit(500);

      if (meetingsError) {
        if (meetingsError.code === '57014' || meetingsError.message?.includes('timeout')) {
          console.warn('Meetings query timeout');
          toast.error('Loading meetings timed out. Please try again.');
          setAssignStaffLoading(false);
          return;
        }
        throw meetingsError;
      }

      // Step 2: Fetch additional lead data separately (both new and legacy) based on IDs we just fetched
      const clientIds = (meetingsData || [])
        .map(m => m.client_id)
        .filter(id => !!id) as string[];
      const legacyLeadIds = (meetingsData || [])
        .map(m => m.legacy_lead_id)
        .filter(id => !!id) as (string | number)[];

      const uniqueClientIds = Array.from(new Set(clientIds));
      const uniqueLegacyLeadIds = Array.from(new Set(legacyLeadIds));

      const leadsMap: Record<string, any> = {};
      if (uniqueClientIds.length > 0) {
        const { data: leadsData, error: leadsError } = await supabase
          .from('leads')
          .select(`
            id, name, lead_number, stage, manager, helper, meeting_manager_id, meeting_lawyer_id, scheduler, category, category_id, balance, balance_currency, 
            expert, probability, phone, email, language, language_id, number_of_applicants_meeting, eligibility_status,
            currency_id,
            accounting_currencies!leads_currency_id_fkey (
              id,
              name,
              iso_code
            ),
            misc_category!fk_leads_category_id ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
            misc_leadsource!fk_leads_source_id ( id, name ),
            misc_language!fk_leads_language_id ( id, name )
          `)
          .in('id', uniqueClientIds)
          .is('unactivated_at', null) // Filter out inactive leads
          .neq('stage', 91) // Filter out stage 91 (inactive/dropped leads)
          .limit(500);

        if (leadsError) {
          console.error('Error fetching leads:', leadsError);
        } else if (leadsData) {
          leadsData.forEach((lead: any) => {
            const currencyRecord = lead.accounting_currencies
              ? (Array.isArray(lead.accounting_currencies) ? lead.accounting_currencies[0] : lead.accounting_currencies)
              : null;
            if (currencyRecord) {
              lead.balance_currency = (currencyRecord.name || currencyRecord.iso_code || '₪').trim() || '₪';
            } else {
              lead.balance_currency = lead.balance_currency || '₪';
            }

            lead.category = getCategoryDisplayFromJoin(lead) ?? getCategoryName(lead.category_id, lead.category) ?? lead.category;
            lead.language = getLanguageDisplayFromJoin(lead) ?? lead.language;
            leadsMap[lead.id] = lead;
          });
        }
      }

      const legacyLeadsMap: Record<string, any> = {};
      if (uniqueLegacyLeadIds.length > 0) {
        const { data: legacyLeadsData, error: legacyLeadsError } = await supabase
          .from('leads_lead')
          .select(`
            id, name, lead_number, stage, meeting_manager_id, meeting_lawyer_id, meeting_scheduler_id, category, category_id, 
            total, total_base, currency_id, meeting_total_currency_id, probability, phone, email, mobile, topic, language_id,
            accounting_currencies!leads_lead_currency_id_fkey (
              id,
              name,
              iso_code
            ),
            misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
            misc_leadsource!leads_lead_source_id_fkey ( id, name ),
            misc_language!leads_lead_language_id_fkey ( id, name )
          `)
          .in('id', uniqueLegacyLeadIds)
          .or('status.eq.0,status.is.null') // Filter out inactive leads
          .neq('stage', 91) // Filter out stage 91 (inactive/dropped leads)
          .limit(500);

        if (legacyLeadsError) {
          console.error('Error fetching legacy leads:', legacyLeadsError);
        } else if (legacyLeadsData) {
          legacyLeadsData.forEach((legacyLead: any) => {
            // Extract currency data from joined table and convert to symbol
            const currencyRecord = legacyLead.accounting_currencies
              ? (Array.isArray(legacyLead.accounting_currencies) ? legacyLead.accounting_currencies[0] : legacyLead.accounting_currencies)
              : null;

            if (currencyRecord) {
              // Convert iso_code to symbol
              const currencySymbol = (() => {
                if (currencyRecord.iso_code) {
                  const isoCode = currencyRecord.iso_code.toUpperCase();
                  if (isoCode === 'ILS' || isoCode === 'NIS') return '₪';
                  if (isoCode === 'USD') return '$';
                  if (isoCode === 'EUR') return '€';
                  if (isoCode === 'GBP') return '£';
                  if (isoCode === 'CAD') return 'C$';
                  if (isoCode === 'AUD') return 'A$';
                  if (isoCode === 'JPY') return '¥';
                  return currencyRecord.name || isoCode || '₪';
                }
                if (legacyLead.currency_id) {
                  const currencyId = Number(legacyLead.currency_id);
                  switch (currencyId) {
                    case 1: return '₪'; break;
                    case 2: return '€'; break;
                    case 3: return '$'; break;
                    case 4: return '£'; break;
                    default: return '₪';
                  }
                }
                return '₪';
              })();
              legacyLead.balance_currency = currencySymbol;
            } else if (legacyLead.currency_id) {
              const currencyId = Number(legacyLead.currency_id);
              switch (currencyId) {
                case 1: legacyLead.balance_currency = '₪'; break;
                case 2: legacyLead.balance_currency = '€'; break;
                case 3: legacyLead.balance_currency = '$'; break;
                case 4: legacyLead.balance_currency = '£'; break;
                default: legacyLead.balance_currency = '₪';
              }
            } else {
              legacyLead.balance_currency = '₪';
            }

            legacyLead.category = getCategoryDisplayFromJoin(legacyLead) ?? getCategoryName(legacyLead.category_id, legacyLead.category) ?? legacyLead.category;
            legacyLead.language = getLanguageDisplayFromJoin(legacyLead) ?? legacyLead.language;
            legacyLeadsMap[String(legacyLead.id)] = legacyLead;
          });
        }
      }

      // Step 2.5: Fetch legacy leads that have meetings directly in leads_lead table (not in meetings table)
      // Get IDs of legacy leads that are already in meetings table to exclude them
      const existingLegacyLeadIds = new Set(uniqueLegacyLeadIds.map(id => String(id)));

      let directLegacyMeetings: any[] = [];
      const { data: directLegacyMeetingsData, error: directLegacyError } = await supabase
        .from('leads_lead')
        .select(`
          id, name, meeting_date, meeting_time, lead_number, category, category_id, stage, 
          meeting_manager_id, meeting_lawyer_id, meeting_scheduler_id, total, total_base, currency_id, meeting_total_currency_id, 
          expert_id, probability, phone, email, mobile, meeting_location_id, expert_examination, topic, language_id,
          accounting_currencies!leads_lead_currency_id_fkey (
            id,
            name,
            iso_code
          ),
          misc_category!leads_lead_category_id_fkey ( id, name, parent_id, misc_maincategory!parent_id ( id, name ) ),
          misc_leadsource!leads_lead_source_id_fkey ( id, name ),
          misc_language!leads_lead_language_id_fkey ( id, name )
        `)
        .gte('meeting_date', sevenDaysAgo)
        .lte('meeting_date', thirtyDaysFromNow)
        .not('meeting_date', 'is', null)
        .not('name', 'is', null)
        .or('status.eq.0,status.is.null') // Filter out inactive leads
        .neq('stage', 91) // Filter out stage 91 (inactive/dropped leads)
        .limit(500);

      // Process direct legacy meetings and convert currency to symbols
      if (directLegacyMeetingsData && directLegacyMeetingsData.length > 0) {
        directLegacyMeetingsData.forEach((legacyLead: any) => {
          // Extract currency data from joined table and convert to symbol
          const currencyRecord = legacyLead.accounting_currencies
            ? (Array.isArray(legacyLead.accounting_currencies) ? legacyLead.accounting_currencies[0] : legacyLead.accounting_currencies)
            : null;

          if (currencyRecord) {
            // Convert iso_code to symbol
            const currencySymbol = (() => {
              if (currencyRecord.iso_code) {
                const isoCode = currencyRecord.iso_code.toUpperCase();
                if (isoCode === 'ILS' || isoCode === 'NIS') return '₪';
                if (isoCode === 'USD') return '$';
                if (isoCode === 'EUR') return '€';
                if (isoCode === 'GBP') return '£';
                if (isoCode === 'CAD') return 'C$';
                if (isoCode === 'AUD') return 'A$';
                if (isoCode === 'JPY') return '¥';
                return currencyRecord.name || isoCode || '₪';
              }
              if (legacyLead.currency_id) {
                const currencyId = Number(legacyLead.currency_id);
                switch (currencyId) {
                  case 1: return '₪'; break;
                  case 2: return '€'; break;
                  case 3: return '$'; break;
                  case 4: return '£'; break;
                  default: return '₪';
                }
              }
              return '₪';
            })();
            legacyLead.balance_currency = currencySymbol;
          } else if (legacyLead.currency_id) {
            const currencyId = Number(legacyLead.currency_id);
            switch (currencyId) {
              case 1: legacyLead.balance_currency = '₪'; break;
              case 2: legacyLead.balance_currency = '€'; break;
              case 3: legacyLead.balance_currency = '$'; break;
              case 4: legacyLead.balance_currency = '£'; break;
              default: legacyLead.balance_currency = '₪';
            }
          } else {
            legacyLead.balance_currency = '₪';
          }
        });
      }

      if (directLegacyError) {
        console.error('Error fetching direct legacy meetings:', directLegacyError);
        // Continue without direct legacy meetings if there's an error
      } else {
        // Filter out legacy leads that already have entries in meetings table
        directLegacyMeetings = (directLegacyMeetingsData || []).filter((legacyLead: any) => {
          return !existingLegacyLeadIds.has(String(legacyLead.id));
        });
      }

      // Process direct legacy meetings into meeting format
      const processedDirectLegacyMeetings = (directLegacyMeetings || []).map((legacyLead: any) => {
        const meeting = {
          id: `legacy_${legacyLead.id}`,
          created_at: legacyLead.meeting_date || new Date().toISOString(),
          meeting_date: legacyLead.meeting_date,
          meeting_time: legacyLead.meeting_time || '09:00',
          meeting_manager: getEmployeeDisplayName(legacyLead.meeting_manager_id),
          helper: getEmployeeDisplayName(legacyLead.meeting_lawyer_id),
          scheduler: getEmployeeDisplayName(legacyLead.meeting_scheduler_id),
          meeting_location: getLegacyMeetingLocation(legacyLead.meeting_location_id) || 'Teams',
          meeting_location_id: legacyLead.meeting_location_id,
          teams_meeting_url: null,
          custom_link: null,
          custom_address: null,
          meeting_brief: null,
          status: null,
          client_id: null,
          legacy_lead_id: legacyLead.id,
          lead: {
            id: `legacy_${legacyLead.id}`,
            lead_number: legacyLead.lead_number || legacyLead.id?.toString() || 'Unknown',
            name: legacyLead.name || '', // Ensure name is set, empty string if missing
            stage: legacyLead.stage || null, // Ensure stage is preserved
            email: legacyLead.email || '',
            phone: legacyLead.phone || '',
            mobile: legacyLead.mobile || '',
            topic: legacyLead.topic || '',
            manager: getEmployeeDisplayName(legacyLead.meeting_manager_id),
            helper: getEmployeeDisplayName(legacyLead.meeting_lawyer_id),
            scheduler: getEmployeeDisplayName(legacyLead.meeting_scheduler_id),
            scheduler_id: legacyLead.meeting_scheduler_id,
            // Store total_base and total for balance logic
            total_base: legacyLead.total_base ?? null,
            total: legacyLead.total ?? null,
            currency_id: legacyLead.currency_id ?? null,
            // Calculate balance based on currency_id (same logic as Clients.tsx)
            balance: (() => {
              const currencyId = legacyLead.currency_id;
              let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
              if (!numericCurrencyId || isNaN(numericCurrencyId)) {
                numericCurrencyId = 1; // Default to NIS
              }
              if (numericCurrencyId === 1) {
                return legacyLead.total_base ?? null;
              } else {
                return legacyLead.total ?? null;
              }
            })(),
            // balance_currency is already set to a symbol (₪, $, €, £, etc.) from the JOIN processing above
            // Use it directly (same as Clients.tsx balance badge which uses selectedClient.balance_currency)
            balance_currency: legacyLead.balance_currency || '₪',
            expert: getEmployeeDisplayName(legacyLead.expert_id),
            expert_examination: legacyLead.expert_examination || '',
            probability: parseFloat(legacyLead.probability || '0'),
            category_id: legacyLead.category_id || null,
            category: getCategoryDisplayFromJoin(legacyLead) ?? getCategoryName(legacyLead.category_id, legacyLead.category) ?? legacyLead.category ?? 'Unassigned',
            language: getLanguageDisplayFromJoin(legacyLead) ?? 'N/A',
            lead_type: 'legacy' as const
          }
        };
        return meeting;
      });

      // Step 3: Process meetings and attach lead data from the separately fetched map
      const processedMeetings = (meetingsData || [])
        .filter(meeting => {
          // Filter out meetings with invalid or null dates
          if (!meeting.meeting_date) {
            return false;
          }

          // Validate date format
          const date = new Date(meeting.meeting_date);
          if (isNaN(date.getTime())) {
            return false;
          }

          return true;
        })
        .map(meeting => {
          // Get lead data from the separately fetched map
          let leadData = null;

          if (meeting.client_id && leadsMap[meeting.client_id]) {
            // Use new lead data from the map (category and language already set from join)
            const lead = leadsMap[meeting.client_id];
            const language = lead.language || 'N/A';

            const manager = resolveNewLeadRoleDisplay(lead.manager, lead.meeting_manager_id);
            const helper = resolveNewLeadRoleDisplay(lead.helper, lead.meeting_lawyer_id);

            let scheduler = lead.scheduler || '--';
            if (scheduler && scheduler !== '--') {
              if (typeof scheduler === 'number' || (typeof scheduler === 'string' && !isNaN(Number(scheduler)))) {
                scheduler = getEmployeeDisplayName(scheduler) || '--';
              }
            }

            let expert = lead.expert || '--';
            if (expert && expert !== '--') {
              if (typeof expert === 'number' || (typeof expert === 'string' && !isNaN(Number(expert)))) {
                expert = getEmployeeDisplayName(expert) || '--';
              }
            }

            leadData = {
              ...lead,
              lead_type: 'new',
              manager,
              helper,
              manager_id: lead.manager ?? lead.meeting_manager_id ?? null,
              helper_id: lead.helper ?? lead.meeting_lawyer_id ?? null,
              scheduler,
              expert,
              language: language
            };
          } else if (meeting.legacy_lead_id && legacyLeadsMap[String(meeting.legacy_lead_id)]) {
            const legacyLead = legacyLeadsMap[String(meeting.legacy_lead_id)];
            // category and language already set from join when building legacyLeadsMap

            leadData = {
              ...legacyLead,
              lead_type: 'legacy',
              manager: getEmployeeDisplayName(legacyLead.meeting_manager_id),
              helper: getEmployeeDisplayName(legacyLead.meeting_lawyer_id),
              scheduler: getEmployeeDisplayName(legacyLead.meeting_scheduler_id),
              expert: getEmployeeDisplayName(legacyLead.expert_id),
              balance: legacyLead.total,
              balance_currency: legacyLead.balance_currency || legacyLead.meeting_total_currency_id,
              language: legacyLead.language || 'N/A',
              phone: legacyLead.phone || legacyLead.mobile || '',
              lead_number: legacyLead.lead_number || legacyLead.id?.toString()
            };
          }

          // Meeting row fields first; fall back to lead role (RolesTab / leads.manager)
          let meetingManager = meeting.meeting_manager || leadData?.manager || '--';
          if (meetingManager && meetingManager !== '--') {
            if (typeof meetingManager === 'number' || (typeof meetingManager === 'string' && !isNaN(Number(meetingManager)))) {
              meetingManager = getEmployeeDisplayName(meetingManager) || '--';
            }
          }

          let meetingHelper = meeting.helper || leadData?.helper || '--';
          if (meetingHelper && meetingHelper !== '--') {
            if (typeof meetingHelper === 'number' || (typeof meetingHelper === 'string' && !isNaN(Number(meetingHelper)))) {
              meetingHelper = getEmployeeDisplayName(meetingHelper) || '--';
            }
          }

          // Convert scheduler from leadData to meeting object for filtering (works for both new and legacy leads)
          // Get scheduler from leadData (which is set for both new and legacy leads) or from meeting if it exists
          const schedulerFromLead = leadData?.scheduler;
          const schedulerFromMeeting = (meeting as any).scheduler;
          let meetingScheduler = schedulerFromLead || schedulerFromMeeting || '--';
          if (meetingScheduler && meetingScheduler !== '--') {
            // If it's already a display name (string that's not a number), use it as is
            // If it's a number/ID, convert it to display name
            if (typeof meetingScheduler === 'number' || (typeof meetingScheduler === 'string' && !isNaN(Number(meetingScheduler)))) {
              meetingScheduler = getEmployeeDisplayName(meetingScheduler) || '--';
            }
          }

          return {
            ...meeting,
            meeting_manager: meetingManager,
            helper: meetingHelper,
            scheduler: meetingScheduler,
            lead: leadData
          };
        });

      // Combine regular meetings with direct legacy meetings
      const allMeetings = [...processedMeetings, ...processedDirectLegacyMeetings];

      // Step 4: Fetch available staff from tenants_employee table
      const { data: staffData, error: staffError } = await supabase
        .from('tenants_employee')
        .select('display_name')
        .not('display_name', 'is', null)
        .order('display_name')
        .limit(200);

      if (staffError) {
        console.error('Error fetching staff:', staffError);
        // Continue with empty staff list rather than failing
      }

      const uniqueStaffNames = staffData?.map(employee => employee.display_name).filter(Boolean) || [];


      console.log('🔍 [fetchAssignStaffData] ⭐ Setting assignStaffMeetings:', allMeetings.length, 'meetings');
      console.log('🔍 [fetchAssignStaffData] ⭐ Setting availableStaff:', uniqueStaffNames.length, 'staff members');
      setAssignStaffMeetings(allMeetings);
      setAvailableStaff(uniqueStaffNames);
    } catch (error: any) {
      console.error('Error fetching assign staff data:', error);

      // Handle timeout errors specifically
      if (error?.code === '57014' || error?.message?.includes('timeout')) {
        toast.error('Request timed out. Please try again.');
      } else {
        toast.error('Failed to load meetings data. Please try again.');
      }
    } finally {
      setAssignStaffLoading(false);
    }
  };

  // Fetch employee availability data
  const fetchMeetingLocations = async () => {
    try {
      // Column name differs across environments: is_physical_location vs is_phisical_location
      let locationsData: any[] | null = null;
      {
        const res = await queryTenantsMeetingLocations(
          (select) => supabase.from('tenants_meetinglocation').select(select),
          'id, name, default_link, zoom_passcode, is_physical_location',
        );
        if (!res.error) {
          locationsData = res.data as any[];
        } else {
          const err: any = res.error;
          const msg = String(err?.message || '');
          // fallback: older env column typo or missing address column
          if (err?.code === '42703' && msg.includes('is_physical_location')) {
            const fallback = await queryTenantsMeetingLocations(
              (select) => supabase.from('tenants_meetinglocation').select(select),
              'id, name, default_link, zoom_passcode, is_phisical_location',
            );
            if (!fallback.error) {
              locationsData = fallback.data as any[];
            } else {
              throw fallback.error;
            }
          } else {
            throw res.error;
          }
        }
      }

      const locationsMap: { [locationId: number]: string } = {};
      const linksMap: { [locationName: string]: string } = {};
      const nameToIdMap: { [locationName: string]: number } = {};
      const physicalMap: { [locationId: number]: boolean } = {};
      locationsData?.forEach(location => {
        locationsMap[location.id] = location.name;
        physicalMap[location.id] =
          (location as any).is_physical_location === true || (location as any).is_phisical_location === true;
        if (location.name) {
          nameToIdMap[location.name] = location.id;
          const joinLink = resolveMeetingLocationJoinLink(location);
          if (joinLink) {
            linksMap[location.name] = joinLink;
          }
        }
      });

      calendarMeetingLocationCache = {
        locations: locationsMap,
        links: linksMap,
        nameToId: nameToIdMap,
        physical: physicalMap,
      };
      setMeetingLocations(locationsMap);
      setMeetingLocationLinks(linksMap);
      setMeetingLocationNameToId(nameToIdMap);
      setMeetingLocationIsPhysical(physicalMap);
    } catch (error) {
      console.error('Error fetching meeting locations:', error);
    }
  };

  const fetchMeetingCountsAndPreviousManagers = async () => {
    try {
      // Reduce date range to 3 months to prevent timeout
      const threeMonthsAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      const thirtyDaysFromNow = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

      // Add timeout to prevent hanging
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Meeting counts query timeout')), 5000)
      );

      const queryPromise = (async () => {
        // Get all meetings for the date range to calculate counts and previous managers
        const { data: allMeetings, error } = await supabase
          .from('meetings')
          .select(`
            id, client_id, meeting_date, meeting_manager,
            lead:leads!client_id(id, lead_number),
            legacy_lead:leads_lead!legacy_lead_id(id, lead_number)
          `)
          .gte('meeting_date', threeMonthsAgo)
          .lte('meeting_date', thirtyDaysFromNow)
          .order('meeting_date', { ascending: true })
          .order('meeting_time', { ascending: true });

        if (error) throw error;

        // Also get legacy meetings from leads_lead table
        const { data: legacyMeetings, error: legacyError } = await supabase
          .from('leads_lead')
          .select('id, meeting_date, meeting_manager_id')
          .not('meeting_date', 'is', null)
          .gte('meeting_date', threeMonthsAgo)
          .lte('meeting_date', thirtyDaysFromNow)
          .or('status.eq.0,status.is.null') // Filter out inactive leads
          .neq('stage', 91) // Filter out stage 91 (inactive/dropped leads)
          .order('meeting_date', { ascending: true })
          .order('meeting_time', { ascending: true });

        if (legacyError) throw legacyError;

        return { allMeetings, legacyMeetings };
      })();

      const { allMeetings, legacyMeetings } = await Promise.race([queryPromise, timeoutPromise]) as any;

      // Combine all meetings for counting
      const allMeetingsCombined = [
        ...(allMeetings || []).map((m: any) => ({
          id: m.id,
          client_id: m.client_id || (m.legacy_lead as any)?.id || (m.lead as any)?.id,
          meeting_date: m.meeting_date,
          meeting_manager: m.meeting_manager
        })),
        ...(legacyMeetings || []).map((m: any) => ({
          id: `legacy_${m.id}`,
          client_id: m.id,
          meeting_date: m.meeting_date,
          meeting_manager: m.meeting_manager_id
        }))
      ].sort((a, b) => {
        const dateA = new Date(a.meeting_date);
        const dateB = new Date(b.meeting_date);
        return dateA.getTime() - dateB.getTime();
      });

      // Calculate meeting counts per client
      const counts: { [clientId: string]: number } = {};
      const prevManagers: { [meetingId: number]: string } = {};

      allMeetingsCombined.forEach((meeting, index) => {
        const clientId = meeting.client_id;
        if (clientId) {
          counts[clientId] = (counts[clientId] || 0) + 1;

          // Find previous meeting for the same client
          const previousMeeting = allMeetingsCombined
            .slice(0, index)
            .reverse()
            .find(m => m.client_id === clientId);

          if (previousMeeting && previousMeeting.meeting_manager) {
            prevManagers[meeting.id] = previousMeeting.meeting_manager;
          }
        }
      });


      setMeetingCounts(counts);
      setPreviousManagers(prevManagers);
    } catch (error) {
      console.error('Error fetching meeting counts and previous managers:', error);
    }
  };

  const fetchEmployeeAvailability = async () => {
    try {
      const { data: employeesData, error } = await supabase
        .from('tenants_employee')
        .select(`
          id, 
          display_name, 
          unavailable_times, 
          unavailable_ranges,
          bonuses_role,
          department_id,
          photo_url,
          photo,
          tenant_departement!department_id(id, name)
        `)
        .not('unavailable_times', 'is', null);

      if (error) throw error;

      const availabilityMap: { [key: string]: any[] } = {};
      const unavailableMap: { [key: string]: any[] } = {};

      employeesData?.forEach(employee => {
        const departmentName = (employee.tenant_departement as any)?.name || 'N/A';
        const role = getRoleDisplayName(employee.bonuses_role);

        // Process unavailable times (existing functionality)
        if (employee.unavailable_times && Array.isArray(employee.unavailable_times)) {
          employee.unavailable_times.forEach((unavailableTime: any) => {
            const date = unavailableTime.date;
            if (!availabilityMap[date]) {
              availabilityMap[date] = [];
            }
            if (!unavailableMap[date]) {
              unavailableMap[date] = [];
            }

            const timeEntry = {
              employeeId: employee.id,
              employeeName: employee.display_name,
              role: role,
              department: departmentName,
              photo_url: employee.photo_url || null,
              photo: employee.photo || null,
              time: `${unavailableTime.startTime} - ${unavailableTime.endTime}`,
              ...unavailableTime
            };

            availabilityMap[date].push(timeEntry);
            unavailableMap[date].push(timeEntry);
          });
        }

        // Process unavailable ranges (new functionality)
        if (employee.unavailable_ranges && Array.isArray(employee.unavailable_ranges)) {
          employee.unavailable_ranges.forEach((range: any) => {
            const startDate = new Date(range.startDate);
            const endDate = new Date(range.endDate);

            // Generate all dates in the range
            const currentDate = new Date(startDate);
            while (currentDate <= endDate) {
              const dateString = currentDate.toISOString().split('T')[0];

              if (!availabilityMap[dateString]) {
                availabilityMap[dateString] = [];
              }
              if (!unavailableMap[dateString]) {
                unavailableMap[dateString] = [];
              }

              const startDateFormatted = new Date(range.startDate).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: '2-digit'
              });
              const endDateFormatted = new Date(range.endDate).toLocaleDateString('en-GB', {
                day: '2-digit',
                month: '2-digit'
              });

              // Add range as all-day unavailable
              const rangeUnavailable = {
                employeeId: employee.id,
                employeeName: employee.display_name,
                role: role,
                department: departmentName,
                photo_url: employee.photo_url || null,
                photo: employee.photo || null,
                date: `${startDateFormatted} to ${endDateFormatted}`,
                startTime: 'All Day',
                endTime: 'All Day',
                time: 'All Day',
                reason: range.reason,
                isRange: true,
                rangeId: range.id
              };

              availabilityMap[dateString].push(rangeUnavailable);
              unavailableMap[dateString].push(rangeUnavailable);

              // Move to next day
              currentDate.setDate(currentDate.getDate() + 1);
            }
          });
        }
      });

      setEmployeeAvailability(availabilityMap);
      setUnavailableEmployees(unavailableMap);

    } catch (error) {
      console.error('Error fetching employee availability:', error);
    }
  };

  // Get available staff for a specific date and time
  const getAvailableStaffForDateTime = (date: string, time: string) => {
    const unavailableForDate = unavailableEmployees[date] || [];
    const meetingTime = time;

    return availableStaff.filter(staff => {
      // Check if staff is unavailable at this time
      const isUnavailable = unavailableForDate.some(unavailable => {
        if (unavailable.employeeName === staff) {
          const unavailableStart = unavailable.startTime;
          const unavailableEnd = unavailable.endTime;
          return meetingTime >= unavailableStart && meetingTime <= unavailableEnd;
        }
        return false;
      });

      return !isUnavailable;
    });
  };

  // Check if a staff member is unavailable at a specific date and time
  const isStaffUnavailable = (staffName: string, date: string, time: string) => {
    const unavailableForDate = unavailableEmployees[date] || [];
    const result = unavailableForDate.some(unavailable => {
      if (unavailable.employeeName === staffName) {
        // If it's a range (all-day unavailable), always return true
        if (unavailable.isRange || unavailable.startTime === 'All Day') {
          return true;
        }

        // For specific time slots, check time overlap
        const unavailableStart = unavailable.startTime;
        const unavailableEnd = unavailable.endTime;
        const isTimeConflict = time >= unavailableStart && time <= unavailableEnd;

        if (isTimeConflict) {
        }

        return isTimeConflict;
      }
      return false;
    });

    return result;
  };

  // Get unavailable info for a staff member at a specific date and time
  const isNotFirstMeeting = (meeting: any) => {
    // For legacy meetings, check if stage is 55
    if (typeof meeting.id === 'string' && meeting.id.startsWith('legacy_')) {
      const isLegacyStage55 = meeting.lead?.stage === 55;


      return isLegacyStage55;
    }

    // For regular meetings, use the meeting count logic if available
    const clientId = meeting.client_id || (meeting.legacy_lead as any)?.id || (meeting.lead as any)?.id;

    // If meeting counts are loaded, use them
    if (Object.keys(meetingCounts).length > 0) {
      const isNotFirst = clientId && meetingCounts[clientId] > 1;


      return isNotFirst;
    }

    // Fallback: If meeting counts are not loaded, use a simple heuristic
    // Show flame icon for meetings that are not today (likely past meetings)
    const today = new Date().toISOString().split('T')[0];
    const isPastMeeting = meeting.meeting_date && meeting.meeting_date < today;


    return isPastMeeting;
  };

  const getStaffUnavailableInfo = (staffName: string, date: string, time: string) => {
    const unavailableForDate = unavailableEmployees[date] || [];
    const unavailable = unavailableForDate.find(unavailable => {
      if (unavailable.employeeName === staffName) {
        // If it's a range (all-day unavailable), always return true
        if (unavailable.isRange || unavailable.startTime === 'All Day') {
          return true;
        }

        // For specific time slots, check time overlap
        const unavailableStart = unavailable.startTime;
        const unavailableEnd = unavailable.endTime;
        return time >= unavailableStart && time <= unavailableEnd;
      }
      return false;
    });

    return unavailable || null;
  };

  // Format time without seconds
  const formatTime = (timeString: string) => {
    if (!timeString) return 'No time';
    return timeString.slice(0, 5); // Remove seconds (HH:MM:SS -> HH:MM)
  };

  // Get currency symbol helper
  const getLegacyMeetingComplexity = (complexityNumber?: number) => {
    if (complexityNumber === 3) return 'Simple';
    if (complexityNumber === 5) return 'Complex';
    return 'Simple'; // Default to Simple if not specified
  };

  const getLegacyMeetingLocation = (locationId?: number | string) => {
    if (!locationId) {
      return 'N/A';
    }
    // Convert to number if it's a string
    const numericId = typeof locationId === 'string' ? parseInt(locationId, 10) : locationId;
    const location = meetingLocations[numericId];

    // Fallback mapping for common location IDs if meetingLocations is not loaded yet
    if (!location && numericId) {
      const fallbackMap: { [key: number]: string } = {
        1: 'TLV',
        2: 'JRSLM',
        3: 'Office Zoom 4',
        4: 'Office Zoom 6',
        5: 'Zoom - assign later',
        6: 'Zoom - indvidual',
        8: 'TLV with parking',
        9: 'Teams',
        10: 'WhatsApp Video',
        11: 'Phone call',
        12: 'Nirit Flaishman office',
        13: 'Facetime',
        15: 'Office Zoom 7',
        16: 'Google meet-2',
        17: 'Office Zoom 5',
        18: 'e-mail meeting',
        19: 'Office Zoom 1',
        21: 'Office Zoom 2',
        22: 'Office Zoom 3',
        23: 'Google meet-1',
        24: 'Google meet-3',
        25: 'Google meet-4',
        26: 'Google meet-5',
        27: 'Room Meeting 101',
        28: 'Room Meeting 102',
        29: 'Room Meeting 103'
      };
      return fallbackMap[numericId] || `Location ${numericId}`;
    }

    return location || 'N/A';
  };

  // New function to handle both legacy and new meeting locations
  const getMeetingLocationName = (location?: number | string) => {
    if (!location) {
      return 'N/A';
    }

    // If it's already a string name (like "Teams"), return it as is
    if (typeof location === 'string' && !location.match(/^\d+$/)) {
      return location;
    }

    // If it's a numeric ID (number or string that's all digits), map it
    const numericId = typeof location === 'string' ? parseInt(location, 10) : location;

    // First try the meetingLocations state
    const locationFromState = meetingLocations[numericId];
    if (locationFromState) {
      return locationFromState;
    }

    // Fallback mapping for common location IDs
    const fallbackMap: { [key: number]: string } = {
      1: 'TLV',
      2: 'JRSLM',
      3: 'Office Zoom 4',
      4: 'Office Zoom 6',
      5: 'Zoom - assign later',
      6: 'Zoom - indvidual',
      8: 'TLV with parking',
      9: 'Teams',
      10: 'WhatsApp Video',
      11: 'Phone call',
      12: 'Nirit Flaishman office',
      13: 'Facetime',
      15: 'Office Zoom 7',
      16: 'Google meet-2',
      17: 'Office Zoom 5',
      18: 'e-mail meeting',
      19: 'Office Zoom 1',
      21: 'Office Zoom 2',
      22: 'Office Zoom 3',
      23: 'Google meet-1',
      24: 'Google meet-3',
      25: 'Google meet-4',
      26: 'Google meet-5',
      27: 'Room Meeting 101',
      28: 'Room Meeting 102',
      29: 'Room Meeting 103'
    };

    return fallbackMap[numericId] || `Location ${numericId}`;
  };

  const getCalendarTypeBadgeStyles = (calendarType?: string) => {
    if (!calendarType) return null;
    if (calendarType === 'staff' || calendarType === 'recruitment') {
      return {
        label: 'IM',
        backgroundColor: '#FEF3C7', // amber-100
        textColor: '#92400E', // amber-800
        borderColor: '#F59E0B' // amber-500
      };
    }
    if (calendarType === 'active_client') {
      return {
        label: 'A',
        backgroundColor: '#ffffff',
        textColor: '#15803d',
        borderColor: '#15803d'
      };
    }
    return {
      label: 'P',
      backgroundColor: '#ffffff',
      textColor: '#1d4ed8',
      borderColor: '#1d4ed8'
    };
  };

  // Helper function to check if location is online/teams/zoom
  const isOnlineLocation = (location: string | undefined): boolean => {
    if (!location) return false;
    const locationLower = location.toLowerCase().trim();
    return locationLower === 'online' || locationLower === 'teams' || locationLower === 'zoom';
  };

  const getLegacyCarNumber = (meeting: any) => {
    // For legacy meetings, use meeting_car_no from the lead data
    if (typeof meeting.id === 'string' && meeting.id.startsWith('legacy_')) {
      return meeting.meeting_car_no || null;
    }
    // For regular meetings, use car_number
    return meeting.car_number || null;
  };

  const getCurrencySymbol = (currencyCode?: string) => {
    if (!currencyCode) return '₪';
    const symbols: { [key: string]: string } = {
      'ILS': '₪',
      'NIS': '₪',
      'USD': '$',
      'EUR': '€',
      'GBP': '£'
    };
    return symbols[currencyCode] || currencyCode;
  };

  // Handle dropdown positioning
  const handleDropdownOpen = (meetingId: string | number, type: 'manager' | 'helper', inputRef: HTMLInputElement) => {
    const rect = inputRef.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    const estimatedDropdownHeight = 200; // Approximate height of dropdown with max-h-32 (128px) + some padding

    // If there's not enough space below but enough space above, open upward
    const openUpward = spaceBelow < estimatedDropdownHeight && spaceAbove > estimatedDropdownHeight;

    setDropdownPosition({
      x: rect.left,
      y: openUpward
        ? rect.top // For upward: store top position of input (will be used as bottom value)
        : rect.bottom + window.scrollY, // For downward: use top positioning (distance from top of document)
      width: rect.width,
      openUpward: openUpward
    });
    setActiveDropdown({ meetingId, type });
  };

  const handleDropdownClose = () => {
    setActiveDropdown(null);
    setDropdownPosition(null);
  };

  const handleAssignStaff = async (meetingId: string | number, field: 'meeting_manager' | 'helper', value: string) => {
    try {
      // Find the meeting to get the client_id
      const meeting = assignStaffMeetings.find(m => m.id === meetingId);
      if (!meeting) {
        throw new Error('Meeting not found');
      }

      // Check if the staff member is unavailable at this meeting time
      if (value && isStaffUnavailable(value, meeting.meeting_date, meeting.meeting_time)) {
        const unavailableInfo = getStaffUnavailableInfo(value, meeting.meeting_date, meeting.meeting_time);
        const reason = unavailableInfo?.reason ? ` (${unavailableInfo.reason})` : '';
        const type = (unavailableInfo?.isRange || unavailableInfo?.startTime === 'All Day') ? 'all day' : `at ${meeting.meeting_time}`;

        // Show confirmation dialog instead of blocking
        const confirmed = window.confirm(
          `${value} is unavailable ${type} on ${new Date(meeting.meeting_date).toLocaleDateString('en-GB')}${reason}.\n\nThis employee is unavailable for this time. Are you sure to pick him anyway?`
        );

        if (!confirmed) {
          return;
        }
      }

      // Determine if this is a legacy meeting stored in leads_lead (not in meetings table)
      const isLegacyMeetingInLeadsLead = typeof meetingId === 'string' && meetingId.startsWith('legacy_') && !meeting.client_id && meeting.legacy_lead_id;
      const canonicalValue = resolveCanonicalEmployeeDisplayName(value);
      const employeeId = await resolveEmployeeIdFromDisplayName(canonicalValue);

      // Only update meetings table if the meeting exists in the meetings table (not legacy-only in leads_lead)
      if (!isLegacyMeetingInLeadsLead && typeof meetingId === 'number') {
        const { error: meetingError } = await supabase
          .from('meetings')
          .update({ [field]: canonicalValue })
          .eq('id', meetingId);

        if (meetingError) throw meetingError;
      }

      // Update the appropriate lead table based on lead type
      if (meeting.lead?.lead_type === 'legacy' || isLegacyMeetingInLeadsLead) {
        // For legacy leads, update leads_lead table
        let leadId: number;
        if (typeof meetingId === 'string' && meetingId.startsWith('legacy_')) {
          // Extract original ID from prefixed ID and convert to number
          const idString = meetingId.replace('legacy_', '');
          leadId = parseInt(idString, 10);
          if (isNaN(leadId)) {
            throw new Error(`Invalid legacy lead ID: ${idString}`);
          }
        } else if (meeting.legacy_lead_id) {
          leadId = typeof meeting.legacy_lead_id === 'number' ? meeting.legacy_lead_id : parseInt(String(meeting.legacy_lead_id), 10);
        } else {
          throw new Error('No legacy lead ID found for legacy meeting');
        }

        // Get employee ID from display name (required for legacy leads)
        const updateField = field === 'meeting_manager' ? 'meeting_manager_id' : 'meeting_lawyer_id';

        const { error: leadError } = await supabase
          .from('leads_lead')
          .update({ [updateField]: employeeId })
          .eq('id', leadId);

        if (leadError) throw leadError;
      } else if (meeting.lead?.lead_type === 'new') {
        const leadId = meeting.client_id;

        const updatePayload =
          field === 'meeting_manager'
            ? { manager: employeeId, meeting_manager_id: employeeId }
            : { helper: employeeId, meeting_lawyer_id: employeeId };

        const { error: leadError } = await supabase
          .from('leads')
          .update(updatePayload)
          .eq('id', leadId);

        if (leadError) throw leadError;
      }

      // Update local state
      setAssignStaffMeetings(prev =>
        prev.map(m =>
          m.id === meetingId
            ? {
              ...m,
              [field]: canonicalValue,
              lead: {
                ...m.lead,
                ...(field === 'meeting_manager'
                  ? { manager: canonicalValue, manager_id: employeeId, meeting_manager_id: employeeId }
                  : { helper: canonicalValue, helper_id: employeeId, meeting_lawyer_id: employeeId }),
              }
            }
            : m
        )
      );

      updateMeetingDropdownState(meetingId, {
        ...(field === 'meeting_manager'
          ? { managerSearch: '', showManagerDropdown: false }
          : { helperSearch: '', showHelperDropdown: false }),
      });

      toast.success(`${field === 'meeting_manager' ? 'Manager' : 'Helper'} assigned successfully`);
    } catch (error) {
      console.error('Error assigning staff:', error);
      toast.error('Failed to assign staff');
    }
  };

  const openAssignStaffModal = async () => {
    setIsAssignStaffModalOpen(true);

    // Initialize modal date to today if not set
    const today = new Date().toISOString().split('T')[0];
    if (!modalSelectedDate) {
      setModalSelectedDate(today);
    }

    // Fetch fresh data for the assign staff modal
    // This ensures we have all meetings for the date range (7 days ago to 30 days in the future)
    // regardless of what was loaded on the calendar page
    await fetchAssignStaffData();

    fetchEmployeeAvailability();
    // DISABLED: fetchMeetingCountsAndPreviousManagers(); // causing timeouts
  };

  // Helper function to get available dates from meetings
  const getAvailableDates = () => {
    const dates = [...new Set(assignStaffMeetings.map(m => m.meeting_date))].sort();
    return dates;
  };


  // Helper function to normalize employee value (ID or name) to display name for comparison
  const normalizeEmployeeValue = (value: any): string => {
    if (!value || value === '--' || value === '---') return '--';

    // If it's a number or numeric string, convert to display name
    if (typeof value === 'number' || (typeof value === 'string' && !isNaN(Number(value)))) {
      const displayName = getEmployeeDisplayName(value);
      console.log(`🔍 [normalizeEmployeeValue] Converted ID ${value} to display name:`, displayName);
      return displayName || '--';
    }

    // If it's already a string that's not a number, it might be:
    // 1. A display name (use as-is)
    // 2. A partial name that needs to be matched to an employee
    if (typeof value === 'string') {
      const stringValue = value.trim();

      // Try to find employee by name (case-insensitive partial match)
      const matchingEmployee = allEmployees.find((emp: any) => {
        const empName = emp.display_name || emp.name || '';
        return empName.toLowerCase().includes(stringValue.toLowerCase()) ||
          stringValue.toLowerCase().includes(empName.toLowerCase());
      });

      if (matchingEmployee) {
        const displayName = matchingEmployee.display_name || matchingEmployee.name || stringValue;
        console.log(`🔍 [normalizeEmployeeValue] Matched text "${stringValue}" to employee display name:`, displayName);
        return displayName;
      }

      // If no match found, return as-is (might already be a display name)
      console.log(`🔍 [normalizeEmployeeValue] Using text value as-is (no employee match):`, stringValue);
      return stringValue;
    }

    return String(value);
  };

  // Helper function to filter meetings by date and staff (for assign staff modal)
  const getFilteredMeetings = () => {
    console.log('🔍🔍🔍 [getFilteredMeetings] ⭐⭐ FUNCTION CALLED ⭐⭐');
    console.log('🔍 [getFilteredMeetings] selectedStaffFilters:', selectedStaffFilters);
    console.log('🔍 [getFilteredMeetings] modalSelectedDate:', modalSelectedDate);
    console.log('🔍 [getFilteredMeetings] assignStaffMeetings count:', assignStaffMeetings.length);
    console.log('🔍 [getFilteredMeetings] isAssignStaffModalOpen:', isAssignStaffModalOpen);

    let filtered = assignStaffMeetings.filter(m => m.meeting_date === modalSelectedDate);
    console.log('🔍 [getFilteredMeetings] After date filter:', filtered.length, 'meetings');

    if (selectedStaffFilters.length > 0) {
      const beforeCount = filtered.length;
      const filterKeys = selectedStaffFilters.map((f) => f.trim().toLowerCase());

      filtered = filtered.filter((m) => {
        const lead = m.lead || {};
        const normalizedManager = normalizeEmployeeValue(lead.manager || m.meeting_manager);
        const normalizedHelper = normalizeEmployeeValue(lead.helper || m.helper);
        const normalizedScheduler = normalizeEmployeeValue(lead.scheduler || m.scheduler || lead.scheduler_id || (m as any).scheduler_id);
        const normalizedExpert = normalizeEmployeeValue(lead.expert || m.expert);
        const roleNames = [normalizedManager, normalizedHelper, normalizedScheduler, normalizedExpert]
          .filter(Boolean)
          .map((name) => String(name).trim().toLowerCase());

        return filterKeys.some((filterKey) => roleNames.includes(filterKey));
      });

      console.log('🔍 [getFilteredMeetings] ⭐ FILTER COMPLETE - Filtered meetings count:', filtered.length, 'out of', beforeCount);
    } else {
      console.log('🔍 [getFilteredMeetings] No staff filter selected - showing all meetings for date');
    }

    // Sort by meeting time (earliest first)
    filtered = filtered.sort((a, b) => {
      const timeA = a.meeting_time || '';
      const timeB = b.meeting_time || '';

      // If both have times, compare them
      if (timeA && timeB) {
        return timeA.localeCompare(timeB);
      }

      // If only one has time, prioritize the one with time
      if (timeA && !timeB) return -1;
      if (!timeA && timeB) return 1;

      // If neither has time, keep original order
      return 0;
    });

    return filtered;
  };

  // Helper function to check if selected date has any meetings
  const hasMeetingsForDate = (date: string) => {
    return assignStaffMeetings.some(m => m.meeting_date === date);
  };

  // Reset search states when modal opens/closes
  useEffect(() => {
    if (!isAssignStaffModalOpen) {
      setDropdownStates({});
      setSelectedStaffFilters([]);
      setStaffFilterSearch('');
      setStaffFilterDropdownOpen(false);
    }
  }, [isAssignStaffModalOpen]);

  useEffect(() => {
    if (!staffFilterDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (staffFilterRef.current && !staffFilterRef.current.contains(event.target as Node)) {
        setStaffFilterDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [staffFilterDropdownOpen]);

  // Refresh employee availability when modal date changes
  useEffect(() => {
    if (isAssignStaffModalOpen && modalSelectedDate) {
      fetchEmployeeAvailability();
    }
  }, [modalSelectedDate, isAssignStaffModalOpen]);

  // Close "More" dropdown and staff assignment dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;

      if (showMoreUnavailableDropdown && !target.closest('.more-unavailable-dropdown')) {
        setShowMoreUnavailableDropdown(false);
      }

      // Only close dropdown if clicking outside both the input and the portal dropdown
      if (activeDropdown && !target.closest('.staff-dropdown-input') && !target.closest('[data-portal-dropdown]')) {
        handleDropdownClose();
      }
    };

    if (showMoreUnavailableDropdown || activeDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [showMoreUnavailableDropdown, activeDropdown]);

  // Helper functions to manage dropdown states
  const getMeetingDropdownState = (meetingId: string | number) => {
    return dropdownStates[meetingId] || {
      managerSearch: '',
      helperSearch: '',
      showManagerDropdown: false,
      showHelperDropdown: false
    };
  };

  const updateMeetingDropdownState = (meetingId: string | number, updates: Partial<{
    managerSearch: string;
    helperSearch: string;
    showManagerDropdown: boolean;
    showHelperDropdown: boolean;
  }>) => {
    setDropdownStates(prev => ({
      ...prev,
      [meetingId]: {
        ...getMeetingDropdownState(meetingId),
        ...updates
      }
    }));
  };

  const formatStageLabel = (stageValue: string | number | null | undefined) => {
    if (stageValue === null || stageValue === undefined || stageValue === '') {
      return 'No Stage';
    }

    const raw = String(stageValue).trim();
    const numericCandidate = Number(raw);
    const resolved =
      getStageName(raw) ||
      (!Number.isNaN(numericCandidate) ? getStageName(String(numericCandidate)) : '') ||
      getStageName(raw.toLowerCase());

    if (resolved && resolved.trim()) {
      return resolved;
    }

    return raw
      .replace(/_/g, ' ')
      .replace(/\b\w/g, char => char.toUpperCase());
  };

  // Helper function to get expert status icon and color (small version for card view)
  const getExpertStatusIcon = (lead: any, meeting: any, size: 'small' | 'large' = 'large') => {
    if (meeting.calendar_type === 'staff') {
      return null;
    }

    const sizeClasses = size === 'small'
      ? 'w-5 h-5 rounded-full text-white inline-flex items-center justify-center font-semibold shadow-sm'
      : 'w-10 h-10 rounded-full text-white ml-2 inline-flex items-center justify-center font-semibold shadow-md';
    const iconSize = size === 'small' ? 'w-3 h-3' : 'w-6 h-6';

    // For NEW leads: use eligibility_status field (text values)
    // For LEGACY leads: use expert_examination field (numeric values)
    if (lead.lead_type !== 'legacy') {
      const eligibilityStatus = lead.eligibility_status;

      if (!eligibilityStatus || eligibilityStatus === '') {
        return (
          <span className={`${sizeClasses} bg-gray-400`} title="Expert opinion not checked">
            <QuestionMarkCircleIcon className={iconSize} />
          </span>
        );
      }

      if (eligibilityStatus === 'not_feasible') {
        return (
          <span className={`${sizeClasses} bg-red-500`} title="Not Feasible">
            <XCircleIcon className={iconSize} />
          </span>
        );
      } else if (eligibilityStatus === 'feasible_no_check') {
        return (
          <span className={`${sizeClasses} bg-green-500`} title="Feasible (no check)">
            <CheckCircleIcon className={iconSize} />
          </span>
        );
      } else if (eligibilityStatus === 'feasible_with_check') {
        return (
          <span className={`${sizeClasses} bg-orange-500`} title="Feasible (with check)">
            <ExclamationTriangleIcon className={iconSize} />
          </span>
        );
      }

      return (
        <span className={`${sizeClasses} bg-gray-400`} title="Expert opinion not checked">
          <QuestionMarkCircleIcon className={iconSize} />
        </span>
      );
    }

    // For legacy leads, check expert_examination field with numeric values
    // 0 = Not checked, 1 = Not Feasible, 5 = Feasible (further check), 8 = Feasible (no check)
    const expertExamination = lead.expert_examination;

    if (!expertExamination || expertExamination === 0 || expertExamination === '0') {
      return (
        <span className={`${sizeClasses} bg-gray-400`} title="Expert opinion not checked">
          <QuestionMarkCircleIcon className={iconSize} />
        </span>
      );
    }

    if (expertExamination === 1 || expertExamination === '1') {
      return (
        <span className={`${sizeClasses} bg-red-500`} title="Not Feasible">
          <XCircleIcon className={iconSize} />
        </span>
      );
    } else if (expertExamination === 5 || expertExamination === '5') {
      return (
        <span className={`${sizeClasses} bg-orange-500`} title="Feasible (further check)">
          <ExclamationTriangleIcon className={iconSize} />
        </span>
      );
    } else if (expertExamination === 8 || expertExamination === '8') {
      return (
        <span className={`${sizeClasses} bg-green-500`} title="Feasible (no check)">
          <CheckCircleIcon className={iconSize} />
        </span>
      );
    }

    return (
      <span className={`${sizeClasses} bg-gray-400`} title="Expert opinion status unknown">
        <QuestionMarkCircleIcon className={iconSize} />
      </span>
    );
  };

  // Mobile-friendly meeting card component
  const renderMeetingCard = (meeting: any) => {
    const lead = meeting.lead || {};
    const isExpanded = expandedMeetingId === meeting.id;
    const expandedData = expandedMeetingData[meeting.id] || {};
    const probability = lead.probability ?? meeting.probability;
    // Convert probability to number if it's a string
    const probabilityNumber = typeof probability === 'string' ? parseFloat(probability) : probability;

    // For legacy leads, convert numeric probability to L/M/H/VH format
    const getLegacyProbabilityLetter = (prob: number) => {
      if (prob >= 80) return 'VH';
      if (prob >= 60) return 'H';
      if (prob >= 40) return 'M';
      return 'L';
    };

    let probabilityColor = 'text-red-600';
    if (probabilityNumber >= 80) probabilityColor = 'text-green-600';
    else if (probabilityNumber >= 60) probabilityColor = 'text-yellow-600';
    else if (probabilityNumber >= 40) probabilityColor = 'text-orange-600';

    // Check if meeting should show green indicator:
    // 1. For potential_client: if lead has passed stage 20 (21 and higher) BUT NOT stage 55
    // 2. For active_client: if 2 hours have passed after meeting time
    const hasPassedStage = (() => {
      // For potential_client meetings: check if stage > 20 and stage is not 55
      if (meeting.calendar_type === 'potential_client') {
        const leadStage = lead.stage ? Number(lead.stage) : null;
        const meetingStage = meeting.stage ? Number(meeting.stage) : null;
        const currentStage = leadStage || meetingStage;

        // Stage must be > 20 AND not equal to 55
        return currentStage !== null && currentStage > 20 && currentStage !== 55;
      }

      // For active_client meetings: check if 2 hours have passed after meeting time
      if (meeting.calendar_type === 'active_client' && meeting.meeting_date && meeting.meeting_time) {
        try {
          const meetingDateTime = new Date(`${meeting.meeting_date}T${meeting.meeting_time}`);
          const now = new Date();
          const hoursPassed = (now.getTime() - meetingDateTime.getTime()) / (1000 * 60 * 60);
          return hoursPassed >= 2;
        } catch (error) {
          console.error('Error calculating meeting time:', error);
          return false;
        }
      }

      return false;
    })();

    // Same dark green as meeting time badge for "meeting ended" – bottom-right corner indicator
    const meetingScheduledColor = resolveStageColour('20') || getStageColour('20') || '#10b981';

    return (
      <div
        key={meeting.id}
        id={`calendar-meeting-${meeting.id}`}
        className={`rounded-2xl p-6 shadow-md hover:shadow-xl transition-all duration-200 transform hover:-translate-y-1 border border-base-300/45 group flex flex-col justify-between h-full min-h-[360px] relative pb-16 md:text-lg md:leading-relaxed bg-white overflow-hidden ${selectedRowId === meeting.id ? 'ring-2 ring-primary ring-offset-2' : ''}`}
      >
        {/* Top-left corner with white hook when a reminder has already been sent */}
        {reminderMarks.get(String(meeting.id)) && (
          <div
            className="absolute left-0 top-0 w-14 h-14 z-10"
            style={{ background: 'linear-gradient(315deg, transparent 50%, #4418C4 50%)' }}
            title={describeMeetingReminderMark(reminderMarks.get(String(meeting.id))!)}
            aria-label={describeMeetingReminderMark(reminderMarks.get(String(meeting.id))!)}
          >
            <CheckIcon className="w-6 h-6 text-white drop-shadow-sm absolute left-1 top-1" strokeWidth={3} />
          </div>
        )}

        {/* Bottom-right green corner with white check when meeting ended */}
        {hasPassedStage && (
          <div
            className="absolute right-0 bottom-0 w-14 h-14 z-10 flex items-center justify-center"
            style={{ background: `linear-gradient(135deg, transparent 50%, ${meetingScheduledColor} 50%)` }}
          >
            <CheckCircleIcon className="w-7 h-7 text-white drop-shadow-sm absolute right-1 bottom-1" strokeWidth={2.5} />
          </div>
        )}
        <div
          onClick={(e) => {
            if (meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') {
              e.stopPropagation();
              openStaffParticipantsModal(meeting);
              return;
            }
            if (meeting.lead) {
              e.stopPropagation();
              handleRowSelect(meeting.id);
            } else {
              setExpandedMeetingId(expandedMeetingId === meeting.id ? null : meeting.id);
            }
          }}
          className="flex-1 cursor-pointer flex flex-col relative"
        >
          {/* Header with Name, Badge */}
          <div className="mb-3 flex items-start justify-between gap-2 relative">
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <div className="flex flex-col items-start gap-1 shrink-0">
                <span className="text-sm md:text-base font-semibold text-gray-400 tracking-widest">
                  {meeting.calendar_type === 'recruitment' ? (
                    'JOB'
                  ) : meeting.calendar_type === 'staff' ? (
                    (() => {
                      const linkedLead = resolveStaffMeetingLinkedLead(meeting);
                      if (linkedLead?.lead_number) {
                        return (
                          <Link
                            to={buildClientRoute(linkedLead)}
                            className="hover:opacity-80 font-semibold"
                            style={{ color: '#3b28c7' }}
                            onClick={(e) => e.stopPropagation()}
                            title={`Open client ${linkedLead.lead_number}`}
                          >
                            {linkedLead.lead_number}
                          </Link>
                        );
                      }
                      return 'STAFF';
                    })()
                  ) : (
                    lead.lead_number || meeting.lead_number
                  )}
                </span>
                {isMeetingBookedViaClientPortal(meeting) ? (
                  <ClientPortalBookingBadge className="shadow-sm" />
                ) : null}
              </div>
              <span className="mt-2 w-1 h-1 bg-gray-300 rounded-full shrink-0"></span>
              <h3 className="text-sm md:text-base font-extrabold text-gray-900 group-hover:text-primary transition-colors flex-1 break-words line-clamp-2">
                {meeting.calendar_type === 'recruitment'
                  ? `Job Interview with (${getRecruitmentMeetingCandidateName(meeting)})`
                  : (lead.name || meeting.name)}
              </h3>
              {/* Calendar type badge - next to client name */}
              {(() => {
                const badge = getCalendarTypeBadgeStyles(meeting.calendar_type);
                if (!badge) return null;
                return (
                  <span
                    className="inline-flex items-center px-2.5 py-1 rounded-full text-sm font-extrabold border flex-shrink-0 shadow-sm"
                    style={{
                      background: badge.backgroundColor,
                      color: badge.textColor,
                      borderColor: badge.borderColor
                    }}
                  >
                    {badge.label}
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Meeting Time and Stage Badge - Same row */}
          {meeting.meeting_time && (() => {
            const textColor = getContrastingTextColor(meetingScheduledColor);
            return (
              <div className="mt-4 mb-3 flex items-center justify-between">
                <div
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full"
                  style={{
                    backgroundColor: meetingScheduledColor,
                    color: textColor,
                  }}
                >
                  <ClockIcon className="w-4 h-4" />
                  <span className="text-sm font-semibold">
                    {meeting.meeting_time.slice(0, 5)}
                  </span>
                </div>
                <div className="ml-auto">
                  {getCalendarMeetingStatusBadge(meeting, lead)}
                </div>
              </div>
            );
          })()}

          <div className="space-y-2 divide-y divide-gray-100">

            {/* Handler - only show for active_client meetings. Fixed w-16 so all employee avatars align across rows. */}
            {meeting.calendar_type === 'active_client' && (
              <div className="flex justify-between items-center py-1">
                <span className="text-sm md:text-base font-semibold text-gray-500">Handler</span>
                <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                  {renderEmployeeAvatar(lead.handler_id || lead.handler, 'lg', false)}
                  <span className="text-sm font-bold text-gray-800 text-center leading-tight">
                    {getEmployeeDisplayName(lead.handler || meeting.handler) || '---'}
                  </span>
                </div>
              </div>
            )}

            {/* Manager, Helper - show for potential_client and other non-active_client meetings */}
            {meeting.calendar_type !== 'active_client' &&
              meeting.calendar_type !== 'staff' &&
              meeting.calendar_type !== 'recruitment' && (
              <>
                {/* Manager */}
                <div className="flex justify-between items-center py-1">
                  <span className="text-sm md:text-base font-semibold text-gray-500">Manager</span>
                  <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                    {renderEmployeeAvatar(lead.manager_id || lead.manager || meeting.meeting_manager_id || meeting.meeting_manager, 'lg', false)}
                    <span className="text-sm font-bold text-gray-800 text-center leading-tight">
                      {getEmployeeDisplayName(lead.manager || meeting.meeting_manager) || '---'}
                    </span>
                  </div>
                </div>

                {/* Helper */}
                <div className="flex justify-between items-center py-1">
                  <span className="text-sm md:text-base font-semibold text-gray-500">Helper</span>
                  <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                    {renderEmployeeAvatar(lead.helper_id || lead.helper || meeting.helper, 'lg', false)}
                    <span className="text-sm font-bold text-gray-800 text-center leading-tight">
                      {getEmployeeDisplayName(lead.helper || meeting.helper) || '---'}
                    </span>
                  </div>
                </div>

              </>
            )}

            {/* Staff / recruitment Meeting Attendees */}
            {(meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') && (
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-sm md:text-base font-semibold text-gray-500">Attendees</span>
                <div className="text-base md:text-lg font-bold text-gray-800 break-words text-right">
                  {getStaffOrRecruitmentAttendeesLabel(meeting)}
                </div>
              </div>
            )}

            {/* Guest 1 and Guest 2 - show for active_client and potential_client meetings */}
            {(meeting.calendar_type === 'active_client' || meeting.calendar_type === 'potential_client') && (
              <>
                {/* Guest 1 */}
                {meeting.extern1 && meeting.extern1 !== '--' && meeting.extern1 !== '' && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-sm md:text-base font-semibold text-gray-500">Guest 1</span>
                    <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                      {renderEmployeeAvatar(meeting.extern1, 'lg', false)}
                      <span className="text-sm font-bold text-gray-800 text-center leading-tight">
                        {getEmployeeDisplayName(meeting.extern1) || '---'}
                      </span>
                    </div>
                  </div>
                )}
                {/* Guest 2 */}
                {meeting.extern2 && meeting.extern2 !== '--' && meeting.extern2 !== '' && (
                  <div className="flex justify-between items-center py-1">
                    <span className="text-sm md:text-base font-semibold text-gray-500">Guest 2</span>
                    <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                      {renderEmployeeAvatar(meeting.extern2, 'lg', false)}
                      <span className="text-sm font-bold text-gray-800 text-center leading-tight">
                        {getEmployeeDisplayName(meeting.extern2) || '---'}
                      </span>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Category */}
            {(() => {
              const categoryLines = formatCategoryCardDisplay(lead.category_id, lead.category || meeting.category);
              return (
                <div className="flex justify-between items-start gap-2 py-1">
                  <span className="text-sm md:text-base font-semibold text-gray-500 flex-shrink-0 pt-0.5">Category</span>
                  <span className="flex flex-col items-end text-right max-w-[62%] min-w-0">
                    <span className="text-sm md:text-base font-bold text-gray-800 leading-snug break-words line-clamp-2">
                      {categoryLines.primary}
                    </span>
                    {categoryLines.secondary ? (
                      <span className="text-xs md:text-sm font-semibold text-gray-600 leading-snug break-words line-clamp-1">
                        {categoryLines.secondary}
                      </span>
                    ) : null}
                  </span>
                </div>
              );
            })()}

            {/* Amount */}
            <div className="flex justify-between items-center py-1">
              <span className="text-sm md:text-base font-semibold text-gray-500">Value</span>
              <span className="text-base md:text-lg font-bold text-gray-800">
                {(() => {
                  // Same logic as Clients.tsx balance badge
                  const isLegacy = lead.lead_type === 'legacy' || lead.id?.toString().startsWith('legacy_');
                  let balanceValue: any;

                  if (isLegacy) {
                    // For legacy leads: if currency_id is 1 (NIS/ILS), use total_base; otherwise use total
                    const currencyId = (lead as any).currency_id;
                    let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
                    if (!numericCurrencyId || isNaN(numericCurrencyId)) {
                      numericCurrencyId = 1; // Default to NIS
                    }
                    if (numericCurrencyId === 1) {
                      balanceValue = (lead as any).total_base ?? null;
                    } else {
                      balanceValue = (lead as any).total ?? null;
                    }
                  } else {
                    balanceValue = lead.balance || (lead as any).proposal_total;
                  }

                  // Currency from join (accounting_currencies) only, same as Clients.tsx total value badge
                  let balanceCurrency = lead.balance_currency || meeting.meeting_currency || 'NIS';

                  // Fallback to meeting amount if no balance
                  if (!balanceValue && meeting.meeting_amount) {
                    balanceValue = meeting.meeting_amount;
                    balanceCurrency = meeting.meeting_currency || balanceCurrency || 'NIS';
                  }

                  if (balanceValue === '--' || meeting.meeting_amount === '--') {
                    return '--';
                  }

                  // Ensure we have a currency (default to NIS)
                  if (!balanceCurrency) {
                    balanceCurrency = 'NIS';
                  }

                  // Handle 0 values - show currency symbol
                  if (balanceValue === 0 || balanceValue === '0' || Number(balanceValue) === 0) {
                    return `${getCurrencySymbol(balanceCurrency)}0`;
                  }

                  if (balanceValue && (Number(balanceValue) > 0 || balanceValue !== '0')) {
                    const formattedValue = typeof balanceValue === 'number'
                      ? balanceValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                      : Number(balanceValue).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                    return `${getCurrencySymbol(balanceCurrency)}${formattedValue}`;
                  }

                  if (typeof meeting.meeting_amount === 'number' && meeting.meeting_amount > 0) {
                    return `${getCurrencySymbol(meeting.meeting_currency || 'NIS')}${meeting.meeting_amount.toLocaleString()}`;
                  }

                  // Default: show 0 with NIS symbol
                  return `${getCurrencySymbol(balanceCurrency)}0`;
                })()}
              </span>
            </div>

            {/* Location */}
            <div className="flex justify-between items-center py-1">
              <span className="text-sm md:text-base font-semibold text-gray-500">Location</span>
              <span className="text-base md:text-lg font-bold text-gray-800">
                {meeting.location || meeting.meeting_location ||
                  (meeting.meeting_location_id ? getLegacyMeetingLocation(meeting.meeting_location_id) : null) ||
                  'N/A'}
              </span>
            </div>

            {/* Info Column - Probability, Complexity, Car, Flame, Paid marker */}
            <div className="flex justify-between items-center py-1">
              <span className="text-sm md:text-base font-semibold text-gray-500">Info</span>
              <div className="flex items-center gap-2 ml-2">
                {/* Probability Display */}
                {meeting.attendance_probability ? (
                  <div className="flex items-center gap-1">
                    <span className="text-base font-bold text-gray-800">
                      {meeting.attendance_probability === 'Low' ? 'L' :
                        meeting.attendance_probability === 'Medium' ? 'M' :
                          meeting.attendance_probability === 'High' ? 'H' :
                            meeting.attendance_probability === 'Very High' ? 'VH' :
                              meeting.attendance_probability}
                    </span>
                    {typeof probabilityNumber === 'number' && !isNaN(probabilityNumber) && (
                      <span className="text-sm text-gray-500">({probabilityNumber}%)</span>
                    )}
                  </div>
                ) : typeof probabilityNumber === 'number' && !isNaN(probabilityNumber) ? (
                  <div className="flex items-center gap-1">
                    <span className="text-base font-bold text-gray-800">
                      {getLegacyProbabilityLetter(probabilityNumber)}
                    </span>
                    <span className="text-sm text-gray-500">({probabilityNumber}%)</span>
                  </div>
                ) : (
                  <span className="text-base text-gray-500">N/A</span>
                )}

                {/* Complexity Icon */}
                {(meeting.complexity === 'Complex' || getLegacyMeetingComplexity(meeting.meeting_complexity) === 'Complex') && (
                  <BookOpenIcon className="w-5 h-5 text-blue-500" title="Complex meeting" />
                )}

                {/* Car Icon */}
                {(meeting.location?.toLowerCase().includes('tlv with parking') ||
                  meeting.meeting_location?.toLowerCase().includes('tlv with parking')) && (
                    <TruckIcon
                      className="w-5 h-5 text-green-500"
                      title={getLegacyCarNumber(meeting) || "TLV with parking location"}
                    />
                  )}

                {/* Paid meeting indicator based on meeting_collection_id on lead */}
                {((meeting.lead && meeting.lead.meeting_collection_id) ||
                  meeting.legacy_lead?.meeting_collection_id) && (
                    <CurrencyDollarIcon
                      className="w-5 h-5 text-green-600"
                      title={`Paid meeting / ${meeting.meeting_amount
                        ? `${getCurrencySymbol(meeting.meeting_currency || 'NIS')}${meeting.meeting_amount.toLocaleString()}`
                        : 'no amount set'
                        }`}
                    />
                  )}

                {/* Flame Icon */}
                {isNotFirstMeeting(meeting) && (
                  <FireIcon className="w-5 h-5 text-orange-500" title="Another meeting" />
                )}
              </div>
            </div>
          </div>

          {/* Meeting Date (if available) */}
          {lead.meetings && lead.meetings.length > 0 && (
            <div className="mt-3 flex items-center gap-2 text-sm md:text-base text-gray-500">
              <CalendarIcon className="w-4 h-4 md:w-5 md:h-5" />
              <span>Meeting: {lead.meetings[0].meeting_date}</span>
            </div>
          )}
        </div>

        {/* Toggle and Join link - bottom left corner (box view) */}
        <div className="absolute bottom-3 left-3 flex items-center gap-2" onClick={e => e.stopPropagation()}>
          {meeting.calendar_type !== 'staff' && (
            <label className="cursor-pointer" title="Toggle meeting confirmation">
              <input
                type="checkbox"
                className={`toggle toggle-primary toggle-sm ${meetingConfirmationLoadingId === meeting.id ? 'opacity-60' : ''}`}
                checked={getMeetingConfirmationState(meeting)}
                onChange={e => {
                  e.stopPropagation();
                  handleMeetingConfirmationToggle(meeting);
                }}
                disabled={meetingConfirmationLoadingId === meeting.id}
                aria-label="Meeting confirmed"
              />
            </label>
          )}
          {(() => {
            let locationIdNum: number | null = null;
            if (meeting.meeting_location_id) {
              locationIdNum = typeof meeting.meeting_location_id === 'string'
                ? parseInt(meeting.meeting_location_id, 10)
                : (typeof meeting.meeting_location_id === 'number' ? meeting.meeting_location_id : null);
            }
            const locationName = getMeetingLocationName(meeting.meeting_location || meeting.location);
            if (locationIdNum === null && locationName && locationName !== 'N/A') {
              locationIdNum = meetingLocationNameToId[locationName] || null;
            }
            const hasAllowedLocationId = locationIdNum !== null && meetingLocationIdsWithLink.has(locationIdNum);
            const isTeamsWithUrl = locationName && locationName.toLowerCase() === 'teams' && !!meeting.teams_meeting_url;
            const hasCustomLink = !!meeting.custom_link;
            const hasCustomAddress = !!meeting.custom_address;
            const isStaffMeeting = meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment';
            return hasAllowedLocationId || isTeamsWithUrl || isStaffMeeting || hasCustomLink || hasCustomAddress;
          })() && (
            <>
              {getMeetingJoinUrl(meeting) ? (
                <MeetingJoinLinkMenu
                  meeting={meeting}
                  getMeetingJoinUrl={getMeetingJoinUrl}
                  copyTextToClipboard={copyTextToClipboard}
                  buttonClassName="btn btn-outline btn-primary btn-sm"
                  iconClassName="w-4 h-4"
                />
              ) : null}
              {meeting.custom_address && (
                <button
                  className="btn btn-outline btn-secondary btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedCustomAddress(meeting.custom_address);
                    setIsCustomAddressModalOpen(true);
                  }}
                  title="View Custom Address"
                >
                  <MapPinIcon className="w-4 h-4" />
                </button>
              )}
            </>
          )}
          {/* Add guest plus button - active_client and potential_client only */}
          {(meeting.calendar_type === 'active_client' || meeting.calendar_type === 'potential_client') && (
            <button
              className="btn btn-outline btn-primary btn-sm"
              title="Add Guest"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedMeetingForGuest(meeting);
                const hasGuest1 = meeting.extern1 && meeting.extern1 !== '--' && meeting.extern1 !== '';
                const hasGuest2 = meeting.extern2 && meeting.extern2 !== '--' && meeting.extern2 !== '';
                if (!hasGuest1) {
                  setGuestSelectionType('extern1');
                } else if (!hasGuest2) {
                  setGuestSelectionType('extern2');
                } else {
                  setGuestSelectionType('extern1');
                }
                setIsGuestSelectionModalOpen(true);
              }}
            >
              <PlusIcon className="w-4 h-4" />
            </button>
          )}
          {meeting.calendar_type !== 'staff' && meeting.calendar_type !== 'recruitment' && (
            <button
              className="btn btn-ghost btn-circle btn-sm text-primary"
              title={isExpanded ? 'Hide Details' : 'Show More'}
              aria-label={isExpanded ? 'Hide Details' : 'Show More'}
              onClick={(e) => {
                e.stopPropagation();
                setExpandedMeetingId(expandedMeetingId === meeting.id ? null : meeting.id);
              }}
            >
              <ChevronDownIcon className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>

        {/* Show edit button for staff / recruitment meetings (at bottom) */}
        {(meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') && (
          <div className="mt-4 flex flex-row gap-2 justify-end items-center">
            <button
              className="btn btn-outline btn-warning btn-sm"
              title="Edit Internal Meeting"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedStaffMeeting(meeting);
                setIsStaffMeetingEditModalOpen(true);
              }}
            >
              <PencilIcon className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Expanded Details (internal/staff meetings use participants modal instead) */}
        {isExpanded && meeting.calendar_type !== 'staff' && (
          <div className="mt-4 p-4 border-t border-gray-100 bg-gray-50 rounded-lg">
            {expandedData.loading ? (
              <div className="flex justify-center items-center py-4">
                <span className="loading loading-spinner loading-md"></span>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-white p-4 rounded-lg">
                  <div className="flex items-center justify-between mb-3">
                    <h6 className="font-semibold text-base text-gray-800">Expert Notes</h6>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedMeetingForNotes(meeting);
                        setIsNotesModalOpen(true);
                      }}
                      className="btn btn-sm btn-outline btn-primary"
                    >
                      View All
                    </button>
                  </div>
                  <div className="space-y-2 max-h-32 overflow-y-auto">
                    {Array.isArray(expandedData.expert_notes) && expandedData.expert_notes.length > 0 ? (
                      <>
                        {expandedData.expert_notes.slice(0, 2).map((note: any) => (
                          <div key={note.id} className="bg-gray-50 p-3 rounded text-sm">
                            <div className="flex items-center gap-1 text-gray-500 mb-1">
                              <ClockIcon className="w-4 h-4" />
                              <span className="text-sm">{note.timestamp}</span>
                            </div>
                            <p className="text-gray-700 whitespace-pre-wrap line-clamp-2">{note.content}</p>
                          </div>
                        ))}
                        {expandedData.expert_notes.length > 2 && (
                          <p className="text-sm text-gray-500 italic">+{expandedData.expert_notes.length - 2} more notes</p>
                        )}
                      </>
                    ) : (
                      <p className="text-base text-gray-500">
                        {expandedData.expert_notes || 'No expert notes yet.'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-lg">
                  <div className="flex items-center justify-between mb-3">
                    <h6 className="font-semibold text-base text-gray-800">Handler Notes</h6>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedMeetingForNotes(meeting);
                        setIsNotesModalOpen(true);
                      }}
                      className="btn btn-sm btn-outline btn-primary"
                    >
                      View All
                    </button>
                  </div>
                  <div className="space-y-2 max-h-32 overflow-y-auto">
                    {Array.isArray(expandedData.handler_notes) && expandedData.handler_notes.length > 0 ? (
                      <>
                        {expandedData.handler_notes.slice(0, 2).map((note: any) => (
                          <div key={note.id} className="bg-gray-50 p-3 rounded text-sm">
                            <div className="flex items-center gap-1 text-gray-500 mb-1">
                              <ClockIcon className="w-4 h-4" />
                              <span className="text-sm">{note.timestamp}</span>
                            </div>
                            <p className="text-gray-700 whitespace-pre-wrap line-clamp-2">{note.content}</p>
                          </div>
                        ))}
                        {expandedData.handler_notes.length > 2 && (
                          <p className="text-sm text-gray-500 italic">+{expandedData.handler_notes.length - 2} more notes</p>
                        )}
                      </>
                    ) : (
                      <p className="text-base text-gray-500">
                        {expandedData.handler_notes || 'No handler notes yet.'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-lg">
                  <div className="flex items-center justify-between mb-3">
                    <h6 className="font-semibold text-base text-gray-800">Facts of Case</h6>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedMeetingForNotes(meeting);
                        setIsNotesModalOpen(true);
                      }}
                      className="btn btn-sm btn-outline btn-primary"
                    >
                      View All
                    </button>
                  </div>
                  <div className="space-y-2 max-h-32 overflow-y-auto">
                    {expandedData.facts ? (
                      <p className="text-base text-gray-700 whitespace-pre-wrap line-clamp-3">{expandedData.facts}</p>
                    ) : (
                      <p className="text-base text-gray-500">No facts of case available.</p>
                    )}
                  </div>
                </div>
                {meeting.calendar_type !== 'staff' && (
                  <div className="bg-white p-3 rounded-lg">
                    <h6 className="font-semibold text-gray-800 mb-2">Staff</h6>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-600">Scheduler:</span>
                      <div className="flex flex-col items-center gap-0.5 w-16 flex-shrink-0">
                        {renderEmployeeAvatar(lead.scheduler_id || lead.scheduler || meeting.scheduler, 'lg', false)}
                        <span className="text-xs text-gray-800 font-medium text-center leading-tight">
                          {getEmployeeDisplayName(lead.scheduler || meeting.scheduler) || '---'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Desktop table row component (for department tables)
  const renderMeetingRow = (meeting: any) => {
    const lead = meeting.lead || {};
    const isRemindable = reminderSelectionMode && isBulkReminderEligibleMeeting(meeting);
    const isSelectedForReminder = isRemindable && selectedReminderRowIds.has(String(meeting.id));
    const reminderMark = reminderMarks.get(String(meeting.id));
    const isBoxExpanded = isMeetingBoxExpanded(meeting.id);
    const participantEntries = getMeetingParticipantEntries(meeting, lead);
    const hasCollapsibleBoxContent = meeting.calendar_type !== 'staff' && meeting.calendar_type !== 'recruitment';
    const expandedData = expandedMeetingData[meeting.id] || {};
    const probability = lead.probability ?? meeting.probability;
    // Convert probability to number if it's a string
    const probabilityNumber = typeof probability === 'string' ? parseFloat(probability) : probability;
    let probabilityColor = 'text-red-600';
    if (probabilityNumber >= 80) probabilityColor = 'text-green-600';
    else if (probabilityNumber >= 60) probabilityColor = 'text-yellow-600';
    else if (probabilityNumber >= 40) probabilityColor = 'text-orange-600';

    // Check if meeting should show green indicator:
    // 1. For potential_client: if lead has passed stage 20 (21 and higher) BUT NOT stage 55
    // 2. For active_client: if 2 hours have passed after meeting time
    const hasPassedStage = (() => {
      // For potential_client meetings: check if stage > 20 and stage is not 55
      if (meeting.calendar_type === 'potential_client') {
        const leadStage = lead.stage ? Number(lead.stage) : null;
        const meetingStage = meeting.stage ? Number(meeting.stage) : null;
        const currentStage = leadStage || meetingStage;

        // Stage must be > 20 AND not equal to 55
        return currentStage !== null && currentStage > 20 && currentStage !== 55;
      }

      // For active_client meetings: check if 2 hours have passed after meeting time
      if (meeting.calendar_type === 'active_client' && meeting.meeting_date && meeting.meeting_time) {
        try {
          const meetingDateTime = new Date(`${meeting.meeting_date}T${meeting.meeting_time}`);
          const now = new Date();
          const hoursPassed = (now.getTime() - meetingDateTime.getTime()) / (1000 * 60 * 60);
          return hoursPassed >= 2;
        } catch (error) {
          console.error('Error calculating meeting time:', error);
          return false;
        }
      }

      return false;
    })();

    return (
      <React.Fragment key={meeting.id}>
        <tr
          id={`calendar-meeting-${meeting.id}`}
          className={`calendar-page-meeting-row relative z-0 ${selectedRowId === meeting.id ? 'calendar-page-meeting-row--selected' : ''} ${hasPassedStage ? 'border-l-4 border-l-green-500' : ''} ${isSelectedForReminder ? 'bg-purple-50' : ''}`}
          onClick={() => {
            // While picking reminder rows, a click selects instead of opening the meeting.
            if (reminderSelectionMode) {
              if (isRemindable) toggleReminderRow(meeting.id);
              return;
            }
            if (meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') {
              openStaffParticipantsModal(meeting);
              return;
            }
            if (meeting.lead) handleRowSelect(meeting.id);
          }}
          style={{ cursor: reminderSelectionMode ? (isRemindable ? 'pointer' : 'default') : (meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment' || meeting.lead ? 'pointer' : 'default') }}
        >
          {reminderSelectionMode && (
            <td className="w-10">
              <input
                type="checkbox"
                className="checkbox checkbox-primary checkbox-sm"
                aria-label={`Select ${lead.name || 'lead'} for a meeting reminder`}
                checked={isSelectedForReminder}
                disabled={!isRemindable}
                title={isRemindable ? undefined : 'Only client meetings with a lead can be reminded'}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleReminderRow(meeting.id)}
              />
            </td>
          )}

          {/* TYPE Column - fixed-width icon slot so badge is always aligned */}
          <td className="w-10 relative">
            {/* Reminder already sent — hook in the row's top-left corner */}
            {reminderMark && (
              <span
                className="absolute left-0 top-0 w-4 h-4 rounded-full bg-[#4418C4] text-white flex items-center justify-center shadow-sm"
                title={describeMeetingReminderMark(reminderMark)}
                aria-label={describeMeetingReminderMark(reminderMark)}
              >
                <CheckIcon className="w-3 h-3" strokeWidth={3} />
              </span>
            )}
            <div className="flex items-center gap-1 sm:gap-2">
              <span className="w-5 h-5 flex-shrink-0 flex items-center justify-center">
                {hasPassedStage ? <CheckCircleIcon className="w-4 h-4 sm:w-5 sm:h-5 text-green-500" /> : null}
              </span>
              <span className="inline-flex items-center px-3 py-1.5 rounded-full text-sm font-bold border whitespace-nowrap" style={{
                backgroundColor: getCalendarTypeBadgeStyles(meeting.calendar_type)?.backgroundColor,
                color: getCalendarTypeBadgeStyles(meeting.calendar_type)?.textColor,
                borderColor: getCalendarTypeBadgeStyles(meeting.calendar_type)?.borderColor
              }}>
                {getCalendarTypeBadgeStyles(meeting.calendar_type)?.label || meeting.calendar_type}
              </span>
            </div>
          </td>

          {/* Time Column - Second */}
          <td className="text-sm sm:text-base">
            <span
              className="inline-flex items-center px-2 py-1 rounded-md text-white font-medium"
              style={{ backgroundColor: 'rgb(25, 49, 31)' }}
            >
              {meeting.meeting_time ? meeting.meeting_time.slice(0, 5) : ''}
            </span>
          </td>
          {/* Lead Column - Second */}
          <td className="font-bold">
            <div className="flex items-center gap-1 sm:gap-2">
              {meeting.calendar_type === 'recruitment' ? (
                renderRecruitmentMeetingLeadLabel(meeting)
              ) : meeting.calendar_type === 'staff' ? (
                <div className="flex flex-col items-start gap-1 min-w-0">
                  {renderStaffMeetingLeadLabel(meeting, lead)}
                  {isMeetingBookedViaClientPortal(meeting) ? (
                    <ClientPortalBookingBadge compact />
                  ) : null}
                </div>
              ) : (
                <>
                  <div className="flex flex-col min-w-0 flex-1">
                    <Link
                      to={buildClientRoute(lead)}
                      className="hover:opacity-80 text-sm sm:text-base break-words line-clamp-2"
                      style={{ color: '#3b28c7' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {lead.name || meeting.name}
                    </Link>
                    <span
                      className="text-xs sm:text-sm text-gray-500 font-semibold whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      ({lead.lead_number || meeting.lead_number})
                    </span>
                    {isMeetingBookedViaClientPortal(meeting) ? (
                      <ClientPortalBookingBadge compact className="mt-1" />
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </td>
          {/* Category Column */}
          <td className="text-xs sm:text-sm">
            {meeting.calendar_type === 'recruitment'
              ? '—'
              : (getCategoryName(lead.category_id, lead.category || meeting.category) || 'N/A')}
          </td>
          {/* Value Column - Third */}
          <td className="text-sm sm:text-base">
            {(() => {
              if (meeting.calendar_type === 'recruitment' || meeting.calendar_type === 'staff') {
                return '--';
              }
              // Same logic as Clients.tsx balance badge
              const isLegacy = lead.lead_type === 'legacy' || lead.id?.toString().startsWith('legacy_');
              let balanceValue: any;

              if (isLegacy) {
                // For legacy leads: if currency_id is 1 (NIS/ILS), use total_base; otherwise use total
                const currencyId = (lead as any).currency_id;
                let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
                if (!numericCurrencyId || isNaN(numericCurrencyId)) {
                  numericCurrencyId = 1; // Default to NIS
                }
                if (numericCurrencyId === 1) {
                  balanceValue = (lead as any).total_base ?? null;
                } else {
                  balanceValue = (lead as any).total ?? null;
                }
              } else {
                balanceValue = lead.balance || (lead as any).proposal_total;
              }

              // Currency from join (accounting_currencies) only, same as Clients.tsx total value badge
              let balanceCurrency = lead.balance_currency || meeting.meeting_currency || 'NIS';

              // Fallback to meeting amount if no balance
              if (!balanceValue && meeting.meeting_amount) {
                balanceValue = meeting.meeting_amount;
                balanceCurrency = meeting.meeting_currency || balanceCurrency || 'NIS';
              }

              if (balanceValue === '--' || meeting.meeting_amount === '--') {
                return '--';
              }

              // Ensure we have a currency (default to NIS)
              if (!balanceCurrency) {
                balanceCurrency = 'NIS';
              }

              // Handle 0 values - show currency symbol
              if (balanceValue === 0 || balanceValue === '0' || Number(balanceValue) === 0) {
                return `${getCurrencySymbol(balanceCurrency)}0`;
              }

              if (balanceValue && (Number(balanceValue) > 0 || balanceValue !== '0')) {
                const formattedValue = typeof balanceValue === 'number'
                  ? balanceValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                  : Number(balanceValue).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                return `${getCurrencySymbol(balanceCurrency)}${formattedValue}`;
              }

              if (typeof meeting.meeting_amount === 'number' && meeting.meeting_amount > 0) {
                return `${getCurrencySymbol(meeting.meeting_currency || 'NIS')}${meeting.meeting_amount.toLocaleString()}`;
              }

              // Default: show 0 with NIS symbol
              return `${getCurrencySymbol(balanceCurrency)}0`;
            })()}
          </td>
          {/* Participants Column - Fourth: fixed width so employee avatars align across all rows */}
          <td className="w-20 min-w-[5rem]">
            {meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment' ? (
              <div className="max-w-xs">
                <div className="text-xs font-medium text-gray-700">Attendees:</div>
                <div className="text-xs font-semibold text-gray-800 break-words whitespace-normal">
                  {getStaffOrRecruitmentAttendeesLabel(meeting)}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 py-1">
                {participantEntries.map((entry) => (
                  <div key={entry.key} className="flex items-center gap-2">
                    <span className="text-xs text-gray-500 flex-shrink-0" style={{ writingMode: 'vertical-rl' }}>
                      {entry.label}
                    </span>
                    <div className="hidden md:flex flex-col items-center gap-0.5 w-14 flex-shrink-0">
                      {renderEmployeeAvatar(entry.employeeId, 'lg', false)}
                      <span className="text-xs text-center leading-tight">{getEmployeeDisplayName(entry.employeeId)}</span>
                    </div>
                    <span className="md:hidden text-xs">{getEmployeeDisplayName(entry.employeeId)}</span>
                  </div>
                ))}
              </div>
            )}
          </td>
          <td className="text-sm sm:text-base">
            {meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment'
              ? (meeting.meeting_location || '—')
              : (meeting.meeting_location === '--' ? '--' : (meeting.location || meeting.meeting_location || getLegacyMeetingLocation(meeting.meeting_location_id) || 'N/A'))}
          </td>
          <td>
            <div className="flex items-center justify-center">
              {getCalendarMeetingStatusBadge(meeting, lead)}
            </div>
          </td>
          <td>
            <div className="flex flex-row items-center gap-1 sm:gap-2">
              {meeting.calendar_type !== 'staff' && (
                <label
                  className="cursor-pointer"
                  onClick={e => e.stopPropagation()}
                  title="Toggle meeting confirmation"
                >
                  <input
                    type="checkbox"
                    className={`toggle toggle-primary toggle-xs sm:toggle-sm ${meetingConfirmationLoadingId === meeting.id ? 'opacity-60' : ''}`}
                    checked={getMeetingConfirmationState(meeting)}
                    onChange={e => {
                      e.stopPropagation();
                      handleMeetingConfirmationToggle(meeting);
                    }}
                    disabled={meetingConfirmationLoadingId === meeting.id}
                    aria-label="Meeting confirmed"
                  />
                </label>
              )}
              {/* Only show join button if location ID is in the allowed list from SQL file, OR if it's Teams with teams_meeting_url */}
              {(() => {
                // Get location ID - try meeting_location_id first (for legacy leads), then look up by name
                let locationIdNum: number | null = null;
                if (meeting.meeting_location_id) {
                  locationIdNum = typeof meeting.meeting_location_id === 'string'
                    ? parseInt(meeting.meeting_location_id, 10)
                    : (typeof meeting.meeting_location_id === 'number' ? meeting.meeting_location_id : null);
                }
                // If no ID, try to look up by location name
                const locationName = getMeetingLocationName(meeting.meeting_location || meeting.location);
                if (locationIdNum === null && locationName && locationName !== 'N/A') {
                  locationIdNum = meetingLocationNameToId[locationName] || null;
                }

                // Check if location ID is in the allowed list
                const hasAllowedLocationId = locationIdNum !== null && meetingLocationIdsWithLink.has(locationIdNum);

                // Also show for Teams meetings that have a teams_meeting_url
                const isTeamsWithUrl = locationName && locationName.toLowerCase() === 'teams' && !!meeting.teams_meeting_url;
                const hasCustomLink = !!meeting.custom_link;
                const hasCustomAddress = !!meeting.custom_address;

                // Also show for staff meetings (they have teams_meeting_url)
                const isStaffMeeting = meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment';

                return hasAllowedLocationId || isTeamsWithUrl || isStaffMeeting || hasCustomLink || hasCustomAddress;
              })() && (
                  <>
                    {getMeetingJoinUrl(meeting) ? (
                      <MeetingJoinLinkMenu
                        meeting={meeting}
                        getMeetingJoinUrl={getMeetingJoinUrl}
                        copyTextToClipboard={copyTextToClipboard}
                        buttonClassName="btn btn-primary btn-xs sm:btn-sm"
                        iconClassName="w-3 h-3 sm:w-4 sm:h-4"
                      />
                    ) : null}
                    {meeting.custom_address && (
                      <button
                        className="btn btn-outline btn-secondary btn-xs sm:btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCustomAddress(meeting.custom_address);
                          setIsCustomAddressModalOpen(true);
                        }}
                        title="View Custom Address"
                      >
                        <MapPinIcon className="w-3 h-3 sm:w-4 sm:h-4" />
                      </button>
                    )}
                  </>
                )}
              {/* Show edit button for internal (staff) / recruitment meetings */}
              {(meeting.calendar_type === 'staff' || meeting.calendar_type === 'recruitment') && (
                <button
                  className="btn btn-warning btn-xs sm:btn-sm"
                  title={meeting.calendar_type === 'recruitment' ? 'Edit Interview Meeting' : 'Edit Staff Meeting'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStaffMeeting(meeting);
                    setIsStaffMeetingEditModalOpen(true);
                  }}
                >
                  <PencilIcon className="w-4 h-4" />
                </button>
              )}
              {/* Add guest button for active_client and potential_client meetings */}
              {(meeting.calendar_type === 'active_client' || meeting.calendar_type === 'potential_client') && (
                <button
                  className="btn btn-outline btn-primary btn-xs sm:btn-sm"
                  title="Add Guest"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedMeetingForGuest(meeting);
                    // Determine which guest slot to fill (extern1 or extern2)
                    const hasGuest1 = meeting.extern1 && meeting.extern1 !== '--' && meeting.extern1 !== '';
                    const hasGuest2 = meeting.extern2 && meeting.extern2 !== '--' && meeting.extern2 !== '';
                    if (!hasGuest1) {
                      setGuestSelectionType('extern1');
                    } else if (!hasGuest2) {
                      setGuestSelectionType('extern2');
                    } else {
                      // Both slots filled, allow replacing either
                      setGuestSelectionType('extern1'); // Default to Guest 1
                    }
                    setIsGuestSelectionModalOpen(true);
                  }}
                >
                  <PlusIcon className="w-3 h-3 sm:w-4 sm:h-4" />
                </button>
              )}
              {meeting.calendar_type !== 'staff' && meeting.calendar_type !== 'recruitment' && hasCollapsibleBoxContent && (
                <button
                  className="btn btn-ghost btn-circle btn-xs sm:btn-sm text-primary"
                  title={isBoxExpanded ? 'Less' : 'More'}
                  aria-label={isBoxExpanded ? 'Less' : 'More'}
                  onClick={(e) => toggleMeetingBoxExpanded(meeting.id, e)}
                >
                  <ChevronDownIcon className={`w-4 h-4 sm:w-5 sm:h-5 transition-transform ${isBoxExpanded ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
          </td>
        </tr>

        {/* Expanded Details Row (staff uses participants modal, not inline expand) */}
        {
          isBoxExpanded && meeting.calendar_type !== 'staff' && meeting.calendar_type !== 'recruitment' && (
            <tr className="calendar-page-meeting-row calendar-page-meeting-row--expanded-block">
              <td colSpan={10} className="p-0">
                <div className="bg-base-100/50 p-4 border-t border-base-200/80">
                  {expandedData.loading ? (
                    <div className="flex justify-center items-center py-4">
                      <span className="loading loading-spinner loading-md"></span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Staff */}
                      {meeting.calendar_type !== 'staff' && (
                        <div className="bg-base-200/50 p-4 rounded-lg">
                          <h5 className="font-semibold text-base text-base-content/90 mb-3">Staff</h5>
                          <div className="space-y-3">
                            <div className="flex items-center gap-2">
                              <span className="text-base text-base-content/70">Scheduler:</span>
                              <div className="flex items-center gap-2">
                                {renderEmployeeAvatar(lead.scheduler_id || lead.scheduler || meeting.scheduler, 'sm', false)}
                                <span className="text-base text-base-content/90 font-medium">
                                  {getEmployeeDisplayName(lead.scheduler || meeting.scheduler) || '---'}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-base text-base-content/70">Expert:</span>
                              <div className="flex items-center gap-2">
                                {renderEmployeeAvatar(lead.expert_id || lead.expert || meeting.expert, 'sm', false)}
                                <span className="text-base text-base-content/90 font-medium">
                                  {(() => {
                                    const expertId = lead.expert_id || meeting.expert_id || meeting.expert;
                                    const expertDisplayName = expertId ? getEmployeeDisplayName(expertId) : null;
                                    if (expertDisplayName && expertDisplayName !== expertId?.toString() && expertDisplayName !== '--') {
                                      return expertDisplayName;
                                    }
                                    return lead.expert && typeof lead.expert === 'string' && isNaN(Number(lead.expert))
                                      ? lead.expert
                                      : (expertDisplayName || '---');
                                  })()}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      {/* Info */}
                      <div className="bg-base-200/50 p-5 rounded-lg">
                        <h5 className="font-semibold text-lg text-base-content/90 mb-3">Info</h5>
                        <div className="flex flex-col gap-3">
                          {/* Expert Opinion Status */}
                          {meeting.calendar_type !== 'staff' && (() => {
                            // For NEW leads: use eligibility_status field (text values)
                            // For LEGACY leads: use expert_examination field (numeric values)
                            if (lead.lead_type !== 'legacy') {
                              const eligibilityStatus = lead.eligibility_status;

                              if (!eligibilityStatus || eligibilityStatus === '') {
                                return (
                                  <div className="flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Expert opinion not checked">
                                      <QuestionMarkCircleIcon className="w-5 h-5" />
                                    </span>
                                    <span className="text-base">Expert opinion not checked</span>
                                  </div>
                                );
                              }

                              if (eligibilityStatus === 'not_feasible') {
                                return (
                                  <div className="flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Not Feasible">
                                      <XCircleIcon className="w-5 h-5" />
                                    </span>
                                    <span className="text-base">Not Feasible</span>
                                  </div>
                                );
                              } else if (eligibilityStatus === 'feasible_no_check') {
                                return (
                                  <div className="flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Feasible (no check)">
                                      <CheckCircleIcon className="w-5 h-5" />
                                    </span>
                                    <span className="text-base">Feasible (no check)</span>
                                  </div>
                                );
                              } else if (eligibilityStatus === 'feasible_with_check') {
                                return (
                                  <div className="flex items-center gap-2">
                                    <span className="w-7 h-7 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Feasible (with check)">
                                      <ExclamationTriangleIcon className="w-5 h-5" />
                                    </span>
                                    <span className="text-base">Feasible (with check)</span>
                                  </div>
                                );
                              }

                              return (
                                <div className="flex items-center gap-2">
                                  <span className="w-5 h-5 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Expert opinion not checked">
                                    <QuestionMarkCircleIcon className="w-3 h-3" />
                                  </span>
                                  <span className="text-sm">Expert opinion not checked</span>
                                </div>
                              );
                            }

                            const expertExamination = lead.expert_examination;

                            if (!expertExamination || expertExamination === 0 || expertExamination === '0') {
                              return (
                                <div className="flex items-center gap-2">
                                  <span className="w-5 h-5 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Expert opinion not checked">
                                    <QuestionMarkCircleIcon className="w-3 h-3" />
                                  </span>
                                  <span className="text-sm">Expert opinion not checked</span>
                                </div>
                              );
                            }

                            if (expertExamination === 1 || expertExamination === '1') {
                              return (
                                <div className="flex items-center gap-2">
                                  <span className="w-7 h-7 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Not Feasible">
                                    <XCircleIcon className="w-5 h-5" />
                                  </span>
                                  <span className="text-sm">Not Feasible</span>
                                </div>
                              );
                            } else if (expertExamination === 5 || expertExamination === '5') {
                              return (
                                <div className="flex items-center gap-2">
                                  <span className="w-7 h-7 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Feasible (further check)">
                                    <ExclamationTriangleIcon className="w-5 h-5" />
                                  </span>
                                  <span className="text-base">Feasible (further check)</span>
                                </div>
                              );
                            } else if (expertExamination === 8 || expertExamination === '8') {
                              return (
                                <div className="flex items-center gap-2">
                                  <span className="w-7 h-7 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Feasible (no check)">
                                    <CheckCircleIcon className="w-5 h-5" />
                                  </span>
                                  <span className="text-sm">Feasible (no check)</span>
                                </div>
                              );
                            }

                            return (
                              <div className="flex items-center gap-2">
                                <span className="w-7 h-7 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-sm" title="Expert opinion status unknown">
                                  <QuestionMarkCircleIcon className="w-5 h-5" />
                                </span>
                                <span className="text-base">Expert opinion status unknown</span>
                              </div>
                            );
                          })()}
                          {isNotFirstMeeting(meeting) && (
                            <div className="flex items-center gap-2">
                              <FireIcon className="w-5 h-5 text-orange-500" />
                              <span className="text-base">Another meeting</span>
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <span className={`font-bold text-base ${probabilityColor}`}>
                              {(() => {
                                if (meeting.attendance_probability && ['Low', 'Medium', 'High', 'Very High'].includes(meeting.attendance_probability)) {
                                  return meeting.attendance_probability;
                                }
                                else if (typeof probabilityNumber === 'number' && !isNaN(probabilityNumber)) {
                                  if (probabilityNumber >= 80) return 'Very High';
                                  else if (probabilityNumber >= 60) return 'High';
                                  else if (probabilityNumber >= 40) return 'Medium';
                                  else return 'Low';
                                }
                                return 'N/A';
                              })()}
                              {typeof probabilityNumber === 'number' && !isNaN(probabilityNumber) ? ` (${probabilityNumber}%)` : ''}
                            </span>
                          </div>
                          {((meeting.location || meeting.meeting_location || getLegacyMeetingLocation(meeting.meeting_location_id))?.toLowerCase().includes('tlv with parking')) && (
                            <div className="flex items-center gap-2">
                              <TruckIcon className="w-5 h-5 text-blue-600" />
                              <span className="text-base">{getLegacyCarNumber(meeting) ? `Car: ${getLegacyCarNumber(meeting)}` : 'TLV with parking'}</span>
                            </div>
                          )}
                          {((meeting.lead && meeting.lead.meeting_collection_id) || meeting.legacy_lead?.meeting_collection_id) && (
                            <div className="flex items-center gap-2">
                              <CurrencyDollarIcon className="w-5 h-5 text-green-600" />
                              <span className="text-base">Paid meeting</span>
                            </div>
                          )}
                          {(meeting.complexity === 'Complex' || getLegacyMeetingComplexity(meeting.meeting_complexity) === 'Complex') && (
                            <div className="flex items-center gap-2">
                              <BookOpenIcon className="w-5 h-5 text-purple-600" />
                              <span className="text-base">Complex</span>
                            </div>
                          )}
                        </div>
                      </div>
                      {/* Notes */}
                      <div className="bg-base-200/50 p-5 rounded-lg">
                        <div className="flex items-center justify-between mb-3">
                          <h5 className="font-semibold text-lg text-base-content/90">Notes</h5>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedMeetingForNotes(meeting);
                              setIsNotesModalOpen(true);
                            }}
                            className="btn btn-sm btn-outline btn-primary"
                          >
                            View All
                          </button>
                        </div>
                        <div className="space-y-2 max-h-60 overflow-y-auto">
                          {Array.isArray(expandedData.expert_notes) && expandedData.expert_notes.length > 0 ? (
                            <div>
                              <h6 className="text-sm font-semibold text-base-content/70 mb-2">Expert Notes</h6>
                              {expandedData.expert_notes.slice(0, 2).map((note: any) => (
                                <div key={note.id} className="bg-base-200 p-2 rounded text-sm mb-1">
                                  <p className="text-base-content/90 whitespace-pre-wrap line-clamp-2">{note.content}</p>
                                </div>
                              ))}
                              {expandedData.expert_notes.length > 2 && (
                                <p className="text-sm text-base-content/60 italic">+{expandedData.expert_notes.length - 2} more notes</p>
                              )}
                            </div>
                          ) : null}
                          {Array.isArray(expandedData.handler_notes) && expandedData.handler_notes.length > 0 ? (
                            <div>
                              <h6 className="text-sm font-semibold text-base-content/70 mb-2">Handler Notes</h6>
                              {expandedData.handler_notes.slice(0, 2).map((note: any) => (
                                <div key={note.id} className="bg-base-200 p-2 rounded text-sm mb-1">
                                  <p className="text-base-content/90 whitespace-pre-wrap line-clamp-2">{note.content}</p>
                                </div>
                              ))}
                              {expandedData.handler_notes.length > 2 && (
                                <p className="text-sm text-base-content/60 italic">+{expandedData.handler_notes.length - 2} more notes</p>
                              )}
                            </div>
                          ) : null}
                          {expandedData.facts ? (
                            <div>
                              <h6 className="text-sm font-semibold text-base-content/70 mb-2">Facts of Case</h6>
                              <p className="text-sm text-base-content/90 whitespace-pre-wrap line-clamp-3">{expandedData.facts}</p>
                            </div>
                          ) : null}
                          {!expandedData.expert_notes?.length && !expandedData.handler_notes?.length && !expandedData.facts && (
                            <p className="text-base text-base-content/70">No notes available.</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </td>
            </tr>
          )
        }

      </React.Fragment >
    );
  };


  return (
    <div className="calendar-page-mobile-root text-base max-md:min-h-[calc(100dvh-5rem)] max-md:w-full max-md:max-w-full max-md:min-w-0 max-md:overflow-x-hidden bg-gray-100 max-md:px-0 max-md:pt-2 max-md:pb-0 px-4 pb-4 pt-2 md:flex md:h-full md:min-h-0 md:flex-col md:overflow-hidden md:p-6 md:pb-0 lg:p-8 lg:pb-0">
      <style>
        {`
          .hide-scrollbar {
            -ms-overflow-style: none;  /* Internet Explorer 10+ */
            scrollbar-width: none;  /* Firefox */
          }
          .hide-scrollbar::-webkit-scrollbar { 
            display: none;  /* Safari and Chrome */
          }
          @media (max-width: 767px) {
            .calendar-page-mobile-root {
              overflow-x: hidden;
              max-width: 100%;
              overscroll-behavior-x: none;
            }
            .calendar-page-chrome-scroll {
              margin-top: 0 !important;
              padding-top: 0 !important;
            }
            .calendar-page-meetings-wrap {
              margin-top: 0 !important;
              padding-top: 0 !important;
            }
            .calendar-page-meetings-wrap table.calendar-page-meetings-table {
              margin-top: 0 !important;
            }
            .calendar-page-meetings-wrap table > thead > tr.calendar-page-meetings-head-row > th {
              padding-top: 0.5rem !important;
              padding-bottom: 0.25rem !important;
            }
            .calendar-page-mobile-root .calendar-meetings-cards-track {
              width: 100%;
              max-width: 100%;
              overflow-x: hidden;
            }
            .calendar-page-mobile-root .calendar-meetings-cards-scroll {
              width: 100%;
              max-width: 100%;
              overflow-x: auto;
              overscroll-behavior-x: contain;
              -webkit-overflow-scrolling: touch;
            }
          }
        `}
      </style>

      <MobileBottomSheet
        open={isCustomAddressModalOpen}
        onClose={() => setIsCustomAddressModalOpen(false)}
        title="Custom Address"
        zIndex={90}
        footer={
          <div className="flex justify-end p-4">
            <button
              type="button"
              className="btn btn-primary w-full max-md:min-h-12 md:w-auto"
              onClick={() => setIsCustomAddressModalOpen(false)}
            >
              Close
            </button>
          </div>
        }
      >
        <div className="px-4 py-4 md:px-6 text-base whitespace-pre-wrap break-words text-gray-800">
          {selectedCustomAddress || 'No address provided'}
        </div>
      </MobileBottomSheet>
      {/* Fixed top: filters + date navigation (desktop) */}
      <div className="calendar-page-chrome-top z-30 w-full flex-shrink-0 bg-gray-100 max-md:sticky max-md:top-0 max-md:z-40 md:sticky md:top-0 md:flex md:flex-col md:gap-2">
      {/* Filters - desktop only; on mobile moved to modal. The toggle button lives
          in the date-navigation row next to the clock icon (see below). */}
      <div className="mb-6 w-full hidden md:block md:mb-0">
        {showDesktopFilters && (
          <div id="calendar-desktop-filters" className="flex flex-wrap gap-4 w-full">
            <div className="flex flex-1 min-w-[260px] items-center gap-3 bg-white border border-base-200 rounded-xl p-3 shadow-sm">
              <FunnelIcon className="w-5 h-5 text-gray-500" />
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <input
                  type="date"
                  className="input input-bordered flex-1 min-w-[120px]"
                  value={fromDate}
                  onChange={(e) => {
                    setFromDate(e.target.value);
                  }}
                  title="From Date"
                />
                <span className="text-gray-400 font-semibold">to</span>
                <input
                  type="date"
                  className="input input-bordered flex-1 min-w-[120px]"
                  value={toDate}
                  onChange={(e) => {
                    setToDate(e.target.value);
                  }}
                  title="To Date"
                />
                <button
                  onClick={handleShowButton}
                  className="btn btn-primary btn-sm w-full sm:w-auto"
                  title="Apply Date Filter and Load Legacy Meetings"
                >
                  Show
                </button>
              </div>
            </div>
            <div className="flex flex-1 min-w-[220px] items-center gap-3 bg-white border border-base-200 rounded-xl p-3 shadow-sm">
              <UserIcon className="w-5 h-5 text-gray-500" />
              <div className="relative flex-1" ref={staffDropdownRef}>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="All staff"
                  value={staffSearchTerm}
                  onFocus={() => setShowStaffDropdown(true)}
                  onChange={(e) => {
                    const value = e.target.value;
                    setStaffSearchTerm(value);
                    setShowStaffDropdown(true);
                    if (!value.trim()) {
                      setSelectedStaff('');
                    }
                  }}
                />
                {showStaffDropdown && (
                  <div className="absolute z-30 mt-2 w-full bg-white border border-gray-200 rounded-xl shadow-lg max-h-64 overflow-auto">
                    <button
                      type="button"
                      className="w-full text-left px-4 py-2 text-sm text-gray-600 hover:bg-gray-100"
                      onClick={() => {
                        setSelectedStaff('');
                        setStaffSearchTerm('');
                        setShowStaffDropdown(false);
                      }}
                    >
                      All Staff
                    </button>
                    {filteredStaffOptions.length > 0 ? (
                      filteredStaffOptions.map((staffName, index) => (
                        <button
                          key={`${staffName}-${index}`}
                          type="button"
                          className="w-full text-left px-4 py-2 text-sm hover:bg-gray-100"
                          onClick={() => handleStaffSelect(staffName)}
                        >
                          {staffName}
                        </button>
                      ))
                    ) : (
                      <div className="px-4 py-3 text-sm text-gray-500">
                        No matches
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-1 min-w-[220px] items-center gap-3 bg-white border border-base-200 rounded-xl p-3 shadow-sm">
              <CalendarIcon className="w-5 h-5 text-gray-500" />
              <select
                className="select select-bordered flex-1"
                value={selectedMeetingType}
                onChange={(e) =>
                  setSelectedMeetingType(e.target.value as CalendarMeetingTypeFilter)
                }
              >
                <option value="all">All Meetings</option>
                <option value="potential">Potential Clients</option>
                <option value="active">Active Clients</option>
                <option value="staff">Staff Meetings</option>
                <option value="paid">Paid Meetings</option>
                <option value="physical">Physical meetings</option>
                <option value="online">Online meetings</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Mobile: filter FAB hidden - filters opened via action dropdown (action button is stacked on this spot) */}

      {/* Mobile: filters bottom sheet (date, staff, meeting type) */}
      <div className="md:hidden">
        <MobileBottomSheet
          open={showMobileFiltersModal}
          onClose={() => setShowMobileFiltersModal(false)}
          title="Filters"
          zIndex={100}
          contentClassName="px-4 py-4 flex flex-col gap-4"
          footer={
            <button
              type="button"
              className="mx-4 mt-2 flex h-12 w-[calc(100%-2rem)] items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-content active:opacity-90"
              onClick={() => setShowMobileFiltersModal(false)}
            >
              Done
            </button>
          }
        >
            {/* Date filter */}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-base-content/70">Date range</span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  className="input input-bordered flex-1 min-w-0"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  title="From Date"
                />
                <span className="text-gray-400 font-semibold">to</span>
                <input
                  type="date"
                  className="input input-bordered flex-1 min-w-0"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  title="To Date"
                />
              </div>
              <button
                onClick={() => {
                  handleShowButton();
                  setShowMobileFiltersModal(false);
                }}
                className="btn btn-primary btn-sm w-full"
              >
                Show
              </button>
            </div>
            {/* Staff filter */}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-base-content/70">Staff</span>
              <div className="relative" ref={staffDropdownModalRef}>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="All staff"
                  value={staffSearchTerm}
                  onFocus={() => setShowStaffDropdown(true)}
                  onChange={(e) => {
                    const value = e.target.value;
                    setStaffSearchTerm(value);
                    setShowStaffDropdown(true);
                    if (!value.trim()) setSelectedStaff('');
                  }}
                />
                {showStaffDropdown && (
                  <div className="absolute z-10 mt-2 w-full bg-base-100 border border-base-200 rounded-xl shadow-lg max-h-48 overflow-auto">
                    <button
                      type="button"
                      className="w-full text-left px-4 py-2 text-sm hover:bg-base-200"
                      onClick={() => {
                        setSelectedStaff('');
                        setStaffSearchTerm('');
                        setShowStaffDropdown(false);
                      }}
                    >
                      All Staff
                    </button>
                    {filteredStaffOptions.length > 0 ? (
                      filteredStaffOptions.map((staffName, index) => (
                        <button
                          key={`modal-${staffName}-${index}`}
                          type="button"
                          className="w-full text-left px-4 py-2 text-sm hover:bg-base-200"
                          onClick={() => {
                            handleStaffSelect(staffName);
                          }}
                        >
                          {staffName}
                        </button>
                      ))
                    ) : (
                      <div className="px-4 py-3 text-sm text-base-content/60">No matches</div>
                    )}
                  </div>
                )}
              </div>
            </div>
            {/* Meeting type filter */}
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-base-content/70">Meeting type</span>
              <select
                className="select select-bordered w-full"
                value={selectedMeetingType}
              onChange={(e) =>
                setSelectedMeetingType(e.target.value as CalendarMeetingTypeFilter)
              }
              >
                <option value="all">All Meetings</option>
                <option value="potential">Potential Clients</option>
                <option value="active">Active Clients</option>
                <option value="staff">Staff Meetings</option>
                <option value="paid">Paid Meetings</option>
              <option value="physical">Physical meetings</option>
              <option value="online">Online meetings</option>
              </select>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-circle self-end"
              onClick={exportMeetingsToExcel}
              title="Export meetings to Excel"
              aria-label="Export meetings to Excel"
            >
              <FaFileExcel className="w-6 h-6 text-green-600" />
            </button>
        </MobileBottomSheet>
      </div>


      {/* Date navigation: centered on mobile, sits flush above meeting list */}
      <div className="max-md:flex max-md:w-full max-md:justify-center max-md:px-4 max-md:pb-0 md:contents">
      <div
        className="calendar-date-bar-mobile flex items-center justify-between gap-2 md:gap-4 md:mb-0 rounded-full bg-white/90 dark:bg-base-300/90 backdrop-blur-xl border border-gray-200/80 dark:border-base-content/10 shadow-xl px-4 py-3 md:px-6 md:py-3.5 md:rounded-xl md:bg-white md:backdrop-blur-none md:border md:border-base-200 md:shadow-sm md:static w-full max-md:max-w-lg md:max-w-none md:mx-0"
      >
        <div className="hidden min-w-0 flex-shrink-0 items-center md:flex">
          <div className="hidden md:flex md:items-center md:gap-2.5 md:leading-tight">
            <div className="flex items-center gap-1.5">
              <span
                className="inline-flex min-w-[1.75rem] h-7 items-center justify-center rounded-full px-2 text-sm font-bold text-white"
                style={{ backgroundColor: '#3b28c7' }}
              >
                {clientMeetingCount}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">client</span>
            </div>
            <span className="text-gray-300 font-light select-none" aria-hidden>
              |
            </span>
            <div className="flex items-center gap-1.5">
              <span className="inline-flex min-w-[1.75rem] h-7 items-center justify-center rounded-full bg-gray-500 px-2 text-sm font-bold text-white">
                {staffMeetingCount}
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">IM</span>
            </div>
            <span className="text-gray-300 font-light select-none" aria-hidden>
              |
            </span>
            <button
              type="button"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary hover:bg-primary/15"
              title="Client bookings"
              aria-label={
                portalMeetingRequestCount > 0
                  ? `Client bookings (${portalMeetingRequestCount} upcoming)`
                  : 'Client bookings'
              }
              onClick={() => setShowPortalMeetingRequestsModal(true)}
            >
              <CalendarDaysIcon className="h-5 w-5" aria-hidden />
              {portalMeetingRequestCount > 0 ? (
                <span className="absolute -right-1.5 -top-1.5 inline-flex min-h-[1.25rem] min-w-[1.25rem] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-content shadow-sm">
                  {portalMeetingRequestCount > 99 ? '99+' : portalMeetingRequestCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-center gap-2 md:gap-4 flex-1 min-w-0">
          <button
            onClick={goToPreviousDay}
            className="btn btn-circle btn-outline btn-primary btn-md md:btn-md flex-shrink-0"
            title="Previous Day"
          >
            <ChevronLeftIcon className="w-6 h-6 md:w-6 md:h-6" />
          </button>
          <div className="relative flex items-center gap-2 md:gap-3 min-w-0 flex-1 justify-center md:flex-initial" ref={dateRangePickerRef}>
            <button
              type="button"
              className="min-w-0 max-w-[45vw] truncate text-center text-sm font-semibold sm:text-base md:max-w-none md:text-left md:text-lg"
              title="Choose from and to dates"
              aria-expanded={showDateRangePicker}
              aria-haspopup="dialog"
              onClick={() => {
                setFromDate(appliedFromDate);
                setToDate(appliedToDate);
                setShowDateRangePicker((open) => !open);
              }}
            >
              {appliedFromDate === appliedToDate ? (
                (() => {
                  const d = new Date(appliedFromDate);
                  const day = String(d.getDate()).padStart(2, '0');
                  const monthNum = String(d.getMonth() + 1).padStart(2, '0');
                  const weekdayLong = d.toLocaleDateString('en-US', { weekday: 'long' });
                  const weekdayShort = d.toLocaleDateString('en-US', { weekday: 'short' });
                  const monthLong = d.toLocaleDateString('en-US', { month: 'long' });
                  const year = String(d.getFullYear()).slice(-2);
                  return (
                    <>
                      <span className="md:hidden">{weekdayShort}, {day}.{monthNum}.{year}</span>
                      <span className="hidden md:inline">{weekdayLong}, {day}. {monthLong} {year}</span>
                    </>
                  );
                })()
              ) : (
                (() => {
                  const fmt = (dateStr: string, short: boolean) => {
                    const d = new Date(dateStr);
                    const day = String(d.getDate()).padStart(2, '0');
                    const monthNum = String(d.getMonth() + 1).padStart(2, '0');
                    const year = String(d.getFullYear()).slice(-2);
                    if (short) return `${day}/${monthNum}/${year}`;
                    const month = d.toLocaleDateString('en-US', { month: 'long' });
                    return `${day}. ${month} ${year}`;
                  };
                  return (
                    <>
                      <span className="md:hidden">{fmt(appliedFromDate, true)} – {fmt(appliedToDate, true)}</span>
                      <span className="hidden md:inline">{fmt(appliedFromDate, false)} - {fmt(appliedToDate, false)}</span>
                    </>
                  );
                })()
              )}
            </button>
            {showDateRangePicker && (
              <div
                role="dialog"
                aria-label="From and to dates"
                className="absolute left-1/2 top-full z-[80] mt-2 w-72 -translate-x-1/2 rounded-2xl border border-gray-200 bg-white p-3 text-left shadow-xl"
              >
                <div className="flex flex-col gap-2">
                  <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    From
                    <input
                      type="date"
                      className="input input-bordered input-sm w-full font-normal normal-case tracking-normal"
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    To
                    <input
                      type="date"
                      className="input input-bordered input-sm w-full font-normal normal-case tracking-normal"
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm mt-1 w-full"
                    onClick={() => {
                      handleShowButton();
                      setShowDateRangePicker(false);
                    }}
                  >
                    Show
                  </button>
                </div>
              </div>
            )}
            <button
              onClick={goToToday}
              className="hidden md:inline-flex btn btn-sm btn-primary flex-shrink-0"
              title="Go to Today"
            >
              Today
            </button>
          </div>
          <button
            onClick={goToNextDay}
            className="btn btn-circle btn-outline btn-primary btn-md md:btn-md flex-shrink-0"
            title="Next Day"
          >
            <ChevronRightIcon className="w-6 h-6 md:w-6 md:h-6" />
          </button>
        </div>

        <div className="flex flex-shrink-0 items-center gap-1" ref={actionMenuDropdownRef}>
          <CalendarLeadFilterSearch
            value={calendarLeadFilterQuery}
            onChange={setCalendarLeadFilterQuery}
            loading={calendarGlobalSearchLoading}
            className="hidden md:flex"
          />
          <Link
            to="/calendar/internal-meeting-documents"
            className="btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80 hidden md:inline-flex"
            title="Internal meeting documents"
            aria-label="Internal meeting documents"
          >
            <FolderIcon className="h-6 w-6 md:h-6 md:w-6" />
          </Link>
          <button
            type="button"
            className={`hidden md:inline-flex btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80 ${showDesktopFilters ? 'bg-[#4418C4]/15' : ''}`}
            title={showDesktopFilters ? 'Hide filters' : 'Show filters'}
            aria-label={showDesktopFilters ? 'Hide filters' : 'Show filters'}
            aria-pressed={showDesktopFilters}
            aria-expanded={showDesktopFilters}
            aria-controls="calendar-desktop-filters"
            onClick={(e) => {
              e.stopPropagation();
              setShowDesktopFilters((v) => !v);
            }}
          >
            <FunnelIcon className="h-5 w-5 md:h-6 md:w-6" style={{ color: '#3b28c7' }} />
          </button>
          <button
            type="button"
            className="hidden md:inline-flex btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80"
            title="Scroll to current time"
            aria-label="Scroll to current time"
            onClick={(e) => {
              e.stopPropagation();
              scrollToCurrentTimeLine();
            }}
          >
            <ClockIcon className="h-5 w-5 text-red-500 md:h-6 md:w-6" />
          </button>
          <button
            type="button"
            className="hidden md:inline-flex btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80"
            title="Export meetings to Excel"
            aria-label="Export meetings to Excel"
            onClick={(e) => {
              e.stopPropagation();
              exportMeetingsToExcel();
            }}
          >
            <FaFileExcel className="h-5 w-5 text-green-600 md:h-6 md:w-6" />
          </button>
          <button
            type="button"
            className={`hidden md:inline-flex btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80 ${selectedMeetingType === 'staff' ? 'bg-[#4418C4]/15' : ''}`}
            title={selectedMeetingType === 'staff' ? 'Show all meeting types' : 'Internal meetings only (IM)'}
            aria-label={selectedMeetingType === 'staff' ? 'Show all meeting types' : 'Internal meetings only (IM)'}
            aria-pressed={selectedMeetingType === 'staff'}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedMeetingType((prev) => (prev === 'staff' ? 'all' : 'staff'));
            }}
          >
            <UserGroupIcon className="h-5 w-5 md:h-6 md:w-6" style={{ color: '#3b28c7' }} />
          </button>
          <button
            type="button"
            className={`hidden md:inline-flex btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80 ${showDepartmentFooter ? 'bg-[#4418C4]/15' : ''}`}
            title={showDepartmentFooter ? 'Hide departments & totals' : 'Show departments & totals'}
            aria-label={showDepartmentFooter ? 'Hide departments & totals' : 'Show departments & totals'}
            aria-pressed={showDepartmentFooter}
            onClick={(e) => {
              e.stopPropagation();
              setShowDepartmentFooter((open) => !open);
            }}
          >
            <BuildingOfficeIcon className="h-5 w-5 md:h-6 md:w-6" style={{ color: '#3b28c7' }} />
          </button>
          <button
            type="button"
            className="btn btn-circle btn-ghost border-0 shadow-none btn-md md:btn-lg hover:bg-gray-100/80"
            title="Actions"
            aria-label="Actions"
            onClick={(e) => {
              e.stopPropagation();
              setShowActionMenuDropdown(!showActionMenuDropdown);
            }}
          >
            <EllipsisVerticalIcon className="h-5 w-5 md:w-6 md:h-6" style={{ color: '#3b28c7' }} />
          </button>
        </div>
      </div>
      </div>
      </div>

      {showActionMenuDropdown && actionDropdownPosition && createPortal(
        <div
          data-action-dropdown
          className="w-56 bg-white border border-gray-200 rounded-xl shadow-2xl overflow-hidden"
          style={{
            position: 'fixed',
            top: actionDropdownPosition.top,
            right: actionDropdownPosition.right,
            zIndex: 9999,
          }}
        >
          <div className="py-2">
            <div className="md:hidden px-3 pb-2">
              <label className="relative flex items-center">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" aria-hidden />
                <input
                  type="search"
                  value={calendarLeadFilterQuery}
                  onChange={(e) => setCalendarLeadFilterQuery(e.target.value)}
                  placeholder="Search leads & clients"
                  aria-label="Search all calendar leads and clients"
                  className="input input-bordered input-sm h-10 w-full rounded-full bg-white pl-9 pr-8"
                />
                {calendarGlobalSearchLoading ? (
                  <span className="absolute right-2 inline-flex h-6 w-6 items-center justify-center">
                    <span className="loading loading-spinner loading-xs text-primary" />
                  </span>
                ) : null}
              </label>
            </div>
            <button
              type="button"
              className="md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                goToToday();
                setShowActionMenuDropdown(false);
              }}
            >
              <CalendarIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">Today</span>
            </button>
            <button
              type="button"
              className="md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                setShowPortalMeetingRequestsModal(true);
                setShowActionMenuDropdown(false);
              }}
            >
              <CalendarDaysIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">
                Client bookings{portalMeetingRequestCount > 0 ? ` (${portalMeetingRequestCount > 99 ? '99+' : portalMeetingRequestCount})` : ''}
              </span>
            </button>
            <Link
              to="/calendar/internal-meeting-documents"
              className="md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => setShowActionMenuDropdown(false)}
            >
              <FolderIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">Internal meeting documents</span>
            </Link>
            <div className="md:hidden border-t border-gray-100 my-1" aria-hidden />
            <button
              type="button"
              className="md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                scrollToCurrentTimeLine();
                setShowActionMenuDropdown(false);
              }}
            >
              <ClockIcon className="w-5 h-5 text-red-500" />
              <span className="text-sm font-semibold text-gray-700">Go to current time</span>
            </button>
            <button
              type="button"
              className={`md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3 ${selectedMeetingType === 'staff' ? 'bg-[#4418C4]/10' : ''}`}
              onClick={() => {
                setSelectedMeetingType((prev) => (prev === 'staff' ? 'all' : 'staff'));
                setShowActionMenuDropdown(false);
              }}
            >
              <UserGroupIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">
                {selectedMeetingType === 'staff' ? 'Show all meeting types' : 'Internal meetings only (IM)'}
              </span>
            </button>
            <button
              type="button"
              className={`md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3 ${showDepartmentFooter ? 'bg-[#4418C4]/10' : ''}`}
              onClick={() => {
                setShowDepartmentFooter((open) => !open);
                setShowActionMenuDropdown(false);
              }}
            >
              <BuildingOfficeIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">
                {showDepartmentFooter ? 'Hide departments & totals' : 'Show departments & totals'}
              </span>
            </button>
            <div className="md:hidden border-t border-gray-100 my-1" aria-hidden />
            <button
              className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                openAssignStaffModal();
                setShowActionMenuDropdown(false);
              }}
            >
              <UserGroupIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">Assign Staff</span>
            </button>
            <button
              className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                setSelectedDateForMeeting(new Date());
                setSelectedTimeForMeeting('09:00');
                setIsTeamsMeetingModalOpen(true);
                setShowActionMenuDropdown(false);
              }}
            >
              <VideoCameraIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">Create Internal Meeting</span>
            </button>
            <button
              className={`w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3 ${reminderSelectionMode ? 'bg-[#4418C4]/10' : ''}`}
              onClick={() => {
                if (reminderSelectionMode) {
                  exitReminderSelectionMode();
                } else {
                  // Checkboxes only exist in the list view.
                  setViewMode('list');
                  setReminderSelectionMode(true);
                }
                setShowActionMenuDropdown(false);
              }}
            >
              <BellAlertIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">
                {reminderSelectionMode ? 'Cancel reminder selection' : 'Select leads for reminders'}
              </span>
            </button>
            <button
              className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                setViewMode(viewMode === 'cards' ? 'list' : 'cards');
                setShowActionMenuDropdown(false);
              }}
            >
              {viewMode === 'cards' ? (
                <Bars3Icon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              ) : (
                <Squares2X2Icon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              )}
              <span className="text-sm font-semibold text-gray-700">{viewMode === 'cards' ? 'Switch to List View' : 'Switch to Card View'}</span>
            </button>
            <button
              className="md:hidden w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors flex items-center gap-3"
              onClick={() => {
                setShowMobileFiltersModal(true);
                setShowActionMenuDropdown(false);
              }}
            >
              <FunnelIcon className="w-5 h-5" style={{ color: '#3b28c7' }} />
              <span className="text-sm font-semibold text-gray-700">Filters</span>
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* Scrollable meetings table / cards */}
      <div
        ref={meetingsScrollRef}
        className="calendar-page-chrome-scroll hide-scrollbar min-h-0 w-full flex-1 max-md:overflow-visible md:overflow-y-auto md:overflow-x-auto"
      >
      <div
        className={
          viewMode === 'cards'
            ? 'max-md:mt-0 md:mt-0 calendar-page-meetings-wrap max-md:overflow-visible max-md:px-0 md:bg-base-200/60 md:rounded-xl md:px-2 md:pt-0 md:pb-3 sm:md:px-3'
            : 'max-md:mt-0 md:mt-0 max-md:mx-4 max-md:rounded-t-xl bg-base-200/60 rounded-xl calendar-page-meetings-wrap hide-scrollbar px-2 pt-0 pb-3 sm:px-3'
        }
      >
        {/* Bulk reminders: selection summary + send, shown while picking rows */}
        {reminderSelectionMode && viewMode === 'list' && (
          <div className="sticky top-0 z-30 flex flex-wrap items-center gap-3 px-3 py-2 mb-1 bg-white border border-[#4418C4]/20 rounded-lg shadow-sm">
            <span className="text-sm font-semibold text-gray-700">
              {selectedReminderRowIds.size} of {remindableMeetings.length} lead
              {remindableMeetings.length === 1 ? '' : 's'} selected
            </span>
            <button
              type="button"
              className="text-sm text-primary hover:underline"
              onClick={() => setSelectedReminderRowIds(new Set(remindableMeetings.map((m) => String(m.id))))}
            >
              Select all
            </button>
            <button
              type="button"
              className="text-sm text-gray-500 hover:underline"
              onClick={() => setSelectedReminderRowIds(new Set())}
            >
              Clear
            </button>
            <div className="flex-1" />
            <button type="button" className="btn btn-sm btn-ghost" onClick={exitReminderSelectionMode}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary gap-2"
              disabled={selectedReminderRowIds.size === 0}
              onClick={() => setShowBulkRemindersDrawer(true)}
            >
              <BellAlertIcon className="w-4 h-4" />
              Send reminders{selectedReminderRowIds.size > 0 ? ` (${selectedReminderRowIds.size})` : ''}
            </button>
          </div>
        )}

        {/* Desktop Table - Show when viewMode is 'list' */}
        {viewMode === 'list' && (
          <table className="calendar-page-meetings-table table w-full md:-mt-3 text-sm sm:text-base md:text-lg">
            <thead className="calendar-page-meetings-thead md:sticky md:top-0 md:z-20">
              <tr className="bg-gray-100 text-sm sm:text-base calendar-page-meetings-head-row md:shadow-sm">
                {reminderSelectionMode && (
                  <th className="w-10">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-primary checkbox-sm"
                      aria-label="Select all leads for reminders"
                      checked={
                        remindableMeetings.length > 0 &&
                        selectedReminderRowIds.size === remindableMeetings.length
                      }
                      onChange={(e) =>
                        setSelectedReminderRowIds(
                          e.target.checked
                            ? new Set(remindableMeetings.map((m) => String(m.id)))
                            : new Set(),
                        )
                      }
                    />
                  </th>
                )}
                <th className="text-gray-500">Type</th>
                <th className="text-gray-500">Time</th>
                <th className="text-gray-500">Lead</th>
                <th className="text-gray-500">Category</th>
                <th className="text-gray-500">Value</th>
                <th className="text-gray-500 w-20 min-w-[5rem]">Participants</th>
                <th className="text-gray-500">Location</th>
                <th className="text-gray-500">Status</th>
                <th className="text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading || calendarGlobalSearchLoading ? (
                <tr><td colSpan={10} className="text-center p-8 text-lg">{calendarGlobalSearchLoading ? 'Searching all meetings…' : 'Loading meetings...'}</td></tr>
              ) : filteredMeetings.length > 0 ? (
                (() => {
                  const todayStr = new Date().toISOString().split('T')[0];
                  const now = new Date();
                  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                  const showNowLine =
                    !isCalendarGlobalLeadSearchActive(calendarLeadFilterQuery) &&
                    appliedFromDate &&
                    appliedToDate &&
                    appliedFromDate <= todayStr &&
                    todayStr <= appliedToDate;
                  const CurrentTimeRow = () => (
                    <tr id="calendar-current-time-line" className="calendar-page-now-line relative z-0">
                      <td colSpan={10} className="p-0 align-middle relative">
                        <div className="relative flex items-center gap-3 py-1.5">
                          <span className="relative z-10 bg-white px-1.5 py-0.5 text-xs font-semibold text-red-600 whitespace-nowrap tabular-nums rounded" style={{ minWidth: '3.5rem' }}>
                            {currentTime}
                          </span>
                          <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-0.5 bg-red-500 rounded-full z-0 pointer-events-none" style={{ boxShadow: '0 0 6px rgba(239,68,68,0.4)' }} />
                        </div>
                      </td>
                    </tr>
                  );
                  if (!showNowLine) return filteredMeetings.map(renderMeetingRow);
                  const result: React.ReactNode[] = [];
                  let nowInserted = false;
                  filteredMeetings.forEach((meeting) => {
                    const time = (meeting.meeting_time || '').slice(0, 5);
                    if (!nowInserted && time > currentTime) {
                      result.push(<CurrentTimeRow key="current-time" />);
                      nowInserted = true;
                    }
                    result.push(renderMeetingRow(meeting));
                  });
                  if (!nowInserted) result.push(<CurrentTimeRow key="current-time" />);
                  return result;
                })()
              ) : isLegacyLoading ? (
                <tr><td colSpan={10} className="text-center p-8 text-lg">
                  <div className="flex items-center justify-center gap-2">
                    <span className="loading loading-spinner loading-sm"></span>
                    Loading meetings...
                  </div>
                </td></tr>
              ) : (
                <tr><td colSpan={10} className="text-center p-8 text-lg">
                  {isCalendarGlobalLeadSearchActive(calendarLeadFilterQuery)
                    ? 'No meetings found matching your search.'
                    : 'No meetings found for the selected filters.'}
                </td></tr>
              )}
            </tbody>
          </table>
        )}

        {/* Cards View - Show when viewMode is 'cards' */}
        {viewMode === 'cards' && (
          <div>
            {isLoading || calendarGlobalSearchLoading ? (
              <div className="text-center p-8">
                <div className="loading loading-spinner loading-lg"></div>
                <p className="mt-4 text-base-content/60">
                  {calendarGlobalSearchLoading ? 'Searching all meetings…' : 'Loading meetings...'}
                </p>
              </div>
            ) : filteredMeetings.length > 0 ? (
              <>
                {/* Mobile: full-width grey track; horizontal scroll only inside (no page pan) */}
                <div className="md:hidden calendar-meetings-cards-track w-full min-w-0">
                  <div className="calendar-meetings-cards-scroll flex gap-4 snap-x snap-mandatory hide-scrollbar scroll-px-5 pl-5 pr-4 py-2">
                    {filteredMeetings.map((meeting) => (
                      <div key={meeting.id} className="flex-shrink-0 w-[22rem] snap-start">
                        {renderMeetingCard(meeting)}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Desktop: Grid Layout */}
                <div className="hidden md:block">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 gap-6 p-6">
                    {filteredMeetings.map(renderMeetingCard)}
                  </div>
                </div>
              </>
            ) : (
              <div className="text-center p-8">
                <div className="text-base-content/60">
                  {isLegacyLoading ? (
                    <>
                      <span className="loading loading-spinner loading-lg mx-auto mb-4"></span>
                      <p className="text-lg font-medium">Loading legacy meetings...</p>
                      <p className="text-sm">Please wait while we fetch the data</p>
                    </>
                  ) : (
                    <>
                      <CalendarIcon className="w-16 h-16 mx-auto mb-4 opacity-50" />
                      <p className="text-lg font-medium">No meetings found</p>
                      <p className="text-sm">
                        {isCalendarGlobalLeadSearchActive(calendarLeadFilterQuery)
                          ? 'Try a different name, lead number, phone, or email.'
                          : 'Try adjusting your search or filters'}
                      </p>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      {showDepartmentFooter && (
        <div className="calendar-page-chrome-bottom z-20 w-full min-w-0 flex-shrink-0 border-t border-gray-200/80 bg-gray-100 py-2 max-md:mt-2 max-md:px-4 md:py-3 md:px-0">
          <DepartmentList
            meetings={filteredMeetings}
            viewMode={viewMode}
            renderMeetingCard={renderMeetingCard}
            renderMeetingRow={renderMeetingRow}
            totalBalance={totalAmount}
          />
        </div>
      )}

      {/* WhatsApp Modal */}
      <SchedulerWhatsAppModal
        isOpen={isWhatsAppOpen}
        onClose={() => {
          setIsWhatsAppOpen(false);
          setSelectedClientForWhatsApp(null);
        }}
        client={selectedClientForWhatsApp || undefined}
        hideContactSelector={true}
      />

      {/* Email Thread Modal */}
      <SchedulerEmailThreadModal
        isOpen={isEmailModalOpen}
        onClose={() => {
          setIsEmailModalOpen(false);
          setSelectedClientForEmail(null);
        }}
        client={selectedClientForEmail || undefined}
      />

      {/* Guest Selection Modal */}
      <MobileBottomSheet
        open={Boolean(isGuestSelectionModalOpen && selectedMeetingForGuest && guestSelectionType)}
        onClose={() => {
          setIsGuestSelectionModalOpen(false);
          setSelectedMeetingForGuest(null);
          setGuestSelectionType(null);
        }}
        title={`Select Guest ${guestSelectionType === 'extern1' ? '1' : guestSelectionType === 'extern2' ? '2' : ''}`}
        subtitle="Choose an employee to add as a guest participant"
        zIndex={50}
        sheetClassName="md:max-w-2xl"
        contentClassName="p-4 md:p-6"
        footer={
          <div className="flex justify-end p-4">
            <button
              type="button"
              className="btn btn-ghost w-full max-md:min-h-12 md:w-auto"
              onClick={() => {
                setIsGuestSelectionModalOpen(false);
                setSelectedMeetingForGuest(null);
                setGuestSelectionType(null);
              }}
            >
              Cancel
            </button>
          </div>
        }
      >
        {selectedMeetingForGuest && guestSelectionType && (
          <>
            <div className="pb-2 border-b border-gray-100 mb-4" data-sheet-no-drag>
              <label className="sr-only" htmlFor="guest-employee-search">Search employees</label>
              <div className="relative">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  id="guest-employee-search"
                  type="text"
                  placeholder="Search by name or department..."
                  value={guestSearchTerm}
                  onChange={(e) => setGuestSearchTerm(e.target.value)}
                  className="input input-bordered w-full pl-10 pr-4"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {allEmployees
                .filter((employee: any) => {
                  if (!guestSearchTerm.trim()) return true;
                  const q = guestSearchTerm.trim().toLowerCase();
                  const name = (employee.display_name || '').toLowerCase();
                  const dept = (employee.tenant_departement?.name || '').toLowerCase();
                  return name.includes(q) || dept.includes(q);
                })
                .map((employee: any) => {
                const isSelected = selectedMeetingForGuest[guestSelectionType] === employee.id.toString();
                return (
                  <button
                    key={employee.id}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        handleRemoveGuest(selectedMeetingForGuest.id, guestSelectionType);
                      } else {
                        handleSaveGuest(selectedMeetingForGuest.id, guestSelectionType, employee.id);
                      }
                    }}
                    className={`flex flex-row items-center gap-4 p-4 rounded-lg border-2 transition-all text-left min-h-[4.5rem] ${isSelected
                      ? 'border-primary bg-primary/10'
                      : 'border-gray-200 hover:border-primary hover:bg-gray-50'
                      }`}
                  >
                    <div className="flex-shrink-0">
                      {renderEmployeeAvatar(employee.id, 'lg', false)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-900 text-base">{employee.display_name}</div>
                      {employee.tenant_departement?.name && (
                        <div className="text-xs text-gray-500 mt-0.5">{employee.tenant_departement.name}</div>
                      )}
                    </div>
                    {isSelected && (
                      <CheckIcon className="w-5 h-5 text-primary flex-shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </MobileBottomSheet>

      {/* Notes Modal */}
      <MobileBottomSheet
        open={Boolean(isNotesModalOpen && selectedMeetingForNotes)}
        onClose={() => {
          setIsNotesModalOpen(false);
          setSelectedMeetingForNotes(null);
        }}
        title="Notes"
        subtitle={
          selectedMeetingForNotes
            ? `${selectedMeetingForNotes.lead?.name || selectedMeetingForNotes.name || 'Meeting Notes'}${selectedMeetingForNotes.lead?.lead_number ? ` (${selectedMeetingForNotes.lead.lead_number})` : ''}`
            : undefined
        }
        zIndex={50}
        sheetClassName="md:max-w-4xl"
        contentClassName="p-4 md:p-6 space-y-6"
        footer={
          <div className="flex justify-end p-4">
            <button
              type="button"
              className="btn btn-primary w-full max-md:min-h-12 md:w-auto"
              onClick={() => {
                setIsNotesModalOpen(false);
                setSelectedMeetingForNotes(null);
              }}
            >
              Close
            </button>
          </div>
        }
      >
        {selectedMeetingForNotes && (() => {
          const meetingNotes = expandedMeetingData[selectedMeetingForNotes.id];
          if (meetingNotes?.loading) {
            return (
              <div className="flex justify-center items-center py-12">
                <span className="loading loading-spinner loading-lg"></span>
              </div>
            );
          }
          return (
            <>
              <div>
                <h3 className="text-lg font-semibold text-gray-900 mb-3">Expert Notes</h3>
                {(() => {
                  const expertNotes = meetingNotes?.expert_notes;
                  if (Array.isArray(expertNotes) && expertNotes.length > 0) {
                    return (
                      <div className="space-y-3">
                        {expertNotes.map((note: any) => (
                          <div key={note.id} className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                            {note.timestamp && (
                              <div className="flex items-center gap-2 text-gray-500 mb-2">
                                <ClockIcon className="w-4 h-4" />
                                <span className="text-sm">{note.timestamp}</span>
                              </div>
                            )}
                            <p className="text-base text-gray-800 whitespace-pre-wrap">{note.content}</p>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  return (
                    <p className="text-base text-gray-500 italic">No expert notes available.</p>
                  );
                })()}
              </div>

              <div>
                <h3 className="text-lg font-semibold text-gray-900 mb-3">Handler Notes</h3>
                {(() => {
                  const handlerNotes = meetingNotes?.handler_notes;
                  if (Array.isArray(handlerNotes) && handlerNotes.length > 0) {
                    return (
                      <div className="space-y-3">
                        {handlerNotes.map((note: any) => (
                          <div key={note.id} className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                            {note.timestamp && (
                              <div className="flex items-center gap-2 text-gray-500 mb-2">
                                <ClockIcon className="w-4 h-4" />
                                <span className="text-sm">{note.timestamp}</span>
                              </div>
                            )}
                            <p className="text-base text-gray-800 whitespace-pre-wrap">{note.content}</p>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  return (
                    <p className="text-base text-gray-500 italic">No handler notes available.</p>
                  );
                })()}
              </div>

              <div>
                <h3 className="text-lg font-semibold text-gray-900 mb-3">Facts of Case</h3>
                {(() => {
                  const facts = meetingNotes?.facts;
                  if (facts) {
                    return (
                      <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
                        <p className="text-base text-gray-800 whitespace-pre-wrap">{facts}</p>
                      </div>
                    );
                  }
                  return (
                    <p className="text-base text-gray-500 italic">No facts of case available.</p>
                  );
                })()}
              </div>
            </>
          );
        })()}
      </MobileBottomSheet>

      {/* Assign Staff Modal */}
      <MobileBottomSheet
        open={isAssignStaffModalOpen}
        onClose={() => setIsAssignStaffModalOpen(false)}
        hideDefaultHeader
        mobileFullHeight
        desktopFullScreen
        zIndex={50}
        sheetClassName="bg-white"
        contentClassName="!overflow-hidden flex flex-col min-h-0 p-0"
      >
          <div className="h-full min-h-0 flex flex-col">
            {/* Header */}
            <div className="bg-white border-b border-gray-200 p-4 md:p-6 shrink-0" data-sheet-handle>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 md:gap-6 min-w-0">
                  <span className="text-xl md:text-3xl font-extrabold tracking-tight shrink-0" style={{ color: '#3b28c7', letterSpacing: '-0.03em' }}>RMQ 2.0</span>
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-lg md:text-2xl font-bold text-black truncate">Assign Staff</h2>
                  </div>

                </div>
                <button
                  type="button"
                  onClick={() => setIsAssignStaffModalOpen(false)}
                  className="btn btn-ghost btn-circle text-gray-500 hover:text-gray-700 hover:bg-gray-100 shrink-0"
                >
                  <XMarkIcon className="w-6 h-6" />
                </button>
              </div>

              {/* Unavailable Employees for Selected Date */}
              {unavailableEmployees[modalSelectedDate] && unavailableEmployees[modalSelectedDate].length > 0 && (
                <div className="mt-4 bg-white rounded-xl shadow-md border border-gray-200">
                  <div
                    className="flex items-center justify-between px-4 py-2 border-b border-gray-200 cursor-pointer hover:bg-gray-50 transition-colors"
                    onClick={() => setIsUnavailableStaffExpanded(!isUnavailableStaffExpanded)}
                  >
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 bg-gradient-to-tr from-purple-500 to-blue-600 rounded-lg flex items-center justify-center">
                        <UserGroupIcon className="w-4 h-4 text-white" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-gray-900">Unavailable Staff</h3>
                        <p className="text-xs text-gray-500">
                          {new Date(modalSelectedDate).toLocaleDateString('en-US', {
                            weekday: 'long',
                            year: 'numeric',
                            month: 'long',
                            day: 'numeric'
                          })}
                        </p>
                      </div>
                    </div>
                    <ChevronDownIcon
                      className={`w-5 h-5 text-gray-500 transition-transform ${isUnavailableStaffExpanded ? 'rotate-180' : ''}`}
                    />
                  </div>

                  {isUnavailableStaffExpanded ? (
                    // Expanded view - Full cards
                    <div className="px-4 pb-3 pt-3">
                      <div className="flex overflow-x-auto gap-3 pb-2 -mx-4 px-4 sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 sm:overflow-x-visible sm:pb-0 sm:-mx-0 sm:px-0">
                        {unavailableEmployees[modalSelectedDate].map((item, index) => {
                          // Deduplicate by employeeId - keep only first occurrence
                          const isFirstOccurrence = unavailableEmployees[modalSelectedDate].findIndex(
                            (emp: any) => emp.employeeId === item.employeeId
                          ) === index;

                          if (!isFirstOccurrence) return null;

                          const employeeInitials = item.employeeName
                            .split(' ')
                            .map((n: string) => n[0])
                            .join('')
                            .toUpperCase()
                            .slice(0, 2);

                          const timeDisplay = item.isRange || item.startTime === 'All Day'
                            ? 'All Day'
                            : `${item.startTime} - ${item.endTime}`;

                          return (
                            <div
                              key={`${item.employeeId}-${index}`}
                              className="relative overflow-hidden rounded-lg border border-gray-300 bg-white min-h-[140px] flex-shrink-0 w-[150px] sm:w-auto sm:max-w-[150px]"
                              style={{
                                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)'
                              }}
                            >
                              {/* Background Image with Overlay */}
                              {item.photo && (
                                <div
                                  className="absolute inset-0 bg-cover bg-center bg-no-repeat"
                                  style={{ backgroundImage: `url(${item.photo})` }}
                                >
                                  <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/50 to-black/70"></div>
                                </div>
                              )}

                              {/* Role Badge - Top Right Corner */}
                              {item.role && (
                                <div className="absolute top-1 right-1 z-20">
                                  <span className="badge badge-xs px-1.5 py-0.5 bg-gradient-to-tr from-pink-500 via-purple-500 to-purple-600 text-white border-0 text-[10px] font-semibold shadow-md">
                                    {item.role}
                                  </span>
                                </div>
                              )}

                              {/* Content */}
                              <div className={`relative z-10 p-2.5 flex flex-col h-full ${item.photo ? 'text-white' : 'text-gray-900'}`}>
                                {/* Top Row: Profile Image (Left), Time Range (Center), Role Badge (Right - already positioned) */}
                                <div className="flex items-start justify-between mb-1.5">
                                  {/* Left Side: Profile Image and Name */}
                                  <div className="flex-shrink-0 flex flex-col items-center">
                                    {/* Profile Image or Initials Circle */}
                                    {item.photo_url ? (
                                      <img
                                        src={item.photo_url}
                                        alt={item.employeeName}
                                        className="w-12 h-12 rounded-full object-cover shadow-md mb-1"
                                        onError={(e) => {
                                          const target = e.target as HTMLImageElement;
                                          const targetParent = target.parentElement;
                                          if (targetParent) {
                                            target.style.display = 'none';
                                            const fallback = document.createElement('div');
                                            fallback.className = `w-12 h-12 rounded-full flex items-center justify-center shadow-md mb-1 ${item.photo ? 'bg-primary/90' : 'bg-primary'} text-white text-xs font-bold`;
                                            fallback.textContent = employeeInitials;
                                            targetParent.insertBefore(fallback, target);
                                          }
                                        }}
                                      />
                                    ) : (
                                      <div className={`w-12 h-12 rounded-full flex items-center justify-center shadow-md mb-1 ${item.photo ? 'bg-primary/90' : 'bg-primary'} text-white text-xs font-bold`}>
                                        {employeeInitials}
                                      </div>
                                    )}
                                    {/* Employee Name - Always shown under the circle */}
                                    <h4 className={`text-xs font-semibold text-center truncate max-w-[70px] ${item.photo ? 'text-white drop-shadow-lg' : 'text-gray-900'}`}>
                                      {item.employeeName}
                                    </h4>
                                  </div>

                                  {/* Spacer for right side (role badge) */}
                                  <div className="w-12 flex-shrink-0"></div>
                                </div>

                                {/* Center: Time Range */}
                                <div className="flex-1 text-center px-1 mb-2">
                                  <div className={`text-xs font-semibold ${item.photo ? 'text-white' : 'text-gray-800'}`}>
                                    {timeDisplay}
                                  </div>
                                  {/* Date Range - only if it's a range */}
                                  {item.date && item.date.includes('to') && (
                                    <div className={`text-[10px] font-medium mt-0.5 ${item.photo ? 'text-white/90' : 'text-gray-700'}`}>
                                      {item.date}
                                    </div>
                                  )}
                                </div>

                                {/* Department */}
                                {item.department && (
                                  <div className="text-center mb-2">
                                    <div className={`text-xs font-medium ${item.photo ? 'text-white/90' : 'text-gray-600'}`}>
                                      {item.department}
                                    </div>
                                  </div>
                                )}

                                {/* Reason */}
                                <div className={`border-t pt-1.5 mt-auto ${item.photo ? 'border-white/30' : 'border-gray-300'}`}>
                                  {item.reason && (
                                    <div className={`text-[10px] text-center px-1.5 py-0.5 rounded truncate ${item.photo ? 'text-white/90 bg-white/20' : 'text-gray-600 bg-gray-100'}`} title={item.reason}>
                                      {item.reason}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    // Collapsed view - Just name and time
                    <div className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {unavailableEmployees[modalSelectedDate].map((item, index) => {
                          // Deduplicate by employeeId - keep only first occurrence
                          const isFirstOccurrence = unavailableEmployees[modalSelectedDate].findIndex(
                            (emp: any) => emp.employeeId === item.employeeId
                          ) === index;

                          if (!isFirstOccurrence) return null;

                          const timeDisplay = item.isRange || item.startTime === 'All Day'
                            ? 'All Day'
                            : `${item.startTime} - ${item.endTime}`;

                          return (
                            <div
                              key={`${item.employeeId}-${index}`}
                              className="flex items-center gap-2 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg"
                            >
                              <span className="text-sm font-semibold text-gray-700">{item.employeeName}</span>
                              <span className="text-xs text-gray-500">•</span>
                              <span className="text-xs text-gray-600">{timeDisplay}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Filters */}
              <div className="mt-4 flex flex-col md:flex-row md:flex-wrap md:items-end gap-4">
                {/* Staff Filter — first, multi-select */}
                <div className="flex-1 min-w-[280px] md:min-w-[320px]" ref={staffFilterRef}>
                  <label className="text-sm font-semibold block mb-1.5">Filter by Staff</label>
                  {selectedStaffFilters.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {selectedStaffFilters.map((name) => (
                        <span key={name} className="badge badge-primary gap-1 pr-1">
                          {name}
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs btn-circle min-h-0 h-5 w-5"
                            aria-label={`Remove ${name}`}
                            onClick={() => setSelectedStaffFilters((prev) => prev.filter((n) => n !== name))}
                          >
                            <XMarkIcon className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      <button
                        type="button"
                        className="text-xs text-gray-500 hover:text-gray-700 underline"
                        onClick={() => setSelectedStaffFilters([])}
                      >
                        Clear all
                      </button>
                    </div>
                  )}
                  <div className="relative">
                    <input
                      type="text"
                      className="input input-bordered w-full bg-white text-gray-800 pr-10"
                      placeholder={selectedStaffFilters.length === 0 ? 'Search staff…' : 'Add more staff…'}
                      value={staffFilterSearch}
                      onChange={(e) => {
                        setStaffFilterSearch(e.target.value);
                        setStaffFilterDropdownOpen(true);
                      }}
                      onFocus={() => setStaffFilterDropdownOpen(true)}
                    />
                    <ChevronDownIcon
                      className={`absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none transition-transform ${staffFilterDropdownOpen ? 'rotate-180' : ''}`}
                    />
                    {staffFilterDropdownOpen && (
                      <div className="absolute z-50 mt-1 w-full max-h-56 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
                        {availableStaff
                          .filter((staff) => {
                            const term = staffFilterSearch.trim().toLowerCase();
                            if (term && !staff.toLowerCase().includes(term)) return false;
                            return !selectedStaffFilters.includes(staff);
                          })
                          .map((staff) => (
                            <button
                              key={staff}
                              type="button"
                              className="w-full px-4 py-2.5 text-left text-sm hover:bg-gray-100 border-b border-gray-100 last:border-0"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSelectedStaffFilters((prev) => [...prev, staff]);
                                setStaffFilterSearch('');
                              }}
                            >
                              {staff}
                            </button>
                          ))}
                        {availableStaff.filter((staff) => {
                          const term = staffFilterSearch.trim().toLowerCase();
                          if (term && !staff.toLowerCase().includes(term)) return false;
                          return !selectedStaffFilters.includes(staff);
                        }).length === 0 && (
                          <div className="px-4 py-3 text-sm text-gray-500">No staff found</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Date Selector */}
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-sm font-semibold">Date:</label>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const baseDate = modalSelectedDate || new Date().toISOString().split('T')[0];
                        const currentDate = new Date(baseDate);
                        if (!isNaN(currentDate.getTime())) {
                          currentDate.setDate(currentDate.getDate() - 1);
                          setModalSelectedDate(currentDate.toISOString().split('T')[0]);
                        }
                      }}
                      className="btn btn-sm btn-circle bg-white text-gray-800 hover:bg-gray-100"
                    >
                      <ChevronLeftIcon className="w-4 h-4" />
                    </button>
                    <input
                      type="date"
                      value={modalSelectedDate}
                      onChange={(e) => setModalSelectedDate(e.target.value)}
                      className="input bg-white text-gray-800 border-0 focus:outline-none focus:ring-2 focus:ring-purple-500 w-48"
                      min={new Date().toISOString().split('T')[0]}
                      max={new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]}
                    />
                    <button
                      onClick={() => {
                        const baseDate = modalSelectedDate || new Date().toISOString().split('T')[0];
                        const currentDate = new Date(baseDate);
                        if (!isNaN(currentDate.getTime())) {
                          currentDate.setDate(currentDate.getDate() + 1);
                          setModalSelectedDate(currentDate.toISOString().split('T')[0]);
                        }
                      }}
                      className="btn btn-sm btn-circle bg-white text-gray-800 hover:bg-gray-100"
                    >
                      <ChevronRightIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Content */}
            <div className="p-6 overflow-y-auto flex-1">
              {assignStaffLoading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="loading loading-spinner loading-lg text-purple-600"></div>
                  <span className="ml-4 text-lg">Loading meetings...</span>
                </div>
              ) : getAvailableDates().length === 0 ? (
                <div className="text-center py-12">
                  <CalendarIcon className="w-16 h-16 mx-auto text-gray-300 mb-4" />
                  <h3 className="text-xl font-semibold text-gray-600 mb-2">No Meetings Found</h3>
                  <p className="text-gray-500">No meetings scheduled for the selected period.</p>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Selected Date Meetings */}
                  {(() => {
                    const filteredMeetings = getFilteredMeetings();
                    return filteredMeetings.length > 0 ? (
                      <div>
                        <h3 className="text-xl font-bold text-gray-800 mb-4 flex items-center gap-2">
                          <CalendarIcon className="w-6 h-6 text-blue-600" />
                          {new Date(modalSelectedDate).toLocaleDateString('en-US', {
                            weekday: 'long',
                            year: 'numeric',
                            month: 'long',
                            day: 'numeric'
                          })} ({filteredMeetings.length} meetings)
                        </h3>
                        {/* Table View */}
                        <div className="overflow-x-auto overflow-y-visible">
                          <table className="table w-full overflow-visible border-collapse">
                            <thead>
                              <tr className="border-b border-base-300/60">
                                <th className="text-left text-sm font-semibold text-gray-500">Lead</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Time</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Location</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Category</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Expert</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Language</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Value</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Info</th>
                                <th className="text-left text-sm font-semibold text-gray-500">
                                  <div className="flex items-center gap-2">
                                    <span>Manager</span>
                                    {(() => {
                                      const meeting = filteredMeetings.find(m => previousManagers[m.id]);
                                      return meeting && previousManagers[meeting.id] ? (
                                        <span className="text-xs bg-orange-100 text-orange-700 px-2 py-1 rounded-full animate-pulse">
                                          Prev: {previousManagers[meeting.id]}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                </th>
                                <th className="text-left text-sm font-semibold text-gray-500">Helper</th>
                                <th className="text-left text-sm font-semibold text-gray-500">Scheduler</th>
                              </tr>
                            </thead>
                            <tbody>
                              {filteredMeetings.map((meeting) => {
                                const lead = meeting.lead || {};

                                // Check if meeting should show green indicator:
                                // 1. For potential_client: if lead has passed stage 20 (21 and higher) BUT NOT stage 55
                                // 2. For active_client: if 2 hours have passed after meeting time
                                const hasPassedStage = (() => {
                                  // For potential_client meetings: check if stage > 20 and stage is not 55
                                  if (meeting.calendar_type === 'potential_client') {
                                    const leadStage = lead.stage ? Number(lead.stage) : null;
                                    const meetingStage = meeting.stage ? Number(meeting.stage) : null;
                                    const currentStage = leadStage || meetingStage;

                                    // Stage must be > 20 AND not equal to 55
                                    return currentStage !== null && currentStage > 20 && currentStage !== 55;
                                  }

                                  // For active_client meetings: check if 2 hours have passed after meeting time
                                  if (meeting.calendar_type === 'active_client' && meeting.meeting_date && meeting.meeting_time) {
                                    try {
                                      const meetingDateTime = new Date(`${meeting.meeting_date}T${meeting.meeting_time}`);
                                      const now = new Date();
                                      const hoursPassed = (now.getTime() - meetingDateTime.getTime()) / (1000 * 60 * 60);
                                      return hoursPassed >= 2;
                                    } catch (error) {
                                      console.error('Error calculating meeting time:', error);
                                      return false;
                                    }
                                  }

                                  return false;
                                })();

                                return (
                                  <tr key={meeting.id} className={`border-b border-base-300/50 hover:bg-gray-50 ${hasPassedStage ? 'border-l-4 border-l-green-500' : ''}`}>
                                    {/* Lead */}
                                    <td className="text-base">
                                      <div className="flex items-center gap-1 sm:gap-2">
                                        {hasPassedStage && (
                                          <CheckCircleIcon className="w-4 h-4 sm:w-5 sm:h-5 text-green-500 flex-shrink-0" />
                                        )}
                                        <div className="flex flex-col">
                                          {meeting.calendar_type === 'recruitment' ? (
                                            renderRecruitmentMeetingLeadLabel(meeting)
                                          ) : meeting.calendar_type === 'staff' ? (
                                            renderStaffMeetingLeadLabel(meeting, meeting.lead || {})
                                          ) : (
                                            <>
                                              <Link
                                                to={buildClientRoute(meeting.lead)}
                                                className="hover:opacity-80 font-medium"
                                                style={{ color: '#3b28c7' }}
                                                onMouseEnter={(e) => e.currentTarget.style.opacity = '0.8'}
                                                onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                                              >
                                                {meeting.lead?.name || 'N/A'}
                                              </Link>
                                              <span className="text-xs text-gray-500">
                                                ({meeting.lead?.lead_number || meeting.lead_number})
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    </td>

                                    {/* Time */}
                                    <td className="font-medium text-base">
                                      {meeting.meeting_time ? (
                                        <div
                                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full"
                                          style={{
                                            backgroundColor: resolveStageColour('20') || getStageColour('20') || '#10b981',
                                            color: getContrastingTextColor(resolveStageColour('20') || getStageColour('20') || '#10b981'),
                                          }}
                                        >
                                          <ClockIcon className="w-4 h-4" />
                                          <span className="text-sm font-semibold">
                                            {formatTime(meeting.meeting_time)}
                                          </span>
                                        </div>
                                      ) : (
                                        'N/A'
                                      )}
                                    </td>

                                    {/* Location */}
                                    <td className="text-base">{meeting.calendar_type === 'staff' ? meeting.meeting_location : (meeting.meeting_location === '--' ? '--' : (meeting.meeting_location || getLegacyMeetingLocation(meeting.meeting_location_id) || 'N/A'))}</td>

                                    {/* Category */}
                                    <td className="text-base">
                                      {(() => {
                                        const categoryText = getCategoryName(meeting.lead?.category_id, meeting.lead?.category || meeting.category) || 'N/A';
                                        // Split category name and main category (in parentheses) into two rows
                                        const match = categoryText.match(/^(.+?)\s*\((.+?)\)$/);
                                        if (match) {
                                          const [, categoryName, mainCategory] = match;
                                          return (
                                            <div className="flex flex-col">
                                              <span>{categoryName}</span>
                                              <span className="text-xs text-gray-500">({mainCategory})</span>
                                            </div>
                                          );
                                        }
                                        // If no parentheses, just show the text
                                        return <span>{categoryText}</span>;
                                      })()}
                                    </td>

                                    {/* Expert */}
                                    <td className="text-base">
                                      <div className="flex flex-col gap-2">
                                        <span>{meeting.expert || meeting.lead?.expert || 'N/A'}</span>
                                        {(() => {
                                          if (meeting.calendar_type === 'staff') {
                                            return null;
                                          }

                                          const lead = meeting.lead || {};

                                          // For NEW leads: use eligibility_status field (text values)
                                          // For LEGACY leads: use expert_examination field (numeric values)
                                          if (lead.lead_type !== 'legacy') {
                                            const eligibilityStatus = lead.eligibility_status;

                                            if (!eligibilityStatus || eligibilityStatus === '') {
                                              return (
                                                <span className="w-9 h-9 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Expert opinion not checked">
                                                  <QuestionMarkCircleIcon className="w-5 h-5" />
                                                </span>
                                              );
                                            }

                                            if (eligibilityStatus === 'not_feasible') {
                                              return (
                                                <span className="w-9 h-9 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Not Feasible">
                                                  <XCircleIcon className="w-5 h-5" />
                                                </span>
                                              );
                                            } else if (eligibilityStatus === 'feasible_no_check') {
                                              return (
                                                <span className="w-9 h-9 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (no check)">
                                                  <CheckCircleIcon className="w-5 h-5" />
                                                </span>
                                              );
                                            } else if (eligibilityStatus === 'feasible_with_check') {
                                              return (
                                                <span className="w-9 h-9 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (with check)">
                                                  <ExclamationTriangleIcon className="w-5 h-5" />
                                                </span>
                                              );
                                            }

                                            return (
                                              <span className="w-9 h-9 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Expert opinion not checked">
                                                <QuestionMarkCircleIcon className="w-5 h-5" />
                                              </span>
                                            );
                                          }

                                          const expertExamination = lead.expert_examination;

                                          if (!expertExamination || expertExamination === 0 || expertExamination === '0') {
                                            return (
                                              <span className="w-9 h-9 rounded-full bg-gray-400 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Expert opinion not checked">
                                                <QuestionMarkCircleIcon className="w-5 h-5" />
                                              </span>
                                            );
                                          }

                                          if (expertExamination === 1 || expertExamination === '1') {
                                            return (
                                              <span className="w-9 h-9 rounded-full bg-red-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Not Feasible">
                                                <XCircleIcon className="w-5 h-5" />
                                              </span>
                                            );
                                          } else if (expertExamination === 5 || expertExamination === '5') {
                                            return (
                                              <span className="w-9 h-9 rounded-full bg-orange-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (further check)">
                                                <ExclamationTriangleIcon className="w-5 h-5" />
                                              </span>
                                            );
                                          } else if (expertExamination === 8 || expertExamination === '8') {
                                            return (
                                              <span className="w-9 h-9 rounded-full bg-green-500 text-white inline-flex items-center justify-center font-semibold shadow-md" title="Feasible (no check)">
                                                <CheckCircleIcon className="w-5 h-5" />
                                              </span>
                                            );
                                          }

                                          return (
                                            <span className="px-2 py-1 rounded-full bg-gray-400 text-white gap-1 inline-flex items-center font-semibold shadow-md text-xs" title="Expert opinion status unknown">
                                              <QuestionMarkCircleIcon className="w-3 h-3" />
                                              Unknown
                                            </span>
                                          );
                                        })()}
                                      </div>
                                    </td>

                                    {/* Language */}
                                    <td className="text-base">{meeting.language || meeting.lead?.language || 'N/A'}</td>

                                    {/* Value */}
                                    <td className="font-medium text-base">
                                      {(() => {
                                        // Same logic as calendar page (lines 4567-4649)
                                        const lead = meeting.lead || {};
                                        const isLegacy = lead.lead_type === 'legacy' || lead.id?.toString().startsWith('legacy_');
                                        let balanceValue: any;

                                        if (isLegacy) {
                                          // For legacy leads: if currency_id is 1 (NIS/ILS), use total_base; otherwise use total
                                          const currencyId = (lead as any).currency_id;
                                          let numericCurrencyId = typeof currencyId === 'string' ? parseInt(currencyId, 10) : Number(currencyId);
                                          if (!numericCurrencyId || isNaN(numericCurrencyId)) {
                                            numericCurrencyId = 1; // Default to NIS
                                          }
                                          if (numericCurrencyId === 1) {
                                            balanceValue = (lead as any).total_base ?? null;
                                          } else {
                                            balanceValue = (lead as any).total ?? null;
                                          }
                                        } else {
                                          balanceValue = lead.balance || (lead as any).proposal_total;
                                        }

                                        // Currency from join (accounting_currencies) only, same as Clients.tsx total value badge
                                        let balanceCurrency = lead.balance_currency || meeting.meeting_currency || 'NIS';

                                        // Fallback to meeting amount if no balance
                                        if (!balanceValue && meeting.meeting_amount) {
                                          balanceValue = meeting.meeting_amount;
                                          balanceCurrency = meeting.meeting_currency || balanceCurrency || 'NIS';
                                        }

                                        if (balanceValue === '--' || meeting.meeting_amount === '--') {
                                          return '--';
                                        }

                                        // Ensure we have a currency (default to NIS)
                                        if (!balanceCurrency) {
                                          balanceCurrency = 'NIS';
                                        }

                                        // Handle 0 values - show currency symbol
                                        if (balanceValue === 0 || balanceValue === '0' || Number(balanceValue) === 0) {
                                          return `${getCurrencySymbol(balanceCurrency)}0`;
                                        }

                                        if (balanceValue && (Number(balanceValue) > 0 || balanceValue !== '0')) {
                                          const formattedValue = typeof balanceValue === 'number'
                                            ? balanceValue.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                                            : Number(balanceValue).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
                                          return `${getCurrencySymbol(balanceCurrency)}${formattedValue}`;
                                        }

                                        if (typeof meeting.meeting_amount === 'number' && meeting.meeting_amount > 0) {
                                          return `${getCurrencySymbol(meeting.meeting_currency || 'NIS')}${meeting.meeting_amount.toLocaleString()}`;
                                        }

                                        // Default: show 0 with NIS symbol
                                        return `${getCurrencySymbol(balanceCurrency)}0`;
                                      })()}
                                    </td>

                                    {/* Info */}
                                    <td className="text-base">
                                      <div className="flex items-center gap-1">
                                        {isNotFirstMeeting(meeting) && (
                                          <FireIcon className="w-6 h-6 text-orange-500" title="Another meeting" />
                                        )}
                                        <span className={`font-bold ${(() => {
                                          const probability = meeting.lead?.probability ?? meeting.probability;
                                          const probabilityNumber = typeof probability === 'string' ? parseFloat(probability) : probability;
                                          let probabilityColor = 'text-red-600';
                                          if (probabilityNumber >= 80) probabilityColor = 'text-green-600';
                                          else if (probabilityNumber >= 60) probabilityColor = 'text-yellow-600';
                                          else if (probabilityNumber >= 40) probabilityColor = 'text-orange-600';
                                          return probabilityColor;
                                        })()}`}>
                                          {(() => {
                                            const probability = meeting.lead?.probability ?? meeting.probability;
                                            const probabilityNumber = typeof probability === 'string' ? parseFloat(probability) : probability;

                                            // For new meetings, use attendance_probability
                                            if (meeting.attendance_probability && ['Low', 'Medium', 'High', 'Very High'].includes(meeting.attendance_probability)) {
                                              const letter = meeting.attendance_probability === 'Low' ? 'L' :
                                                meeting.attendance_probability === 'Medium' ? 'M' :
                                                  meeting.attendance_probability === 'High' ? 'H' : 'VH';
                                              const title = `${meeting.attendance_probability} Attendance Probability`;
                                              return <span title={title}>{letter}</span>;
                                            }
                                            // For legacy meetings, convert probability number to letter
                                            else if (typeof probabilityNumber === 'number' && !isNaN(probabilityNumber)) {
                                              let letter, title;
                                              if (probabilityNumber >= 80) { letter = 'VH'; title = 'Very High Attendance Probability'; }
                                              else if (probabilityNumber >= 60) { letter = 'H'; title = 'High Attendance Probability'; }
                                              else if (probabilityNumber >= 40) { letter = 'M'; title = 'Medium Attendance Probability'; }
                                              else { letter = 'L'; title = 'Low Attendance Probability'; }
                                              return <span title={title}>{letter}</span>;
                                            }
                                            return 'N/A';
                                          })()}
                                          {(() => {
                                            const probability = meeting.lead?.probability ?? meeting.probability;
                                            const probabilityNumber = typeof probability === 'string' ? parseFloat(probability) : probability;
                                            return typeof probabilityNumber === 'number' && !isNaN(probabilityNumber) ? ` ${probabilityNumber}%` : '';
                                          })()}
                                        </span>
                                        {((meeting.meeting_location || meeting.location || getLegacyMeetingLocation(meeting.meeting_location_id))?.toLowerCase().includes('tlv with parking')) && (
                                          <TruckIcon
                                            className="w-6 h-6 text-blue-600 cursor-help"
                                            title={getLegacyCarNumber(meeting) ? `Car Number: ${getLegacyCarNumber(meeting)}` : 'TLV with parking location'}
                                          />
                                        )}
                                        {(meeting.complexity === 'Complex' || getLegacyMeetingComplexity(meeting.meeting_complexity) === 'Complex') && (
                                          <BookOpenIcon
                                            className="w-6 h-6 text-purple-600"
                                            title="Complex Meeting"
                                          />
                                        )}
                                      </div>
                                    </td>

                                    {/* Manager Assignment */}
                                    <td className="overflow-visible text-base">
                                      <div className="relative">
                                        {(() => {
                                          const state = getMeetingDropdownState(meeting.id);
                                          const hasManager = meeting.meeting_manager && meeting.meeting_manager !== '--' && meeting.meeting_manager.trim() !== '';
                                          const assignedManager = hasManager ? meeting.meeting_manager : '';
                                          const managerInputValue = state.showManagerDropdown
                                            ? state.managerSearch
                                            : (state.managerSearch || assignedManager);
                                          return (
                                            <>
                                              <div className="flex items-center gap-2">
                                                <input
                                                  type="text"
                                                  placeholder="Select manager..."
                                                  className={`input input-md input-bordered w-full pr-8 cursor-pointer staff-dropdown-input ${!hasManager ? 'border-red-500 bg-red-50' : ''}`}
                                                  value={managerInputValue}
                                                  onChange={(e) => updateMeetingDropdownState(meeting.id, { managerSearch: e.target.value })}
                                                  onFocus={(e) => {
                                                    updateMeetingDropdownState(meeting.id, { showManagerDropdown: true, managerSearch: '' });
                                                    handleDropdownOpen(meeting.id, 'manager', e.target);
                                                  }}
                                                  onBlur={() => setTimeout(() => {
                                                    updateMeetingDropdownState(meeting.id, { showManagerDropdown: false });
                                                    handleDropdownClose();
                                                  }, 500)}
                                                />
                                                <div className="absolute right-2 top-1/2 transform -translate-y-1/2">
                                                  <ChevronDownIcon className="w-4 h-4 text-gray-400" />
                                                </div>
                                              </div>
                                            </>
                                          );
                                        })()}
                                      </div>
                                    </td>

                                    {/* Helper Assignment */}
                                    <td className="overflow-visible text-base">
                                      <div className="relative">
                                        {(() => {
                                          const state = getMeetingDropdownState(meeting.id);
                                          const hasHelper = meeting.helper && meeting.helper !== '--' && meeting.helper.trim() !== '';
                                          const assignedHelper = hasHelper ? meeting.helper : '';
                                          const helperInputValue = state.showHelperDropdown
                                            ? state.helperSearch
                                            : (state.helperSearch || assignedHelper);
                                          return (
                                            <>
                                              <div className="flex items-center gap-2">
                                                <input
                                                  type="text"
                                                  placeholder="Select helper..."
                                                  className="input input-md input-bordered w-full pr-8 cursor-pointer staff-dropdown-input"
                                                  value={helperInputValue}
                                                  onChange={(e) => updateMeetingDropdownState(meeting.id, { helperSearch: e.target.value })}
                                                  onFocus={(e) => {
                                                    updateMeetingDropdownState(meeting.id, { showHelperDropdown: true, helperSearch: '' });
                                                    handleDropdownOpen(meeting.id, 'helper', e.target);
                                                  }}
                                                  onBlur={() => setTimeout(() => {
                                                    updateMeetingDropdownState(meeting.id, { showHelperDropdown: false });
                                                    handleDropdownClose();
                                                  }, 500)}
                                                />
                                                <div className="absolute right-2 top-1/2 transform -translate-y-1/2">
                                                  <ChevronDownIcon className="w-4 h-4 text-gray-400" />
                                                </div>
                                              </div>
                                            </>
                                          );
                                        })()}
                                      </div>
                                    </td>

                                    {/* Scheduler */}
                                    <td className="text-base w-20 min-w-[5rem]">
                                      {meeting.calendar_type === 'staff' ? (
                                        null
                                      ) : (
                                        <div className="flex flex-col items-center gap-0.5 w-14 flex-shrink-0">
                                          {renderEmployeeAvatar(lead.scheduler_id || lead.scheduler || meeting.scheduler, 'lg', false)}
                                          <span className="text-xs text-center leading-tight">{getEmployeeDisplayName(lead.scheduler || meeting.scheduler)}</span>
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="text-center py-8">
                        <CalendarIcon className="w-12 h-12 mx-auto text-gray-300 mb-4" />
                        <h3 className="text-lg font-semibold text-gray-600 mb-2">No Meetings Found</h3>
                        <p className="text-gray-500">
                          {hasMeetingsForDate(modalSelectedDate)
                            ? "No meetings match the selected staff filter for this date."
                            : `No meetings scheduled for ${new Date(modalSelectedDate).toLocaleDateString('en-US', {
                              weekday: 'long',
                              year: 'numeric',
                              month: 'long',
                              day: 'numeric'
                            })}.`
                          }
                        </p>
                        {!hasMeetingsForDate(modalSelectedDate) && (
                          <div className="mt-4">
                            <p className="text-sm text-gray-400 mb-2">Available dates with meetings:</p>
                            <div className="flex flex-wrap gap-2 justify-center">
                              {getAvailableDates().slice(0, 5).map(date => (
                                <button
                                  key={date}
                                  onClick={() => setModalSelectedDate(date)}
                                  className="btn btn-xs btn-outline text-gray-600 hover:bg-gray-100"
                                >
                                  {new Date(date).toLocaleDateString('en-US', {
                                    month: 'short',
                                    day: 'numeric'
                                  })}
                                </button>
                              ))}
                              {getAvailableDates().length > 5 && (
                                <span className="text-xs text-gray-400 self-center">
                                  +{getAvailableDates().length - 5} more
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}


                </div>
              )}
            </div>
          </div>
      </MobileBottomSheet>

      {/* Row action menu — bottom sheet on mobile, centered on desktop */}
      {selectedRowId && (() => {
        const selectedMeetingForActions = meetings.find(m => m.id === selectedRowId) || filteredMeetings.find(m => m.id === selectedRowId);
        if (!selectedMeetingForActions || !selectedMeetingForActions.lead || selectedMeetingForActions.calendar_type === 'staff') return null;
        const lead = selectedMeetingForActions.lead;

        return (
          <MobileBottomSheet
            open
            onClose={() => {
              setShowActionMenu(false);
              setSelectedRowId(null);
              setSelectedLeadForActions(null);
            }}
            hideDefaultHeader
            zIndex={50}
            sheetClassName="md:max-w-5xl"
            contentClassName="px-4 py-6 sm:px-8 sm:py-8"
          >
              <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 mb-5 sm:mb-6">
                <p className="text-center text-sm font-medium text-gray-500 m-0">
                  <span className="text-base font-semibold text-gray-900">{lead?.name || 'Client'}</span>
                  {lead?.lead_number ? (
                    <>
                      {' · '}
                      <span className="font-semibold text-gray-700">{lead.lead_number}</span>
                    </>
                  ) : null}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleViewClient(lead, e);
                    setShowActionMenu(false);
                    setSelectedRowId(null);
                    setSelectedLeadForActions(null);
                  }}
                  className="btn btn-primary shrink-0 inline-flex h-12 min-w-[8.5rem] sm:h-14 sm:min-w-[10rem] items-center justify-center gap-1.5 rounded-xl text-xs sm:text-sm font-semibold leading-snug px-4 sm:px-5 shadow-md hover:scale-[1.02] transition-all duration-200 border-0"
                  title="Enter lead page"
                >
                  <span>Enter lead page</span>
                  <ChevronRightIcon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" aria-hidden />
                </button>
              </div>
              <div className="flex flex-wrap items-start justify-center gap-3 sm:gap-5 md:gap-6">
                  {[
                    {
                      label: 'Call',
                      title: 'Call',
                      countKey: 'calls' as const,
                      icon: <PhoneIcon className="w-8 h-8" />,
                      buttonClass: 'bg-gray-900 text-white border-gray-900 hover:bg-gray-800',
                      onClick: () => handleCall(lead),
                    },
                    {
                      label: 'Email',
                      title: 'Email',
                      countKey: 'emails' as const,
                      icon: <EnvelopeIcon className="w-8 h-8" />,
                      buttonClass: 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700',
                      onClick: () => handleEmail(lead, selectedMeetingForActions),
                    },
                    {
                      label: 'WhatsApp',
                      title: 'WhatsApp',
                      countKey: 'whatsapp' as const,
                      icon: <FaWhatsapp className="w-8 h-8" />,
                      buttonClass: 'bg-[#25D366] text-white border-[#25D366] hover:bg-[#1ebe5d]',
                      onClick: () => handleWhatsApp(lead, selectedMeetingForActions),
                    },
                    {
                      label: 'Edit Lead',
                      title: 'Edit Lead',
                      icon: <PencilSquareIcon className="w-8 h-8" />,
                      buttonClass: 'bg-amber-500 text-white border-amber-500 hover:bg-amber-600',
                      onClick: () => handleEditLead(lead),
                    },
                    {
                      label: 'Documents',
                      title: 'Documents',
                      countKey: 'documents' as const,
                      icon: <FolderIcon className="w-8 h-8" />,
                      buttonClass: 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700',
                      onClick: () => handleDocuments(lead, selectedMeetingForActions),
                    },
                  ].map((action) => {
                    const count =
                      action.countKey && leadActionPanel && !leadActionPanelLoading
                        ? leadActionPanel.counts[action.countKey]
                        : null;
                    const badgeText =
                      count != null ? (count > 99 ? '99+' : String(count)) : null;

                    return (
                    <button
                      key={action.label}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        action.onClick();
                        setShowActionMenu(false);
                        setSelectedRowId(null);
                        setSelectedLeadForActions(null);
                      }}
                      className="flex flex-col items-center gap-2 sm:gap-3 min-w-[4.5rem] sm:min-w-[5.5rem] group"
                      title={
                        badgeText != null
                          ? `${action.title} (${badgeText})`
                          : action.title
                      }
                    >
                      <span className="relative inline-flex">
                        <span
                          className={`btn btn-circle h-16 w-16 sm:h-20 sm:w-20 border shadow-lg group-hover:scale-105 transition-transform duration-200 ${action.buttonClass}`}
                        >
                          {action.icon}
                        </span>
                        {badgeText != null && (
                          <span className="absolute -top-1 -right-1 min-w-[1.35rem] h-[1.35rem] px-1 flex items-center justify-center rounded-full bg-white text-gray-900 text-[11px] sm:text-xs font-bold shadow-md ring-2 ring-white">
                            {badgeText}
                          </span>
                        )}
                        {action.countKey && leadActionPanelLoading && (
                          <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-white/90 ring-2 ring-white">
                            <span className="loading loading-spinner loading-xs text-gray-600" />
                          </span>
                        )}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-gray-700 text-center leading-tight max-w-[5.5rem]">
                        {action.label}
                      </span>
                    </button>
                    );
                  })}
                </div>

                <CalendarLeadRecentInteractions
                  recent={leadActionPanel?.recent ?? null}
                  loading={leadActionPanelLoading}
                  onOpenTimeline={() => {
                    handleTimeline(lead);
                    setShowActionMenu(false);
                    setSelectedRowId(null);
                    setSelectedLeadForActions(null);
                  }}
                />
          </MobileBottomSheet>
        );
      })()}

      {/* Document Modal */}
      {isDocumentModalOpen ? (
        <DocumentModal
          isOpen={isDocumentModalOpen}
          onClose={() => {
            setIsDocumentModalOpen(false);
            setSelectedMeeting(null);
          }}
          leadNumber={selectedMeeting?.lead?.lead_number || selectedMeeting?.lead_number || ''}
          clientName={selectedMeeting?.lead?.name || selectedMeeting?.name || ''}
          onDocumentCountChange={() => { }}
        />
      ) : null}

      {staffMeetingDocsContext && isStaffMeetingDocumentModalOpen ? (
        <DocumentModal
          isOpen={isStaffMeetingDocumentModalOpen}
          onClose={() => {
            setIsStaffMeetingDocumentModalOpen(false);
            setStaffMeetingDocsContext(null);
          }}
          {...(staffMeetingDocsContext.mode === 'lead'
            ? {
                leadNumber: staffMeetingDocsContext.leadNumber,
                clientName: staffMeetingDocsContext.clientName,
                clientId: staffMeetingDocsContext.clientId,
                requireCaseDocumentClassification: true,
                restrictToClassificationSlug: 'sequence_of_events',
                initialClassificationSlug: 'sequence_of_events',
                modalTitle: 'Meeting documents',
              }
            : {
                staffMeetingId: staffMeetingDocsContext.staffMeetingId,
                staffMeetingTitle: staffMeetingDocsContext.meetingTitle,
                modalTitle: 'Meeting documents',
              })}
        />
      ) : null}


      {/* Portal-based Dropdown */}
      {activeDropdown && createPortal(
        <div
          data-portal-dropdown
          className="fixed z-[9999] max-h-32 overflow-y-auto border border-gray-200 rounded-lg bg-white shadow-lg"
          style={{
            left: dropdownPosition?.x || 0,
            ...(dropdownPosition?.openUpward
              ? { bottom: window.innerHeight - (dropdownPosition.y || 0), top: 'auto' }
              : { top: dropdownPosition?.y || 0, bottom: 'auto' }
            ),
            width: dropdownPosition?.width || 200,
            minWidth: '200px'
          }}
        >
          <div
            className="px-3 py-2 hover:bg-gray-100 cursor-pointer border-b border-gray-100"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleAssignStaff(activeDropdown.meetingId, activeDropdown.type === 'manager' ? 'meeting_manager' : 'helper', '');
              updateMeetingDropdownState(activeDropdown.meetingId, {
                [activeDropdown.type === 'manager' ? 'managerSearch' : 'helperSearch']: '',
                [activeDropdown.type === 'manager' ? 'showManagerDropdown' : 'showHelperDropdown']: false
              });
              handleDropdownClose();
            }}
          >
            <span className="text-sm text-gray-600">Clear assignment</span>
          </div>
          {availableStaff
            .filter(staff => {
              const state = getMeetingDropdownState(activeDropdown.meetingId);
              const searchTerm = activeDropdown.type === 'manager' ? state.managerSearch : state.helperSearch;
              return staff.toLowerCase().includes(searchTerm.toLowerCase());
            })
            .map((staff, index) => {
              const meeting = assignStaffMeetings.find(m => m.id === activeDropdown.meetingId);
              const isUnavailable = meeting ? isStaffUnavailable(staff, meeting.meeting_date, meeting.meeting_time) : false;
              return (
                <div
                  key={`${staff}-${index}-${activeDropdown.meetingId}-${activeDropdown.type}`}
                  className={`px-3 py-2 border-b border-gray-100 ${isUnavailable
                    ? 'bg-red-50 text-red-600 hover:bg-red-100'
                    : 'hover:bg-gray-100'
                    } cursor-pointer`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    // Always allow assignment - confirmation dialog will handle unavailability
                    handleAssignStaff(activeDropdown.meetingId, activeDropdown.type === 'manager' ? 'meeting_manager' : 'helper', staff);
                    updateMeetingDropdownState(activeDropdown.meetingId, {
                      [activeDropdown.type === 'manager' ? 'managerSearch' : 'helperSearch']: '',
                      [activeDropdown.type === 'manager' ? 'showManagerDropdown' : 'showHelperDropdown']: false
                    });
                    handleDropdownClose();
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm">{staff}</span>
                    {isUnavailable && (
                      <div className="flex items-center gap-1">
                        <ClockIcon className="w-3 h-3" />
                        <span className="text-xs">Unavailable</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
        </div>,
        document.body
      )}

      <PortalMeetingRequestsModal
        isOpen={showPortalMeetingRequestsModal}
        onClose={() => setShowPortalMeetingRequestsModal(false)}
        requests={portalMeetingRequests}
        loading={portalMeetingRequestsLoading}
        onUpdated={() => void refreshPortalMeetingRequests()}
      />

      {/* Teams Meeting Modal */}
      <TeamsMeetingModal
        isOpen={isTeamsMeetingModalOpen}
        onClose={() => {
          setIsTeamsMeetingModalOpen(false);
          // Refetch after a short delay so the new meeting is committed before we query (avoids "appears then disappears")
          setTimeout(() => setMeetingsRefreshTrigger(prev => prev + 1), 400);
        }}
        selectedDate={selectedDateForMeeting || undefined}
        selectedTime={selectedTimeForMeeting}
        staffEmployees={allEmployees}
      />

      {/* Staff Meeting Edit Modal */}
      <StaffMeetingEditModal
        isOpen={isStaffMeetingEditModalOpen}
        onClose={() => setIsStaffMeetingEditModalOpen(false)}
        meeting={selectedStaffMeeting}
        onOpenDocuments={(meeting, dbMeetingId) => openStaffMeetingDocuments(meeting, dbMeetingId)}
        onUpdate={() => {
          // Refresh staff meetings when updated
          if (appliedFromDate && appliedToDate) {
            fetchStaffMeetings(appliedFromDate, appliedToDate);
          }
          setMeetingsRefreshTrigger((t) => t + 1);
        }}
        onDelete={() => {
          // Refresh staff meetings when deleted
          if (appliedFromDate && appliedToDate) {
            fetchStaffMeetings(appliedFromDate, appliedToDate);
          }
          setMeetingsRefreshTrigger((t) => t + 1);
        }}
      />

      {/* Internal meeting participants modal */}
      <MobileBottomSheet
        open={isStaffParticipantsModalOpen}
        onClose={() => setIsStaffParticipantsModalOpen(false)}
        hideDefaultHeader
        mobileFullHeight
        zIndex={50}
        sheetClassName="md:max-w-3xl"
        contentClassName="!overflow-hidden flex flex-col min-h-0 p-0"
      >
          <div
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const m = selectedStaffMeetingForParticipants || {};
              const subtitle = String(m.meeting_subject || m.lead?.name || '').trim();
              const dateRaw = String(m.meeting_date || '').trim();
              const formattedDate =
                /^(\d{4})-(\d{2})-(\d{2})$/.test(dateRaw)
                  ? new Date(`${dateRaw}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
                  : dateRaw || '—';
              const isoStartRaw = m.staff_event_start_iso || m.start_date_time;
              const isoEndRaw = m.staff_event_end_iso || m.end_date_time;
              const pad2 = (n: number) => String(n).padStart(2, '0');
              let durMin: number | null = null;
              let startHm = String(m.meeting_time || '').slice(0, 5);
              let endHm = m.meeting_end_time ? String(m.meeting_end_time).slice(0, 5) : '';
              if (isoStartRaw && isoEndRaw) {
                const t0 = new Date(isoStartRaw).getTime();
                const t1 = new Date(isoEndRaw).getTime();
                const diff = Math.round((t1 - t0) / 60000);
                if (Number.isFinite(diff) && diff > 0) {
                  durMin = diff;
                  const sd = new Date(isoStartRaw);
                  startHm = `${pad2(sd.getHours())}:${pad2(sd.getMinutes())}`;
                  const ed = new Date(isoEndRaw);
                  endHm = `${pad2(ed.getHours())}:${pad2(ed.getMinutes())}`;
                }
              }
              if (durMin == null && /^(\d{4})-(\d{2})-(\d{2})$/.test(dateRaw) && startHm && endHm && endHm !== startHm) {
                const d0 = new Date(`${dateRaw}T${startHm}:00`);
                const d1 = new Date(`${dateRaw}T${endHm}:00`);
                const diff = Math.round((d1.getTime() - d0.getTime()) / 60000);
                if (Number.isFinite(diff) && diff > 0) durMin = diff;
              }
              if (durMin == null || durMin <= 0) {
                const d = typeof m.meeting_duration_minutes === 'number' ? Math.round(Number(m.meeting_duration_minutes)) : NaN;
                if (Number.isFinite(d) && d > 0) durMin = d;
              }
              let timeLabel = '—';
              if (startHm && endHm) {
                timeLabel =
                  startHm === endHm && durMin != null && durMin > 0 && isoStartRaw
                    ? (() => {
                        const sd = new Date(isoStartRaw).getTime();
                        const ed = new Date(sd + durMin * 60000);
                        return `${startHm}–${pad2(new Date(ed).getHours())}:${pad2(new Date(ed).getMinutes())}`;
                      })()
                    : `${startHm}–${endHm}`;
              } else if (startHm) {
                timeLabel = startHm;
              }
              const location = String(m.meeting_location || m.location || '').trim() || '—';
              const link = String(m.teams_meeting_url || '').trim();
              const address = String(m.custom_address || '').trim();

              const total = staffParticipants.length;
              const staffCount = staffParticipants.filter((p: any) => p?.type === 'staff').length;
              const firmCount = staffParticipants.filter((p: any) => p?.type === 'firm').length;
              const externCount = staffParticipants.filter((p: any) => p?.type === 'extern').length;

              const segmentTabs: Array<{ key: typeof staffParticipantSegment; label: string }> = [
                { key: 'all', label: 'All' },
                { key: 'staff', label: 'Staff' },
                { key: 'firm', label: 'Firm' },
                { key: 'extern', label: 'External' },
              ];

              return (
                <>
                  {/* Sticky header */}
                  <div className="sticky top-0 z-30 border-b border-gray-200 bg-white px-4 py-4 md:px-6 md:py-5" data-sheet-handle>
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 gap-y-2">
                          <div className="text-lg font-semibold tracking-tight text-gray-900">
                            {m.calendar_type === 'recruitment' ? 'Job interview' : 'Internal meeting'}
                          </div>
                          {m.calendar_type === 'recruitment' ? (
                            <InternalMeetingTypeBadge typeLabel="Staff" typeCode="staff" />
                          ) : (
                            renderInternalMeetingTypeBadge(m)
                          )}
                        </div>
                        <div className="mt-1 truncate text-sm text-gray-500">{subtitle || '—'}</div>
                      </div>

                      <div className="flex flex-shrink-0 items-center gap-1">
                        <MeetingNotifyControls
                          variant="toolbar"
                          modalZIndexClass="z-[60]"
                          alwaysShow
                          dbMeetingId={staffMeetingDbId}
                          meeting={{
                            id: staffMeetingDbId ?? m.id,
                            date: String(m.meeting_date || '').trim(),
                            time: String(m.meeting_time || '').slice(0, 5),
                            location: m.meeting_location ?? m.location ?? null,
                            link: m.teams_meeting_url || null,
                            brief: m.description || m.meeting_brief || null,
                            calendar_type: m.calendar_type === 'recruitment' ? 'recruitment' : 'staff',
                            custom_link: m.custom_link ?? null,
                            custom_address: m.custom_address ?? null,
                            manual_address: m.manual_address ?? null,
                          }}
                          client={(() => {
                            const lead = m.lead;
                            const hasRealLead =
                              lead &&
                              lead.id != null &&
                              String(lead.id) !== '' &&
                              !String(lead.id).startsWith('staff-') &&
                              lead.email !== '--';
                            if (hasRealLead) {
                              return {
                                id: lead.id,
                                name: lead.name || m.meeting_subject || 'Client',
                                email: lead.email || undefined,
                                phone: lead.phone || undefined,
                                mobile: lead.mobile || undefined,
                                lead_number: lead.lead_number || undefined,
                                lead_type: lead.lead_type || undefined,
                                language: lead.language || undefined,
                                language_id: lead.language_id ?? undefined,
                              };
                            }
                            return {
                              id: 'staff-meeting',
                              isStaffMeeting: true,
                              name: String(m.meeting_subject || m.lead?.name || 'Internal meeting').trim(),
                              email: undefined,
                              phone: undefined,
                              mobile: undefined,
                              lead_number: undefined,
                            };
                          })()}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm font-medium text-gray-700 gap-1.5"
                          onClick={() => {
                            openStaffMeetingDocuments(
                              selectedStaffMeetingForParticipants,
                              staffMeetingDbId,
                            );
                          }}
                        >
                          <DocumentArrowUpIcon className="h-5 w-5" />
                          Documents
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm font-medium text-gray-700"
                          onClick={() => {
                            setSelectedStaffMeeting(selectedStaffMeetingForParticipants);
                            setIsStaffMeetingEditModalOpen(true);
                            setIsStaffParticipantsModalOpen(false);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-circle"
                          aria-label="Close"
                          onClick={() => setIsStaffParticipantsModalOpen(false)}
                        >
                          <XMarkIcon className="h-6 w-6 text-gray-500" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex min-h-0 flex-1 flex-col">
                    {/* Meeting meta */}
                    <div className="px-6 pt-6">
                      <div className="rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600">
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                          <div className="flex items-center gap-2 min-w-0">
                            <CalendarIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                            <span className="truncate font-medium text-gray-700">{formattedDate}</span>
                          </div>
                          <div className="flex items-center gap-2 min-w-0">
                            <ClockIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                            <span className="truncate font-medium text-gray-700">{timeLabel}</span>
                          </div>
                          <div className="flex items-center gap-2 min-w-0">
                            <MapPinIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                            <span className="truncate font-medium text-gray-700">{location}</span>
                          </div>
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-base leading-none text-gray-300">⏱</span>
                            <span className="truncate font-medium text-gray-700">{durMin == null ? '—' : `${durMin}m`}</span>
                          </div>
                        </div>

                        {address ? (
                          <div className="mt-2 border-t border-gray-200 pt-2 text-xs text-gray-500">{address}</div>
                        ) : null}

                        {link ? (
                          <div className="mt-3 flex items-center justify-between gap-3 border-t border-gray-200 pt-3">
                            <div className="flex min-w-0 items-center gap-2">
                              <VideoCameraIcon className="h-4 w-4 flex-shrink-0 text-gray-400" />
                              <a
                                href={link}
                                target="_blank"
                                rel="noreferrer"
                                className="truncate text-sm font-medium text-primary hover:opacity-85"
                                title={link}
                                onClick={(e) => e.stopPropagation()}
                              >
                                Open meeting link
                              </a>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm text-gray-700"
                              onClick={(e) => {
                                e.stopPropagation();
                                void navigator.clipboard?.writeText(link);
                                toast.success('Link copied');
                              }}
                            >
                              Copy
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* Toolbar: tabs + search */}
                    {!staffParticipantsLoading && staffParticipants.length > 0 ? (
                      <div className="border-b border-gray-200 px-6 py-4">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          <div className="flex flex-wrap items-center gap-1 overflow-x-auto">
                            {segmentTabs.map((tab) => {
                              const counts: Record<string, number> = { all: total, staff: staffCount, firm: firmCount, extern: externCount };
                              const active = staffParticipantSegment === tab.key;
                              return (
                                <button
                                  key={tab.key}
                                  type="button"
                                  onClick={() => setStaffParticipantSegment(tab.key)}
                                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-medium transition-colors cursor-pointer ${
                                    active ? 'bg-gray-100 text-gray-900 shadow-[inset_0_-2px_0_0_rgb(229,231,235)]' : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800'
                                  }`}
                                >
                                  {tab.label} ({counts[String(tab.key)] ?? 0})
                                </button>
                              );
                            })}
                          </div>

                          <div className="relative w-full lg:max-w-xs">
                            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                            <input
                              className="input input-sm input-bordered h-10 w-full pl-10 pr-10 text-sm"
                              placeholder="Search participants…"
                              value={staffParticipantSearch}
                              onChange={(e) => setStaffParticipantSearch(e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                            />
                            {staffParticipantSearch.trim() ? (
                              <button
                                type="button"
                                aria-label="Clear search"
                                className="absolute right-2 top-1/2 btn btn-ghost btn-xs -translate-y-1/2 text-gray-500"
                                onClick={() => setStaffParticipantSearch('')}
                              >
                                <XMarkIcon className="h-4 w-4" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {/* Scroll region */}
                    <div className="relative min-h-0 flex-1">
                      <div className="h-full overflow-y-auto px-6 pb-8">
                        {staffParticipantsLoading ? (
                          <div className="flex items-center justify-center py-14">
                            <span className="loading loading-spinner loading-md"></span>
                          </div>
                        ) : staffParticipants.length === 0 ? (
                          <div className="text-sm text-gray-500">No participants found.</div>
                        ) : (
                          <div className="space-y-6 pt-6">
                            {staffParticipantAggregatedNotes.length > 0 ? (
                              <section className="space-y-3">
                                <div className="flex items-center gap-2">
                                  <DocumentTextIcon className="h-5 w-5 text-gray-400" />
                                  <div className="text-sm font-semibold text-gray-900">Notes</div>
                                </div>
                                <div className="divider my-0 before:bg-gray-200 after:bg-gray-200" />
                                <div className="rounded-xl bg-gray-50 px-4 py-3 text-sm whitespace-pre-wrap text-gray-700">
                                  {staffParticipantAggregatedNotes.join('\n\n')}
                                </div>
                              </section>
                            ) : null}

                            <section className={`space-y-3 ${staffParticipantAggregatedNotes.length ? 'pt-2' : ''}`}>
                              <div className="flex items-center justify-between gap-3">
                                <div className="text-sm font-semibold text-gray-900">
                                  Participants ({filteredStaffParticipants.length}
                                  {staffParticipantSegment === 'all' && staffParticipantSearch.trim() ? (
                                    <span className="ml-2 text-xs font-normal text-gray-400">filtered</span>
                                  ) : null}
                                  )
                                </div>
                              </div>

                              {filteredStaffParticipants.length === 0 ? (
                                <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-4 py-10 text-center text-sm text-gray-500">
                                  No participants match your filters.
                                </div>
                              ) : (
                                <div className="divide-y divide-gray-100 overflow-hidden rounded-xl border border-gray-100 bg-white">
                                  {filteredStaffParticipants.map((p: any, idx: number) => {
                                    const roleChip =
                                      p.type === 'staff'
                                        ? 'border-sky-200/70 bg-sky-50 text-sky-950/65'
                                        : p.type === 'firm'
                                          ? 'border-fuchsia-200/65 bg-fuchsia-50 text-fuchsia-950/65'
                                          : p.badge === 'Candidate'
                                            ? 'border-emerald-200/70 bg-emerald-50 text-emerald-950/65'
                                            : 'border-amber-200/70 bg-amber-50 text-amber-950/65';
                                    const badgeIcon =
                                      p.type === 'staff' ? (
                                        <UserIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                      ) : p.type === 'firm' ? (
                                        <UserGroupIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                      ) : (
                                        <UserPlusIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                                      );
                                    const initials = String(p.name || '?')
                                      .split(' ')
                                      .filter(Boolean)
                                      .slice(0, 2)
                                      .map((s: string) => s[0]?.toUpperCase())
                                      .join('');
                                    const rowKey = p.participantRowId ? String(p.participantRowId) : `${p.type}-${idx}-${p.name}`;

                                    return (
                                      <div
                                        key={rowKey}
                                        className="cursor-pointer px-3 py-3 transition-colors hover:bg-gray-50 sm:px-4"
                                        role="button"
                                        tabIndex={0}
                                      >
                                        <div className="flex items-start gap-2 sm:gap-3">
                                          <div className="relative h-[38px] w-[38px] flex-shrink-0 overflow-hidden rounded-full bg-gray-50 ring-1 ring-gray-200">
                                            {p.imageUrl ? (
                                              <img src={p.imageUrl} alt="" className="h-full w-full object-cover" />
                                            ) : (
                                              <span className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-gray-600">{initials || '?'}</span>
                                            )}
                                          </div>

                                          <div className="min-w-0 flex-1">
                                            <div className="truncate text-sm font-semibold text-gray-900">{p.name}</div>

                                            {(p.details?.email || p.details?.phone) ? (
                                              <div className="mt-1 truncate text-xs text-gray-500">
                                                {p.details?.email ? (
                                                  <a href={`mailto:${p.details.email}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                                                    {p.details.email}
                                                  </a>
                                                ) : null}
                                                {p.details?.email && p.details?.phone ? <span className="text-gray-400"> · </span> : null}
                                                {p.details?.phone ? (
                                                  <a href={`tel:${String(p.details.phone).replace(/[^\d+]/g, '')}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                                                    {p.details.phone}
                                                  </a>
                                                ) : null}
                                              </div>
                                            ) : null}

                                            {p.subtitle ? (
                                              <div className="mt-1 truncate text-xs text-gray-500">{p.subtitle}</div>
                                            ) : null}
                                          </div>

                                          <div
                                            data-staff-participant-actions
                                            className="relative flex flex-shrink-0 items-start gap-1"
                                            onClick={(e) => e.stopPropagation()}
                                          >
                                            <span
                                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${roleChip}`}
                                            >
                                              {badgeIcon}
                                              {p.badge === 'Candidate'
                                                ? 'Candidate'
                                                : p.type === 'extern'
                                                  ? 'External'
                                                  : p.badge}
                                            </span>

                                            {p.participantRowId ? (
                                              <>
                                                <button
                                                  type="button"
                                                  className="btn btn-ghost btn-xs btn-square text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                                                  aria-label="Participant actions"
                                                  aria-expanded={participantRowActionMenuId === String(p.participantRowId)}
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    const id = String(p.participantRowId);
                                                    setParticipantRowActionMenuId((v) => (v === id ? null : id));
                                                  }}
                                                >
                                                  <EllipsisVerticalIcon className="h-5 w-5" />
                                                </button>
                                                {participantRowActionMenuId === String(p.participantRowId) ? (
                                                  <div className="absolute right-0 top-[calc(100%+4px)] z-50 min-w-[9.5rem] rounded-lg border border-gray-100 bg-white py-1 shadow-lg">
                                                    <button
                                                      type="button"
                                                      className="block w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-gray-50 disabled:opacity-50"
                                                      disabled={removingParticipantId === String(p.participantRowId)}
                                                      onClick={() => void removeStaffMeetingParticipant(String(p.participantRowId))}
                                                    >
                                                      {removingParticipantId === String(p.participantRowId) ? 'Removing…' : 'Remove'}
                                                    </button>
                                                  </div>
                                                ) : null}
                                              </>
                                            ) : null}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </section>
                          </div>
                        )}
                      </div>

                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-white to-transparent" />
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
      </MobileBottomSheet>

      <BulkMeetingRemindersDrawer
        open={showBulkRemindersDrawer}
        meetings={selectedReminderMeetings}
        onClose={() => setShowBulkRemindersDrawer(false)}
        onSent={() => {
          setShowBulkRemindersDrawer(false);
          exitReminderSelectionMode();
          void refreshReminderMarks();
        }}
      />
    </div>
  );
};

export default CalendarPage; 