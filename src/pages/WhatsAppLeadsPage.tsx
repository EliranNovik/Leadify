import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { fetchAiMessageSuggestion } from '../lib/aiMessageSuggestion';
import WhatsAppAiAssistant, { WhatsAppAiOpenButton } from '../components/whatsapp/WhatsAppAiAssistant';
import { toast } from 'react-hot-toast';
import { usePersistedState } from '../hooks/usePersistedState';
import { useAdminRole } from '../hooks/useAdminRole';
import type { WhatsAppReadFilter } from '../lib/whatsappPageLoadHelpers';
import { buildApiUrl } from '../lib/api';
import { normalizeMessageUrlsForLinkify } from '../lib/normalizeMessageUrlsForLinkify';
import {
  fetchWhatsAppTemplates,
  type WhatsAppTemplate,
} from '../lib/whatsappTemplates';
import {
  applyWhatsAppFetchedMessages,
  createOptimisticOutgoingWhatsAppMessage,
  isOptimisticWhatsAppMessage,
  resolveOutgoingTemplateDisplayMessage,
  sortWhatsAppMessagesBySentAt,
} from '../lib/whatsappOptimisticMessage';
import { isWhatsAppSystemNotice } from '../lib/whatsappSystemNotice';
import { COMPANY_WHATSAPP_LINE, isCompanyWhatsAppBusinessNumber, latestIncomingOnCompanyLine } from '../lib/whatsappBusinessLine';
import { WhatsAppSystemNoticeLine } from '../components/whatsapp/WhatsAppSystemNoticeLine';
import {
  archiveWhatsAppLeadPhone,
  fetchArchivedWhatsAppLeadPhones,
  unarchiveWhatsAppLeadPhone,
} from '../lib/whatsappLeadsArchive';
import {
  WHATSAPP_OUTGOING_BUBBLE_CLASS,
  whatsAppBubbleShapeClass,
  WHATSAPP_INCOMING_BUBBLE_CLASS,
  WHATSAPP_CONTACT_PANEL_WIDTH_CLASS,
  WHATSAPP_LEADS_CHAT_SHEET_LEFT_CLASS,
  WHATSAPP_PANEL_EDGE_CLASS,
  whatsAppTimestampClass,
  WHATSAPP_READ_RECEIPT_ICON_CLASS,
  WHATSAPP_OUTGOING_EDIT_TEXTAREA_CLASS,
  WHATSAPP_OUTGOING_MESSAGE_GRADIENT,
  WHATSAPP_OUTGOING_TEXT_COLOR,
  WHATSAPP_OUTGOING_VOICE_PLAYER_CLASS,
  WHATSAPP_CHAT_HEADER_GLASS_CLASS,
  WHATSAPP_CHAT_THREAD_BG_CLASS,
  WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS,
  WHATSAPP_CHAT_BUBBLE_META_CLASS,
  WHATSAPP_BUBBLE_TEXT_CLASS,
  preserveWhatsAppLineBreaks,
  whatsAppChatBubbleAlignClass,
  WHATSAPP_COMPOSER_FIELD_CLASS,
  WHATSAPP_COMPOSER_TEXTAREA_CLASS,
  WHATSAPP_COMPOSER_TOOLS_BTN_CLASS,
  WHATSAPP_COMPOSER_SEND_BTN_CLASS,
  growWhatsAppComposerTextarea,
  whatsAppComposerDir,
  whatsAppComposerMaxHeightPx,
  WHATSAPP_READ_RECEIPT_COLOR,
  WHATSAPP_SENT_RECEIPT_COLOR,
  type WhatsAppMessageLinkStyle,
  whatsAppMessageLinkColor,
  whatsAppMessageLinkFontWeight,
  WHATSAPP_MESSAGE_BOLD_FONT_WEIGHT,
} from '../lib/whatsappOutgoingMessageStyle';
import { whatsAppMessageLinkLabel } from '../lib/whatsappMessageLinkLabel';
import {
  isPexWhatsAppThread,
  WhatsAppPexComposerHint,
  WhatsAppPexUnlockMenuItem,
  WhatsAppTemplateMenuItem,
  WhatsAppWindowLockBanner,
  whatsAppComposerLocked,
  whatsAppComposerTextDisabled,
  whatsAppLockedPlaceholder,
  whatsAppSendBlockedByWindow,
  whatsAppSendResultToast,
  whatsAppDispatchSucceeded,
  readWhatsAppSendJson,
  PEX_TEMPLATES_UNAVAILABLE,
  PEX_TEMPLATES_UNAVAILABLE_SHORT,
  resolveWhatsAppOutgoingSenderUi,
} from '../lib/pexWhatsAppChat';
import { playWhatsAppMessageSentSound } from '../lib/whatsappSendSound';
import { canonicalWhatsAppPhone, collectWhatsAppPhoneVariants, whatsAppPhonesMatch } from '../lib/whatsappPhone';
import {
  autoLinkWhatsAppPhonesToCrmMatches,
  filterWhatsAppLeadsWithoutCrmMatch,
  findCrmMatchesForWhatsAppPhones,
} from '../lib/whatsappLeadCrmMatch';
import { useWhatsAppTheme } from '../lib/whatsappTheme';
import WhatsAppThemeStyles from '../components/WhatsAppThemeStyles';
import WhatsAppThemeToggle from '../components/WhatsAppThemeToggle';
import WhatsAppIntakeChrome from '../components/whatsapp/WhatsAppIntakeChrome';
import WhatsAppConvertLeadCategoryModal from '../components/whatsapp/WhatsAppConvertLeadCategoryModal';
import {
  fetchWhatsAppIntakeRuntime,
  fetchWhatsAppIntakeSession,
  fetchWhatsAppIntakeTestConversations,
  formatWhatsAppIntakeCaseFacts,
  isWhatsAppIntakeTestPhone,
  proposedWhatsAppIntakeCategoryId,
  type WhatsAppIntakeCategory,
  type WhatsAppIntakeRuntime,
} from '../lib/whatsappIntakeApi';
import {
  readWhatsAppLeadsPageCache,
  writeWhatsAppLeadsPageCache,
} from '../lib/whatsappLeadsPageCache';
import { fetchLeadContacts } from '../lib/contactHelpers';
import {
  findWhatsAppMessagesMatchingPhone,
  linkUnconnectedWhatsAppMessagesToLead,
} from '../lib/whatsappChatMessages';
import { useRealtimeRefresh, type RealtimeChangePayload } from '../hooks/useRealtimeRefresh';
import { AI_AGENT_DISPLAY_NAME, AI_AGENT_EMPLOYEE_ID } from '../lib/aiAgentMailbox';
import WhatsAppTemplatePicker from '../components/whatsapp/WhatsAppTemplatePicker';
import { generateTemplateParameters } from '../lib/whatsappTemplateParams';
import { getTemplateParamDefinitions, generateParamsFromDefinitions } from '../lib/whatsappTemplateParamMapping';
import {
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  FaceSmileIcon,
  PaperClipIcon,
  XMarkIcon,
  PhoneIcon,
  UserPlusIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  DocumentTextIcon,
  PhotoIcon,
  FilmIcon,
  LockClosedIcon,
  LockOpenIcon,
  PencilIcon,
  TrashIcon,
  CheckIcon,
  ChevronDownIcon,
  UserGroupIcon,
  LinkIcon,
  MicrophoneIcon,
  PlusIcon,
  Cog6ToothIcon,
  EnvelopeIcon,
  InboxIcon,
  ArchiveBoxIcon,
  ArchiveBoxArrowDownIcon,
} from '@heroicons/react/24/outline';
import EmojiPicker from 'emoji-picker-react';
import { FaWhatsapp } from 'react-icons/fa';
import DocumentViewerModal, { type DocumentViewerItem } from '../components/DocumentViewerModal';
import VoiceMessagePlayer from '../components/whatsapp/VoiceMessagePlayer';
import VoiceMessageRecorder from '../components/whatsapp/VoiceMessageRecorder';
import WhatsAppDoubleCheckIcon from '../components/whatsapp/WhatsAppDoubleCheckIcon';
import WhatsAppAvatar from '../components/whatsapp/WhatsAppAvatar';
import WhatsAppLeadInfoPanel from '../components/whatsapp/WhatsAppLeadInfoPanel';
import { extractParenthesizedSourceCode } from '../lib/whatsappInboundSourceCode';

interface WhatsAppLead {
  id: number;
  lead_id: string | null;
  legacy_id: number | null;
  sender_name: string;
  direction: 'in' | 'out';
  message: string;
  sent_at: string;
  status: string;
  message_type: 'text' | 'image' | 'document' | 'audio' | 'video' | 'location' | 'contact' | 'button_response' | 'list_response';
  media_url?: string;
  media_id?: string;
  media_filename?: string;
  media_mime_type?: string;
  media_size?: number;
  caption?: string;
  whatsapp_message_id?: string;
  whatsapp_status?: 'sent' | 'delivered' | 'read' | 'failed';
  whatsapp_timestamp?: string;
  error_message?: string;
  phone_number?: string;
  /** Original `whatsapp_messages.phone_number` before canonical grouping (may include dashes). */
  stored_phone_number?: string;
  is_connected: boolean;
  message_count: number;
  unread_count?: number;
  last_message_at: string;
  profile_picture_url?: string | null; // WhatsApp profile picture URL
  voice_note?: boolean; // True if this is a voice note (not regular audio)
  transcript?: string | null;
}

const WHATSAPP_MEDIA_UNAVAILABLE_PLACEHOLDER =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgdmlld0JveD0iMCAwIDIwMCAyMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjAwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik01MCAxMDAgTDEwMCA1MCBMMTUwIDEwMCBMMTAwIDE1MCBMNTAgMTAwWiIgZmlsbD0iI0QxRDVEMCIvPgo8dGV4dCB4PSIxMDAiIHk9IjExMCIgZm9udC1mYW1pbHk9IkFyaWFsIiBmb250LXNpemU9IjE0IiBmaWxsPSIjNjc3NDhCIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5JbWFnZSBVbmF2YWlsYWJsZTwvdGV4dD4KPC9zdmc+';

const getMessageMediaRef = (message: { media_url?: string | null; media_id?: string | null }) =>
  message.media_url || message.media_id || null;

const resolveWhatsAppMediaUrl = (mediaRef?: string | null) => {
  if (!mediaRef) return null;
  if (mediaRef.startsWith('http')) return mediaRef;
  return buildApiUrl(`/api/whatsapp/media/${mediaRef}`);
};

function isWhatsAppVideoMessage(message: {
  message_type?: string | null;
  media_mime_type?: string | null;
  media_filename?: string | null;
  message?: string | null;
}): boolean {
  if (message.message_type === 'video') return true;
  const mime = (message.media_mime_type || '').toLowerCase();
  if (mime.startsWith('video/')) return true;
  const name = `${message.media_filename || ''} ${message.message || ''}`;
  return /\.(mp4|mov|webm|m4v|3gp|mkv)\b/i.test(name);
}

const UNCONNECTED_INBOUND_PAGE = 1000;
const UNCONNECTED_INBOUND_MAX = 8000;
const LEAD_THREAD_MAX = 4000;

/** PostgREST defaults to 1000 rows. Fan-out copies of connected chats fill that window. */
async function fetchUnconnectedWhatsAppInbound(): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; from < UNCONNECTED_INBOUND_MAX; from += UNCONNECTED_INBOUND_PAGE) {
    const to = from + UNCONNECTED_INBOUND_PAGE - 1;
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select('*')
      .eq('direction', 'in')
      .is('lead_id', null)
      .is('legacy_id', null)
      .is('contact_id', null)
      .not('phone_number', 'is', null)
      .neq('phone_number', '')
      .or(`business_phone_number_id.is.null,business_phone_number_id.eq.${COMPANY_WHATSAPP_LINE.phoneNumberId}`)
      .order('sent_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < UNCONNECTED_INBOUND_PAGE) break;
  }
  return rows;
}

function whatsAppLeadMessageDedupeKey(row: { whatsapp_message_id?: string | null; id?: number | string | null }): string {
  const wamid = String(row?.whatsapp_message_id || '').trim();
  return wamid ? `w:${wamid}` : `id:${row?.id}`;
}

function dedupeWhatsAppLeadThreadRows(rows: any[]): any[] {
  const ranked = [...rows].sort((a, b) => {
    const aOpen = !a?.lead_id && !a?.legacy_id ? 0 : 1;
    const bOpen = !b?.lead_id && !b?.legacy_id ? 0 : 1;
    if (aOpen !== bOpen) return aOpen - bOpen;
    return Number(a?.id || 0) - Number(b?.id || 0);
  });
  const seen = new Set<string>();
  const out: any[] = [];
  for (const row of ranked) {
    const key = whatsAppLeadMessageDedupeKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function dedupeWhatsAppLeadListRows(rows: any[]): any[] {
  const byKey = new Map<string, any>();
  for (const row of rows) {
    const key = whatsAppLeadMessageDedupeKey(row);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...row });
      continue;
    }
    if (row?.is_read) existing.is_read = true;
    if (new Date(row?.sent_at || 0) > new Date(existing?.sent_at || 0)) {
      byKey.set(key, { ...row, is_read: Boolean(existing.is_read || row.is_read) });
    }
  }
  return Array.from(byKey.values());
}

async function fetchWhatsAppLeadThreadByPhone(
  phone: string,
  extraPhones?: Array<string | null | undefined>,
): Promise<any[]> {
  const variants = collectWhatsAppPhoneVariants([phone, ...(extraPhones || [])]);
  let rows: any[] = [];
  if (variants.length) {
    const { data, error } = await supabase
      .from('whatsapp_messages')
      .select('*')
      .in('phone_number', variants)
      .order('sent_at', { ascending: false })
      .limit(LEAD_THREAD_MAX);
    if (error) throw error;
    rows = (data || []).filter((row) =>
      whatsAppPhonesMatch(row?.phone_number, phone) ||
      (extraPhones || []).some((candidate) => whatsAppPhonesMatch(row?.phone_number, candidate)),
    );
  }
  if (rows.length === 0) {
    rows = await findWhatsAppMessagesMatchingPhone(supabase, phone, {
      extraPhones,
      select: '*',
      maxRows: LEAD_THREAD_MAX,
    });
  }
  rows.sort((a, b) => new Date(b?.sent_at || 0).getTime() - new Date(a?.sent_at || 0).getTime());
  return dedupeWhatsAppLeadThreadRows(rows).filter((row) => isCompanyWhatsAppBusinessNumber(row.business_phone_number_id));
}

function extraPhonesForWhatsAppLead(lead: Pick<WhatsAppLead, 'stored_phone_number'> | null | undefined) {
  return lead?.stored_phone_number ? [lead.stored_phone_number] : [];
}

/** Chat bubble width — incoming and outgoing share one size. */
const getMessageBubbleWidthClass = (direction: 'in' | 'out') =>
  `${WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS} ${whatsAppChatBubbleAlignClass(direction)}`;

const getMessageMediaWidthClass = (direction: 'in' | 'out') =>
  `${WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS} ${whatsAppChatBubbleAlignClass(direction)}`;

const leadMatchesReadFilter = (lead: WhatsAppLead, filter: WhatsAppReadFilter): boolean => {
  if (filter === 'all') return true;
  const unread = lead.unread_count || 0;
  if (filter === 'unread') return unread > 0;
  if (filter === 'unanswered') return false;
  return unread === 0 && !!lead.last_message_at;
};

const leadHasSidebarDisplayName = (lead: WhatsAppLead): boolean => {
  const name = (lead.sender_name || '').trim();
  return !!name && name !== lead.phone_number && !/^\d+$/.test(name);
};

const getLeadSidebarTitle = (lead: WhatsAppLead): string =>
  leadHasSidebarDisplayName(lead) ? (lead.sender_name || '').trim() : 'Unknown contact';

const getLeadHeaderPhone = (lead: WhatsAppLead): string => {
  const digits = canonicalWhatsAppPhone(lead.phone_number || lead.stored_phone_number);
  if (digits) return `+${digits}`;
  return String(lead.phone_number || lead.stored_phone_number || '').trim();
};

const WhatsAppLeadsPage: React.FC = () => {
  const debugWaLeadsRenderStart = performance.now();
  // #region agent log
  const debugWaLeadsSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugWaLeadsRenderStart);
    if (ms > 80 && debugWaLeadsSlowLogs.current < 8) {
      debugWaLeadsSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H13',location:'WhatsAppLeadsPage.tsx:render',message:'whatsapp leads render slow',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  const { isSuperUser } = useAdminRole();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const cachedPage = readWhatsAppLeadsPageCache();
  const [leads, setLeads] = useState<WhatsAppLead[]>(() => cachedPage.leads);
  const [loading, setLoading] = useState(() => !cachedPage.hasList);
  const [allEmployees, setAllEmployees] = useState<any[]>(() => cachedPage.employees);
  const [searchTerm, setSearchTerm] = useState('');
  const [readFilter, setReadFilter] = usePersistedState<WhatsAppReadFilter>(
    'whatsapp_leads_readFilter',
    'all',
  );
  const [showArchivedView, setShowArchivedView] = usePersistedState(
    'whatsapp_leads_showArchived',
    false,
  );
  const [archivedPhones, setArchivedPhones] = useState<Set<string>>(
    () => new Set(cachedPage.archivedPhones),
  );
  const [archivedPhonesLoading, setArchivedPhonesLoading] = useState(() => !cachedPage.hasArchived);
  const [showSidePanelSettingsMenu, setShowSidePanelSettingsMenu] = useState(false);
  const sidePanelSettingsRef = useRef<HTMLDivElement>(null);
  const [showLeadInfoPanel, setShowLeadInfoPanel] = useState(false);
  const [selectedLead, setSelectedLead] = useState<WhatsAppLead | null>(() => cachedPage.selectedLead);
  const [isSwitchingChat, setIsSwitchingChat] = useState(false);
  const [messages, setMessages] = useState<any[]>(() => cachedPage.messages);
  const [newMessage, setNewMessage] = useState('');
  const [waAiOpen, setWaAiOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const whatsAppTheme = useWhatsAppTheme();
  const [intakeRuntime, setIntakeRuntime] = useState<WhatsAppIntakeRuntime | null>(
    () => cachedPage.intakeRuntime,
  );
  const intakeRuntimeRef = useRef<WhatsAppIntakeRuntime | null>(null);
  intakeRuntimeRef.current = intakeRuntime;
  const [testConversationLeads, setTestConversationLeads] = useState<WhatsAppLead[]>(() => {
    if (Array.isArray(cachedPage.testConversationLeads)) return cachedPage.testConversationLeads;
    return cachedPage.testConversationLead ? [cachedPage.testConversationLead] : [];
  });
  const testConversationLeadsRef = useRef<WhatsAppLead[]>([]);
  testConversationLeadsRef.current = testConversationLeads;
  const [isMobile, setIsMobile] = useState(false);
  const [showChat, setShowChat] = useState(() => cachedPage.showChat);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [timeLeft, setTimeLeft] = useState<string>('');
  const [isLocked, setIsLocked] = useState(false);
  const [pexWindowUnlocked, setPexWindowUnlocked] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const leadsListRef = useRef<HTMLDivElement>(null);
  const selectedLeadPhoneRef = useRef<string | null>(null);
  selectedLeadPhoneRef.current = selectedLead?.phone_number || null;
  const selectedLeadRef = useRef<WhatsAppLead | null>(null);
  selectedLeadRef.current = selectedLead;
  const ingestLiveLeadMessageRef = useRef<(row: Record<string, unknown>, eventType?: string) => void>(() => {});
  const leadsLookupInFlightRef = useRef(false);
  const leadsFetchGenRef = useRef(0);
  const pageMountedRef = useRef(true);
  const cachedMessagesPhoneRef = useRef<string | null>(cachedPage.messagesPhone);
  const suppressedMessageKeysRef = useRef<Set<string>>(new Set());
  const hadCachedListRef = useRef(cachedPage.hasList);
  const hadCachedArchivedRef = useRef(cachedPage.hasArchived);

  const mergeTestConversationLead = (rows: WhatsAppLead[]) => {
    const runtime = intakeRuntimeRef.current;
    const testLeads = testConversationLeadsRef.current;
    const withoutTest = rows.filter(
      (lead) =>
        !isWhatsAppIntakeTestPhone(lead.phone_number, runtime) &&
        !isWhatsAppIntakeTestPhone(lead.stored_phone_number, runtime),
    );
    if (!runtime?.testModeEnabled || testLeads.length === 0) {
      return runtime?.testModeEnabled ? rows : withoutTest;
    }
    return [...testLeads.map((lead) => ({ ...lead, is_connected: false })), ...withoutTest];
  };

  const withOpenConversationMarkedRead = (rows: WhatsAppLead[]) => {
    const merged = mergeTestConversationLead(rows);
    const phone = selectedLeadPhoneRef.current;
    if (!phone) return merged;
    return merged.map((lead) =>
      whatsAppPhonesMatch(lead.phone_number, phone) ||
      whatsAppPhonesMatch(lead.stored_phone_number, phone)
        ? { ...lead, unread_count: 0 }
        : lead,
    );
  };

  const clearUnreadForPhone = (phone: string | null | undefined) => {
    if (!phone) return;
    setLeads((prev) =>
      prev.map((lead) =>
        whatsAppPhonesMatch(lead.phone_number, phone) ||
        whatsAppPhonesMatch(lead.stored_phone_number, phone)
          ? { ...lead, unread_count: 0 }
          : lead,
      ),
    );
  };
  const mobileToolsRef = useRef<HTMLDivElement>(null);

  // Media modal state
  const [selectedMedia, setSelectedMedia] = useState<{ url: string, type: 'image' | 'video', caption?: string } | null>(null);
  const [videoViewer, setVideoViewer] = useState<{ docs: DocumentViewerItem[]; index: number } | null>(null);

  // Edit/Delete message state
  const [editingMessage, setEditingMessage] = useState<number | null>(null);
  const [editMessageText, setEditMessageText] = useState('');
  const [deletingMessage, setDeletingMessage] = useState<number | null>(null);
  const [showDeleteOptions, setShowDeleteOptions] = useState<number | null>(null);
  const [userCache, setUserCache] = useState<Record<string, string>>({});

  // Template state
  const [showTemplateSelector, setShowTemplateSelector] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [templateSearchTerm, setTemplateSearchTerm] = useState('');
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [selectedLanguage, setSelectedLanguage] = useState<string>('');

  // AI suggestions state
  const [isLoadingAI, setIsLoadingAI] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [showAISuggestions, setShowAISuggestions] = useState(false);

  // Mobile dropdown state
  const [showMobileDropdown, setShowMobileDropdown] = useState(false);

  // Emoji picker state
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);

  // Mobile input focus state
  const [isInputFocused, setIsInputFocused] = useState(false);

  // Dropdown and lead selection state
  const [showActionDropdown, setShowActionDropdown] = useState(false);
  const [showLeadSearchModal, setShowLeadSearchModal] = useState(false);
  const [leadSearchQuery, setLeadSearchQuery] = useState('');
  const [leadSearchResults, setLeadSearchResults] = useState<any[]>([]);
  const [isSearchingLeads, setIsSearchingLeads] = useState(false);
  const [actionType, setActionType] = useState<'sublead' | 'contact' | null>(null);
  const [convertLeadTarget, setConvertLeadTarget] = useState<WhatsAppLead | null>(null);
  const [convertCategoryLoading, setConvertCategoryLoading] = useState(false);
  const [convertCategories, setConvertCategories] = useState<WhatsAppIntakeCategory[]>([]);
  const [convertProposedCategoryId, setConvertProposedCategoryId] = useState<number | null>(null);


  // Helper function to fetch user name by ID
  const getUserName = async (userId: string) => {
    if (!userId) return null;
    if (userCache[userId]) return userCache[userId];

    try {
      const { data } = await supabase
        .from('users')
        .select('first_name, full_name')
        .eq('id', userId)
        .single();

      if (data) {
        const name = data.first_name || data.full_name || 'Unknown User';
        setUserCache(prev => ({ ...prev, [userId]: name }));
        return name;
      }
    } catch (error) {
      console.error('Error fetching user:', error);
    }
    return null;
  };

  useEffect(() => {
    pageMountedRef.current = true;
    return () => {
      pageMountedRef.current = false;
    };
  }, []);

  // Fetch current user info
  useEffect(() => {
    const fetchCurrentUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!pageMountedRef.current) return;
      if (user?.email) {
        // Only try database lookup if it looks like an email
        if (user.email.includes('@')) {
          const { data: userRow } = await supabase
            .from('users')
            .select('id, full_name, email, first_name')
            .eq('email', user.email)
            .single();

          if (!pageMountedRef.current) return;
          if (userRow) {
            setCurrentUser({ ...userRow, db_user_id: userRow.id });
            return;
          }
        }

        // Fallback: create a user object with available data
        const fallbackUser = {
          id: user.id,
          // No users row, so there is no valid value for columns that FK onto users(id).
          db_user_id: null,
          full_name: user.user_metadata?.full_name || user.user_metadata?.name || user.email,
          email: user.email
        };
        if (!pageMountedRef.current) return;
        setCurrentUser(fallbackUser);
      }
    };
    fetchCurrentUser();
  }, []);

  // Mobile detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Handle click outside to close emoji picker and mobile dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      if (isEmojiPickerOpen) {
        if (!target.closest('.emoji-picker-container') && !target.closest('button[type="button"]')) {
          setIsEmojiPickerOpen(false);
        }
      }

      if (showMobileDropdown) {
        if (mobileToolsRef.current && !mobileToolsRef.current.contains(target)) {
          setShowMobileDropdown(false);
        }
      }

      if (showTemplateSelector && mobileToolsRef.current && !mobileToolsRef.current.contains(target)) {
        setShowTemplateSelector(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isEmojiPickerOpen, showMobileDropdown, showTemplateSelector]);

  // Fetch employees
  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        const { data, error } = await supabase
          .from('tenants_employee')
          .select('id, display_name, photo_url, photo')
          .order('display_name', { ascending: true });

        if (!pageMountedRef.current) return;
        if (!error && data) {
          setAllEmployees(data);
          writeWhatsAppLeadsPageCache({ employees: data });
        }
      } catch (error) {
        console.error('Error fetching employees:', error);
      }
    };

    fetchEmployees();
  }, []);

  // Helper function to get employee by ID or name
  const getEmployeeById = (employeeIdOrName: string | number | null | undefined) => {
    if (!employeeIdOrName || employeeIdOrName === '---' || employeeIdOrName === '--' || employeeIdOrName === '') {
      return null;
    }

    // First, try to match by ID
    const employeeById = allEmployees.find((emp: any) => {
      const empId = typeof emp.id === 'bigint' ? Number(emp.id) : emp.id;
      const searchId = typeof employeeIdOrName === 'string' ? parseInt(employeeIdOrName, 10) : employeeIdOrName;

      if (isNaN(Number(searchId))) return false;

      if (empId.toString() === searchId.toString()) return true;
      if (Number(empId) === Number(searchId)) return true;

      return false;
    });

    if (employeeById) {
      return employeeById;
    }

    // If not found by ID, try to match by display name
    if (typeof employeeIdOrName === 'string') {
      const employeeByName = allEmployees.find((emp: any) => {
        if (!emp.display_name) return false;
        return emp.display_name.trim().toLowerCase() === employeeIdOrName.trim().toLowerCase();
      });

      if (employeeByName) {
        return employeeByName;
      }
    }

    return null;
  };

  // Helper function to get employee initials
  const getEmployeeInitials = (name: string | null | undefined): string => {
    if (!name || name === '---' || name === '--' || name === 'Not assigned') return '';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase();
  };

  // Component to render employee avatar
  const EmployeeAvatar: React.FC<{
    employeeId: string | number | null | undefined;
    size?: 'sm' | 'md' | 'lg';
  }> = ({ employeeId, size = 'sm' }) => {
    const [imageError, setImageError] = useState(false);
    const employee = getEmployeeById(employeeId);
    const sizeClasses = size === 'sm' ? 'w-8 h-8 text-xs' : size === 'md' ? 'w-12 h-12 text-sm' : 'w-16 h-16 text-base';

    if (!employee) {
      return null;
    }

    const photoUrl = employee.photo_url || employee.photo;
    const initials = getEmployeeInitials(employee.display_name);

    // If we know there's no photo URL or we have an error, show initials immediately
    if (imageError || !photoUrl) {
      return (
        <div
          className={`${sizeClasses} rounded-full flex items-center justify-center bg-green-100 text-green-700 font-semibold flex-shrink-0 cursor-pointer hover:opacity-80 transition-opacity`}
          onClick={() => {
            if (employee.id) {
              navigate(`/my-profile/${employee.id}`);
            }
          }}
          title={`View ${employee.display_name}'s profile`}
        >
          {initials}
        </div>
      );
    }

    // Try to render image
    return (
      <img
        src={photoUrl}
        alt={employee.display_name}
        className={`${sizeClasses} rounded-full object-cover flex-shrink-0 cursor-pointer hover:opacity-80 transition-opacity`}
        onClick={() => {
          if (employee.id) {
            navigate(`/my-profile/${employee.id}`);
          }
        }}
        onError={() => setImageError(true)}
        title={`View ${employee.display_name}'s profile`}
      />
    );
  };

  // Fetch WhatsApp templates
  useEffect(() => {
    const loadTemplates = async () => {
      try {
        console.log('🔄 Loading WhatsApp templates...');
        setIsLoadingTemplates(true);
        const fetchedTemplates = await fetchWhatsAppTemplates();
        if (!pageMountedRef.current) return;
        console.log('📦 Templates loaded:', fetchedTemplates.length, 'templates');
        setTemplates(fetchedTemplates);
      } catch (error) {
        console.error('❌ Error loading templates:', error);
        if (pageMountedRef.current) toast.error('Failed to load templates');
      } finally {
        if (pageMountedRef.current) setIsLoadingTemplates(false);
      }
    };

    loadTemplates();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadArchivedPhones = async () => {
      try {
        if (!hadCachedArchivedRef.current) {
          setArchivedPhonesLoading(true);
        }
        const phones = await fetchArchivedWhatsAppLeadPhones();
        if (!cancelled) {
          setArchivedPhones(phones);
          writeWhatsAppLeadsPageCache({
            archivedPhones: Array.from(phones),
            hasArchived: true,
          });
        }
      } catch {
        if (!cancelled) {
          toast.error('Failed to load archived conversations');
        }
      } finally {
        if (!cancelled) {
          setArchivedPhonesLoading(false);
        }
      }
    };
    void loadArchivedPhones();
    return () => {
      cancelled = true;
    };
  }, []);

  // Helper function to process messages and create leads map
  const processMessagesToLeads = (incomingMessages: any[]) => {
    const leadMap = new Map<string, WhatsAppLead>();

    dedupeWhatsAppLeadListRows(incomingMessages || []).forEach((message) => {
      // CRITICAL: Only use phone_number from database - never extract or fallback
      // This prevents different numbers from being grouped together
      const phoneNumber = message.phone_number || 'unknown';

      // Skip messages without a valid phone_number
      if (!phoneNumber || phoneNumber === 'unknown') {
        return;
      }

      const groupKey = canonicalWhatsAppPhone(phoneNumber) || phoneNumber;

      if (!leadMap.has(groupKey)) {
        const isConnected = !!message.lead_id || !!message.legacy_id || !!message.contact_id;
        const isUnread = !message.is_read || message.is_read === false;

        leadMap.set(groupKey, {
          ...message,
          phone_number: groupKey,
          stored_phone_number: phoneNumber,
          is_connected: isConnected,
          message_count: 1,
          unread_count: isUnread ? 1 : 0,
          last_message_at: message.sent_at
        });
      } else {
        const existingLead = leadMap.get(groupKey)!;
        existingLead.message_count += 1;

        const isUnread = !message.is_read || message.is_read === false;
        if (isUnread) {
          existingLead.unread_count = (existingLead.unread_count || 0) + 1;
        }

        if (new Date(message.sent_at) > new Date(existingLead.last_message_at)) {
          const updatedLead = {
            ...message,
            phone_number: groupKey,
            stored_phone_number: phoneNumber,
            message_count: existingLead.message_count,
            unread_count: existingLead.unread_count,
            last_message_at: message.sent_at
          };
          Object.assign(existingLead, updatedLead);
        }
      }
    });

    // Filter out connected leads and convert to array
    return Array.from(leadMap.values())
      .filter(lead => !lead.is_connected && lead.phone_number !== 'unknown')
      .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime());
  };

  const resolveUnconnectedWhatsAppLeads = async (incomingMessages: any[], fuzzy = true) => {
    const grouped = processMessagesToLeads(incomingMessages);
    const matches = await findCrmMatchesForWhatsAppPhones(
      supabase,
      grouped.flatMap((lead) => [lead.phone_number, lead.stored_phone_number]),
      { fuzzy },
    );
    const remaining = filterWhatsAppLeadsWithoutCrmMatch(grouped, matches);
    const matched = grouped.filter((lead) => !remaining.includes(lead));
    const matchedForLink = matched.filter(
      (lead) => !isWhatsAppIntakeTestPhone(lead.phone_number, intakeRuntimeRef.current)
        && !isWhatsAppIntakeTestPhone(lead.stored_phone_number, intakeRuntimeRef.current),
    );
    if (matchedForLink.length > 0) {
      void autoLinkWhatsAppPhonesToCrmMatches(supabase, matchedForLink, matches);
    }
    const runtime = intakeRuntimeRef.current;
    const testPhones = runtime?.testModeEnabled
      ? (runtime.testPhones?.length ? runtime.testPhones : runtime.testPhone ? [runtime.testPhone] : [])
      : [];
    for (const testPhone of testPhones) {
      const alreadyListed = remaining.some((lead) =>
        whatsAppPhonesMatch(lead.phone_number, testPhone) ||
        whatsAppPhonesMatch(lead.stored_phone_number, testPhone),
      );
      if (alreadyListed) continue;
      const testRows = await fetchWhatsAppLeadThreadByPhone(testPhone);
      if (testRows.length === 0) continue;
      const latest = testRows[0];
      remaining.unshift({
        id: latest.id,
        phone_number: canonicalWhatsAppPhone(testPhone) || testPhone,
        stored_phone_number: latest.phone_number,
        sender_name: latest.sender_name || 'Test Conversation',
        message: latest.message,
        message_count: testRows.length,
        unread_count: testRows.filter((row) => row.direction === 'in' && !row.is_read).length,
        last_message_at: latest.sent_at,
        profile_picture_url: latest.profile_picture_url,
        is_connected: false,
        lead_id: latest.lead_id || null,
        legacy_id: latest.legacy_id || null,
      });
    }
    return remaining;
  };

  useEffect(() => {
    const applyRuntime = (runtime: WhatsAppIntakeRuntime) => {
      if (!pageMountedRef.current) return;
      setIntakeRuntime(runtime);
      writeWhatsAppLeadsPageCache({ intakeRuntime: runtime });
    };
    void fetchWhatsAppIntakeRuntime().then(applyRuntime);
    const timer = window.setInterval(() => {
      void fetchWhatsAppIntakeRuntime().then(applyRuntime);
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!intakeRuntime) return;
    let cancelled = false;
    void fetchUnconnectedWhatsAppInbound()
      .then((incomingMessages) => resolveUnconnectedWhatsAppLeads(incomingMessages, false))
      .then((rows) => {
        if (!cancelled) setLeads(withOpenConversationMarkedRead(rows));
      })
      .catch((error) => {
        console.error('WhatsApp intake test conversation refresh failed:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [intakeRuntime?.testModeEnabled, intakeRuntime?.testPhone, intakeRuntime?.testPhones?.join('|')]);

  useEffect(() => {
    let cancelled = false;
    const loadTestConversation = async () => {
      const testPhones = intakeRuntime?.testModeEnabled
        ? (intakeRuntime.testPhones?.length ? intakeRuntime.testPhones : intakeRuntime.testPhone ? [intakeRuntime.testPhone] : [])
        : [];
      if (testPhones.length === 0) {
        if (!cancelled) {
          testConversationLeadsRef.current = [];
          setTestConversationLeads([]);
          setLeads((prev) => withOpenConversationMarkedRead(prev));
        }
        return;
      }
      const conversations = await fetchWhatsAppIntakeTestConversations();
      if (cancelled) return;
      const nextLeads: WhatsAppLead[] = conversations.map((conversation) => ({
        id: conversation.id,
        lead_id: conversation.lead_id || null,
        legacy_id: conversation.legacy_id ?? null,
        sender_name: conversation.sender_name || conversation.phone_number,
        direction: 'in',
        message: conversation.message || '',
        sent_at: conversation.last_message_at,
        status: 'received',
        message_type: 'text',
        phone_number: conversation.phone_number,
        stored_phone_number: conversation.stored_phone_number || conversation.phone_number,
        is_connected: false,
        message_count: conversation.message_count,
        unread_count: conversation.unread_count,
        last_message_at: conversation.last_message_at,
        profile_picture_url: conversation.profile_picture_url || null,
      }));
      testConversationLeadsRef.current = nextLeads;
      setTestConversationLeads(nextLeads);
      writeWhatsAppLeadsPageCache({ testConversationLeads: nextLeads, testConversationLead: nextLeads[0] || null });
      setLeads((prev) => withOpenConversationMarkedRead(prev));
    };
    void loadTestConversation();
    const timer = window.setInterval(() => {
      void loadTestConversation();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [intakeRuntime?.testModeEnabled, intakeRuntime?.testPhone, intakeRuntime?.testPhones?.join('|')]);

  // Fetch WhatsApp leads (messages from unconnected numbers)
  useEffect(() => {
    let cancelled = false;
    const fetchGen = ++leadsFetchGenRef.current;
    const fetchWhatsAppLeads = async (showLoading = true) => {
      if (leadsLookupInFlightRef.current) return;
      leadsLookupInFlightRef.current = true;
      try {
        if (showLoading) {
          setLoading(true);
        }
        console.log('🔍 Fetching WhatsApp leads...');

        const incomingMessages = await fetchUnconnectedWhatsAppInbound();
        if (cancelled || fetchGen !== leadsFetchGenRef.current) return;

        const exactLeads = await resolveUnconnectedWhatsAppLeads(incomingMessages, false);
        if (cancelled || fetchGen !== leadsFetchGenRef.current) return;
        console.log('📊 Unconnected leads found:', exactLeads.length);
        const exactRows = withOpenConversationMarkedRead(exactLeads);
        setLeads(exactRows);
        writeWhatsAppLeadsPageCache({ leads: exactRows, hasList: true });
        if (showLoading) {
          setLoading(false);
        }

        const unconnectedLeads = await resolveUnconnectedWhatsAppLeads(incomingMessages, true);
        if (cancelled || fetchGen !== leadsFetchGenRef.current) return;
        console.log('📊 Unconnected leads found:', unconnectedLeads.length);
        const fuzzyRows = withOpenConversationMarkedRead(unconnectedLeads);
        setLeads(fuzzyRows);
        writeWhatsAppLeadsPageCache({ leads: fuzzyRows, hasList: true });

      } catch (error) {
        console.error('Error fetching WhatsApp leads:', error);
        if (!cancelled && showLoading) {
          toast.error('Failed to load WhatsApp leads');
        }
      } finally {
        if (fetchGen === leadsFetchGenRef.current) {
          leadsLookupInFlightRef.current = false;
        }
        if (!cancelled && fetchGen === leadsFetchGenRef.current && showLoading) {
          setLoading(false);
        }
      }
    };

    fetchWhatsAppLeads(!hadCachedListRef.current);

    const interval = setInterval(() => fetchWhatsAppLeads(false), 15000);
    return () => {
      cancelled = true;
      leadsFetchGenRef.current += 1;
      leadsLookupInFlightRef.current = false;
      clearInterval(interval);
    };
  }, []);

  useRealtimeRefresh({
    channelName: 'whatsapp-leads-page',
    debounceMs: 50,
    tables: [
      {
        table: 'whatsapp_messages',
        match: (payload) => {
          const row = (payload.new || payload.old) as Record<string, unknown> | null;
          if (!row) return false;
          const unmatched = row.lead_id == null && row.legacy_id == null;
          if (unmatched) return true;
          const selectedPhone = selectedLeadPhoneRef.current;
          if (selectedPhone && row.phone_number) {
            return whatsAppPhonesMatch(String(row.phone_number), selectedPhone);
          }
          return false;
        },
      },
    ],
    onPayload: (payload: RealtimeChangePayload) => {
      const row = (payload.new || null) as Record<string, unknown> | null;
      if (row) ingestLiveLeadMessageRef.current(row, payload.eventType);
    },
    onChange: async () => {
      if (!pageMountedRef.current) return;
      const fetchGen = leadsFetchGenRef.current;
      try {
        const phone = selectedLeadPhoneRef.current;
        const selected = selectedLeadRef.current;
        if (phone) {
          const uniqueMessages = await fetchWhatsAppLeadThreadByPhone(
            phone,
            extraPhonesForWhatsAppLead(selected),
          );
          if (!pageMountedRef.current) return;
          const processedMessages = sortWhatsAppMessagesBySentAt(
            (uniqueMessages || []).map(processTemplateMessage),
          );
          setMessages((prev) => {
            const merged = applyWhatsAppFetchedMessages(processedMessages, prev, true);
            const next = merged.filter((message) => {
              if (typeof message.id === 'number' && suppressedMessageKeysRef.current.has(`id:${message.id}`)) {
                return false;
              }
              if (message.whatsapp_message_id && suppressedMessageKeysRef.current.has(`wa:${message.whatsapp_message_id}`)) {
                return false;
              }
              return true;
            });
            writeWhatsAppLeadsPageCache({ messages: next, messagesPhone: phone });
            cachedMessagesPhoneRef.current = phone;
            return next;
          });
        }
        if (leadsLookupInFlightRef.current) return;
        leadsLookupInFlightRef.current = true;
        const incomingMessages = await fetchUnconnectedWhatsAppInbound();
        if (!pageMountedRef.current || fetchGen !== leadsFetchGenRef.current) {
          if (fetchGen === leadsFetchGenRef.current) leadsLookupInFlightRef.current = false;
          return;
        }
        const exactRows = withOpenConversationMarkedRead(await resolveUnconnectedWhatsAppLeads(incomingMessages, false));
        if (!pageMountedRef.current || fetchGen !== leadsFetchGenRef.current) {
          if (fetchGen === leadsFetchGenRef.current) leadsLookupInFlightRef.current = false;
          return;
        }
        setLeads(exactRows);
        writeWhatsAppLeadsPageCache({ leads: exactRows, hasList: true });
        const fuzzyRows = withOpenConversationMarkedRead(await resolveUnconnectedWhatsAppLeads(incomingMessages, true));
        if (!pageMountedRef.current || fetchGen !== leadsFetchGenRef.current) {
          if (fetchGen === leadsFetchGenRef.current) leadsLookupInFlightRef.current = false;
          return;
        }
        setLeads(fuzzyRows);
        writeWhatsAppLeadsPageCache({ leads: fuzzyRows, hasList: true });
        leadsLookupInFlightRef.current = false;
      } catch (error) {
        if (fetchGen === leadsFetchGenRef.current) leadsLookupInFlightRef.current = false;
        console.error('WhatsApp leads realtime refresh failed:', error);
      }
    },
  });

  // Auto-select lead from URL parameter (when navigating from bell icon or intake activity)
  useEffect(() => {
    const phoneParam = searchParams.get('phone');
    if (!phoneParam) return;
    const normalizedPhoneParam = decodeURIComponent(phoneParam);
    if (selectedLead && whatsAppPhonesMatch(selectedLead.phone_number, normalizedPhoneParam)) {
      setSearchParams({});
      return;
    }

    const matchingLead = leads.find((lead) => {
      if (whatsAppPhonesMatch(lead.phone_number, normalizedPhoneParam)) return true;
      const extracted = extractPhoneNumber(lead.sender_name) || extractPhoneFromMessage(lead.message);
      if (extracted && whatsAppPhonesMatch(extracted, normalizedPhoneParam)) return true;
      return false;
    });

    if (matchingLead) {
      setSelectedLead({ ...matchingLead, unread_count: 0 });
      clearUnreadForPhone(matchingLead.phone_number);
      if (isMobile) {
        setShowChat(true);
      }
      setSearchParams({});
      return;
    }

    if (loading) return;
    let cancelled = false;
    void fetchWhatsAppLeadThreadByPhone(normalizedPhoneParam)
      .then((rows) => {
        if (cancelled || !rows.length) return;
        const latest = rows[0];
        const inbound = rows.find((row) => row.direction === 'in') || latest;
        const phone = canonicalWhatsAppPhone(normalizedPhoneParam) || normalizedPhoneParam;
        const syntheticLead: WhatsAppLead = {
          ...latest,
          phone_number: phone,
          stored_phone_number: latest.phone_number,
          sender_name: inbound.sender_name || phone,
          message_count: rows.length,
          unread_count: 0,
          last_message_at: latest.sent_at,
          is_connected: Boolean(latest.lead_id || latest.legacy_id || latest.contact_id),
        };
        setLeads((prev) => (
          prev.some((lead) => whatsAppPhonesMatch(lead.phone_number, phone) || whatsAppPhonesMatch(lead.stored_phone_number, phone))
            ? prev
            : [syntheticLead, ...prev]
        ));
        setSelectedLead(syntheticLead);
        if (isMobile) setShowChat(true);
        setSearchParams({});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [leads, searchParams, selectedLead, isMobile, setSearchParams, loading]);

  // Helper function to extract phone number from sender name
  const extractPhoneNumber = (senderName: string): string | null => {
    if (!senderName) return null;

    // Try to extract full phone number from various formats
    // Israeli phone numbers: +972501234567, 972501234567, 0501234567, 501234567
    const phoneRegex = /(\+?9725[0-9]{8}|05[0-9]{8}|5[0-9]{8})/;
    const match = senderName.match(phoneRegex);
    return match ? match[1] : null;
  };

  // Helper function to extract phone number from message content
  const extractPhoneFromMessage = (message: string): string | null => {
    if (!message) return null;

    // Try to extract full phone number from message content
    // Israeli phone numbers: +972501234567, 972501234567, 0501234567, 501234567
    const phoneRegex = /(\+?9725[0-9]{8}|05[0-9]{8}|5[0-9]{8})/;
    const match = message.match(phoneRegex);
    return match ? match[1] : null;
  };

  // Fetch messages for selected lead
  useEffect(() => {
    let cancelled = false;
    const fetchMessages = async (showSwitching = true) => {
      if (!selectedLead) {
        setMessages([]);
        cachedMessagesPhoneRef.current = null;
        writeWhatsAppLeadsPageCache({ messages: [], messagesPhone: null, selectedLead: null });
        setIsSwitchingChat(false);
        return;
      }

      const cachedThreadMatches =
        Boolean(cachedMessagesPhoneRef.current) &&
        whatsAppPhonesMatch(cachedMessagesPhoneRef.current, selectedLead.phone_number);
      if (showSwitching && !cachedThreadMatches) setIsSwitchingChat(true);
      if (showSwitching && !cachedThreadMatches) setMessages([]);

      try {
        console.log('🔄 Fetching messages for lead:', selectedLead.phone_number);

        const data = await fetchWhatsAppLeadThreadByPhone(
          selectedLead.phone_number,
          extraPhonesForWhatsAppLead(selectedLead),
        );
        if (cancelled) return;

        console.log('🔍 Query results:', {
          phoneNumber: selectedLead.phone_number,
          messagesCount: data?.length || 0
        });

        console.log('📨 Messages fetched for lead:', data?.length || 0);

        const processedMessages = sortWhatsAppMessagesBySentAt(
          (data || []).map(processTemplateMessage),
        );
        if (cancelled) return;
        const replaceThread = showSwitching && !cachedThreadMatches;
        setMessages((prev) => {
          const merged = replaceThread
            ? processedMessages
            : applyWhatsAppFetchedMessages(processedMessages, prev, true);
          const next = merged.filter((message) => {
            if (typeof message.id === 'number' && suppressedMessageKeysRef.current.has(`id:${message.id}`)) {
              return false;
            }
            if (message.whatsapp_message_id && suppressedMessageKeysRef.current.has(`wa:${message.whatsapp_message_id}`)) {
              return false;
            }
            return true;
          });
          cachedMessagesPhoneRef.current = selectedLead.phone_number || null;
          writeWhatsAppLeadsPageCache({
            messages: next,
            messagesPhone: selectedLead.phone_number || null,
            selectedLead,
          });
          return next;
        });
        if (showSwitching) setIsSwitchingChat(false);

        clearUnreadForPhone(selectedLead.phone_number);

        if (currentUser && selectedLead.phone_number) {
          try {
            const matchingRows = await findWhatsAppMessagesMatchingPhone(
              supabase,
              selectedLead.phone_number,
              {
                extraPhones: extraPhonesForWhatsAppLead(selectedLead),
                unconnectedOnly: true,
                select: 'id, direction, is_read',
              },
            );
            if (cancelled) return;
            const incomingMessageIds = matchingRows
              .filter(msg => msg.direction === 'in' && (!msg.is_read || msg.is_read === false))
              .map(msg => msg.id);

            if (incomingMessageIds.length > 0) {
              const { error } = await supabase
                .from('whatsapp_messages')
                .update({
                  is_read: true,
                  read_at: new Date().toISOString(),
                  read_by: currentUser.db_user_id ?? null
                })
                .in('id', incomingMessageIds);

              if (error) {
                console.error('Error marking messages as read:', error);
              } else {
                console.log(`✅ Marked ${incomingMessageIds.length} messages as read`);
                if (!cancelled) {
                  setMessages((prev) =>
                    prev.map((msg) =>
                      incomingMessageIds.includes(msg.id) ? { ...msg, is_read: true } : msg,
                    ),
                  );
                }
              }
            }
          } catch (error) {
            console.error('Error marking messages as read:', error);
          }
        }

        if (showSwitching) {
          setTimeout(() => {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
          }, 100);
        }

      } catch (error) {
        console.error('Error fetching messages:', error);
        if (!cancelled && showSwitching) {
          toast.error('Failed to load messages');
          setIsSwitchingChat(false);
        }
      }
    };

    const cachedThreadMatches =
      Boolean(selectedLead?.phone_number) &&
      Boolean(cachedMessagesPhoneRef.current) &&
      whatsAppPhonesMatch(cachedMessagesPhoneRef.current, selectedLead?.phone_number);
    fetchMessages(!cachedThreadMatches);
    const interval = setInterval(() => fetchMessages(false), 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [selectedLead]);

  const isPexChat = useMemo(
    () => isPexWhatsAppThread({ messages }),
    [messages],
  );

  useEffect(() => {
    setPexWindowUnlocked(false);
  }, [selectedLead?.id]);

  const pexAdminBypass = isPexChat && isSuperUser && pexWindowUnlocked;
  const inputLocked = whatsAppComposerLocked(isLocked, pexAdminBypass);

  const togglePexWindowUnlock = useCallback(() => {
    setPexWindowUnlocked((prev) => {
      const next = !prev;
      toast.success(
        next
          ? '24-hour window unlocked — you can send a test message'
          : '24-hour window re-locked',
      );
      return next;
    });
  }, []);

  // Update timer for 24-hour window
  useEffect(() => {
    if (!selectedLead) {
      setTimeLeft('');
      setIsLocked(false);
      return;
    }

    // Only a reply to the company line opens the window. A reply to another number does not.
    const lastIncomingMessage = latestIncomingOnCompanyLine(messages);

    if (lastIncomingMessage?.sent_at) {
      calculateTimeLeft(lastIncomingMessage.sent_at);

      // Update timer every minute
      const interval = setInterval(() => {
        calculateTimeLeft(lastIncomingMessage.sent_at as string);
      }, 60000); // Update every minute

      return () => clearInterval(interval);
    } else {
      setTimeLeft('');
      setIsLocked(true);
    }
  }, [selectedLead, messages, isPexChat]);

  useEffect(() => {
    if (!isPexChat) return;
    setShowTemplateSelector(false);
    setSelectedTemplate(null);
  }, [isPexChat]);

  // Load user names for edited/deleted messages
  useEffect(() => {
    const loadUserNames = async () => {
      const userIds = new Set<string>();

      messages.forEach(msg => {
        if ((msg as any).edited_by) userIds.add((msg as any).edited_by);
        if ((msg as any).deleted_by) userIds.add((msg as any).deleted_by);
      });

      for (const userId of userIds) {
        if (!userCache[userId]) {
          const name = await getUserName(userId);
          if (name) {
            setUserCache(prev => ({ ...prev, [userId]: name }));
          }
        }
      }
    };

    if (messages.length > 0) {
      loadUserNames();
    }
  }, [messages]);


  const leadIsArchived = useCallback(
    (lead: WhatsAppLead) =>
      !!lead.phone_number && archivedPhones.has(lead.phone_number),
    [archivedPhones],
  );

  const filteredLeads = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return leads
      .filter((lead) => {
        const archived = leadIsArchived(lead);
        return showArchivedView ? archived : !archived;
      })
      .filter((lead) => leadMatchesReadFilter(lead, readFilter))
      .filter(
        (lead) =>
          !term ||
          lead.phone_number?.includes(searchTerm) ||
          lead.sender_name.toLowerCase().includes(term) ||
          lead.message.toLowerCase().includes(term),
      )
      .sort(
        (a, b) =>
          new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime(),
      );
  }, [leads, readFilter, searchTerm, showArchivedView, leadIsArchived]);

  const inboxLeadCount = useMemo(
    () => leads.filter((lead) => !leadIsArchived(lead)).length,
    [leads, leadIsArchived],
  );

  const archivedLeadCount = useMemo(
    () => leads.filter((lead) => leadIsArchived(lead)).length,
    [leads, leadIsArchived],
  );

  const handleArchiveConversation = useCallback(async () => {
    if (!selectedLead?.phone_number) {
      toast.error('Select a conversation first');
      return;
    }
    setShowActionDropdown(false);

    const phone = selectedLead.phone_number;
    try {
      await archiveWhatsAppLeadPhone(phone);
      setArchivedPhones((prev) => new Set(prev).add(phone));
      setSelectedLead(null);
      setShowChat(false);
      setMessages([]);
      toast.success('Conversation archived');
    } catch {
      toast.error('Failed to archive conversation');
    }
  }, [selectedLead]);

  const handleUnarchiveConversation = useCallback(async () => {
    if (!selectedLead?.phone_number) {
      toast.error('Select a conversation first');
      return;
    }
    setShowActionDropdown(false);

    const phone = selectedLead.phone_number;
    try {
      await unarchiveWhatsAppLeadPhone(phone);
      setArchivedPhones((prev) => {
        const next = new Set(prev);
        next.delete(phone);
        return next;
      });
      setSelectedLead(null);
      setShowChat(false);
      setMessages([]);
      toast.success('Conversation restored to inbox');
    } catch {
      toast.error('Failed to restore conversation');
    }
  }, [selectedLead]);

  useEffect(() => {
    if (!selectedLead?.phone_number) return;
    const archived = archivedPhones.has(selectedLead.phone_number);
    const visibleInList = showArchivedView ? archived : !archived;
    if (!visibleInList) {
      setSelectedLead(null);
      setShowChat(false);
      setMessages([]);
    }
  }, [showArchivedView, archivedPhones, selectedLead?.phone_number]);

  const handleMarkConversationAsUnread = useCallback(async () => {
    if (!selectedLead?.phone_number) {
      toast.error('Select a conversation first');
      return;
    }
    setShowSidePanelSettingsMenu(false);

    const phone = selectedLead.phone_number;
    const latestIncoming = [...messages]
      .filter((msg) => msg.direction === 'in' && msg.phone_number === phone)
      .sort((a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime())[0];

    if (!latestIncoming?.id) {
      toast.error('No incoming message to mark as unread');
      return;
    }

    try {
      const { error } = await supabase
        .from('whatsapp_messages')
        .update({
          is_read: false,
          read_at: null,
          read_by: null,
        })
        .eq('id', latestIncoming.id);

      if (error) {
        throw error;
      }

      const patchLeadUnread = (lead: WhatsAppLead) =>
        lead.phone_number === phone ? { ...lead, unread_count: 1 } : lead;

      setLeads((prev) => prev.map(patchLeadUnread));
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === latestIncoming.id ? { ...msg, is_read: false } : msg,
        ),
      );
      setSelectedLead((prev) =>
        prev && prev.phone_number === phone ? { ...prev, unread_count: 1 } : prev,
      );

      toast.success('Marked as unread');
    } catch {
      toast.error('Failed to mark as unread');
    }
  }, [selectedLead, messages]);

  // Handle edit message
  const handleEditMessage = async (messageId: number, newText: string) => {
    try {
      const message = messages.find(m => m.id === messageId);
      if (!message || !message.whatsapp_message_id) {
        toast.error('Message ID not found');
        return;
      }

      const response = await fetch(buildApiUrl('/api/whatsapp/edit-message'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messageId: message.whatsapp_message_id,
          newMessage: newText,
          currentUserId: currentUser?.id
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Failed to edit message');
      }

      // Update message in local state
      setMessages(prev => prev.map(m =>
        m.id === messageId
          ? { ...m, message: newText, is_edited: true as any }
          : m
      ));

      setEditingMessage(null);
      setEditMessageText('');
      toast.success('Message edited (note: WhatsApp API does not support message editing, update is internal only)', { duration: 5000 });
    } catch (error) {
      console.error('Error editing message:', error);
      toast.error('Failed to edit message: ' + (error as Error).message);
    }
  };

  // Handle delete message
  const handleDeleteMessage = async (messageId: number, deleteForEveryone: boolean) => {
    try {
      const message = messages.find(m => m.id === messageId);
      if (!message || !message.whatsapp_message_id) {
        toast.error('Message ID not found');
        return;
      }

      const response = await fetch(buildApiUrl('/api/whatsapp/delete-message'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messageId: message.whatsapp_message_id,
          deleteForEveryone: deleteForEveryone,
          currentUserId: currentUser?.id
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Failed to delete message');
      }

      if (deleteForEveryone) {
        suppressedMessageKeysRef.current.add(`id:${messageId}`);
        if (message.whatsapp_message_id) {
          suppressedMessageKeysRef.current.add(`wa:${message.whatsapp_message_id}`);
        }
        // Remove message from local state
        setMessages(prev => prev.filter(m => m.id !== messageId));
        toast.success('Message deleted for everyone!');
      } else {
        // Mark as deleted for me
        setMessages(prev => prev.map(m =>
          m.id === messageId
            ? { ...m, is_deleted: true as any }
            : m
        ));
        toast.success('Message deleted!');
      }

      setDeletingMessage(null);
      setShowDeleteOptions(null);
    } catch (error) {
      console.error('Error deleting message:', error);
      toast.error('Failed to delete message: ' + (error as Error).message);
    }
  };

  // Send reply message
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPexChat && selectedTemplate) {
      toast.error(PEX_TEMPLATES_UNAVAILABLE);
      return;
    }
    if ((!newMessage.trim() && !selectedTemplate) || !selectedLead || !currentUser) return;

    setSending(true);
    let optimisticId: number | null = null;
    try {
      console.log('🚀 Sending reply message:', {
        message: newMessage.trim(),
        to: selectedLead.phone_number,
        sender: currentUser.full_name || currentUser.email,
        hasTemplate: !!selectedTemplate,
        templateName: selectedTemplate?.name360
      });

      // Store filled template content separately so we can use it for the local message display
      let filledTemplateContent: string | null = null;

      // Build the message payload
      const messagePayload: any = {
        leadId: null, // No lead ID for new WhatsApp leads
        phoneNumber: selectedLead.phone_number,
        message: selectedTemplate && selectedTemplate.params === '0'
          ? `TEMPLATE_MARKER:${selectedTemplate.title}`
          : newMessage.trim(),
        sender_name: currentUser.full_name || currentUser.email,
        hasTemplate: !!selectedTemplate,
        selectedTemplate: selectedTemplate?.title
      };

      // Check if we should send as template message
      if (selectedTemplate) {
        messagePayload.isTemplate = true;
        // Ensure templateId is sent as a number (not string) for proper database storage
        messagePayload.templateId = typeof selectedTemplate.id === 'string' ? parseInt(selectedTemplate.id, 10) : selectedTemplate.id;
        messagePayload.templateName = selectedTemplate.name360;
        messagePayload.templateLanguage = selectedTemplate.language;

        // Debug log to verify templateId is being sent
        console.log('📤 Template ID being sent:', messagePayload.templateId, '(type:', typeof messagePayload.templateId, ')');

        // Generate parameters based on actual param count
        const paramCount = Number(selectedTemplate.params) || 0;
        if (paramCount > 0) {
          // For WhatsApp leads, we need to construct a client-like object
          // Use lead_id if available (UUID), or legacy_id if available (number)
          // IMPORTANT: Do NOT use selectedLead.id (that's the WhatsApp message ID, not a lead ID)
          const clientForParams: any = {
            id: selectedLead.lead_id || (selectedLead.legacy_id ? `legacy_${selectedLead.legacy_id}` : undefined),
            name: selectedLead.sender_name || 'Client',
            lead_type: selectedLead.legacy_id ? 'legacy' : (selectedLead.lead_id ? 'new' : undefined),
            // For WhatsApp leads, we might not have a lead yet, so skip meeting lookup
            _isWhatsAppLead: true // Flag to indicate this is a WhatsApp lead without a proper lead
          };

          // If no lead_id or legacy_id, explicitly set id to undefined (not null, not the message ID)
          if (!selectedLead.lead_id && !selectedLead.legacy_id) {
            clientForParams.id = undefined;
            clientForParams.lead_type = undefined;
          }

          // Try to get specific param definitions first, otherwise use generic
          // This ensures phone, mobile, and email come from the user's data (same as WhatsAppPage)
          let templateParams: Array<{ type: string; text: string }> = [];

          try {
            const { getTemplateParamDefinitions, generateParamsFromDefinitions } = await import('../lib/whatsappTemplateParamMapping');
            const paramDefinitions = await getTemplateParamDefinitions(selectedTemplate.id, selectedTemplate.name360);

            if (paramDefinitions.length > 0) {
              console.log('✅ Using template-specific param definitions (Leads)');
              templateParams = await generateParamsFromDefinitions(paramDefinitions, clientForParams, null);
            } else {
              console.log('⚠️ No specific param definitions, using generic generation (Leads)');
              // Fallback to generic param generation
              const { generateTemplateParameters } = await import('../lib/whatsappTemplateParams');
              templateParams = await generateTemplateParameters(paramCount, clientForParams, null);
            }
          } catch (error) {
            console.error('❌ Error generating template parameters (Leads):', error);
            // Fallback to generic param generation
            const { generateTemplateParameters } = await import('../lib/whatsappTemplateParams');
            templateParams = await generateTemplateParameters(paramCount, clientForParams, null);
          }

          messagePayload.templateParameters = templateParams;

          // Generate the filled template content for display (replace {{1}}, {{2}}, etc. with actual values)
          filledTemplateContent = selectedTemplate.content || '';
          if (templateParams && templateParams.length > 0) {
            templateParams.forEach((param, index) => {
              if (param && param.text) {
                // Replace placeholder with actual value
                const value = param.text.trim() || `{{${index + 1}}}`;
                filledTemplateContent = filledTemplateContent!.replace(new RegExp(`\\{\\{${index + 1}\\}\\}`, 'g'), value);
              }
            });
          }

          messagePayload.message = filledTemplateContent || selectedTemplate.content || 'Template sent';
          console.log(`📱 Template with ${paramCount} param(s) - auto-filled parameters:`, messagePayload.templateParameters);
          console.log(`✅ Filled template content:`, filledTemplateContent);
        } else {
          // Template with no parameters
          messagePayload.templateParameters = [];
          filledTemplateContent = selectedTemplate.content || null;
          messagePayload.message = filledTemplateContent || `TEMPLATE_MARKER:${selectedTemplate.title}`;
        }
      }

      // Send message via WhatsApp API
      const templateSnapshot = selectedTemplate;
      const outgoingText = templateSnapshot
        ? resolveOutgoingTemplateDisplayMessage(
            templateSnapshot,
            filledTemplateContent || messagePayload.message,
            newMessage,
          )
        : newMessage.trim();

      optimisticId = -Date.now();
      const optimisticMsg = createOptimisticOutgoingWhatsAppMessage({
        phone_number: selectedLead.phone_number,
        sender_name: currentUser.full_name || currentUser.email,
        message: outgoingText,
        sent_at: new Date().toISOString(),
        template_id: templateSnapshot?.id,
      });
      optimisticMsg.id = optimisticId;

      setMessages((prev) => sortWhatsAppMessagesBySentAt([...prev, optimisticMsg]));
      setNewMessage('');
      setSelectedTemplate(null);
      if (isMobile) {
        setIsInputFocused(false);
        textareaRef.current?.blur();
      }

      const response = await fetch(buildApiUrl('/api/whatsapp/send-message'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(messagePayload),
      });

      const result = await readWhatsAppSendJson(response);

      if (!whatsAppDispatchSucceeded(response.ok, result)) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        throw new Error(result.error || 'Failed to send message');
      }

      setMessages((prev) =>
        sortWhatsAppMessagesBySentAt(
          prev.map((m) =>
            m.id === optimisticId
              ? {
                  ...m,
                  id: Date.now(),
                  whatsapp_message_id: result.messageId,
                  whatsapp_status: 'sent',
                  template_id: templateSnapshot?.id,
                  message: outgoingText,
                }
              : m,
          ),
        ),
      );

      // Refresh messages to get updated data (including any new incoming messages)
      // This will update the timer based on the latest message
      const refreshMessages = async () => {
        if (!selectedLead) return;

        try {
          const uniqueMessages = await fetchWhatsAppLeadThreadByPhone(
            selectedLead.phone_number,
            extraPhonesForWhatsAppLead(selectedLead),
          );
          const processedMessages = sortWhatsAppMessagesBySentAt(
            (uniqueMessages || []).map(processTemplateMessage),
          );

          setMessages((prevMessages) =>
            applyWhatsAppFetchedMessages(processedMessages, prevMessages, true),
          );
        } catch (error) {
          console.error('Error refreshing messages:', error);
        }
      };

      refreshMessages();
      const refreshLeads = async () => {
        try {
          const incomingMessages = await fetchUnconnectedWhatsAppInbound();
          const unconnectedLeads = await resolveUnconnectedWhatsAppLeads(incomingMessages, true);
          setLeads(withOpenConversationMarkedRead(unconnectedLeads));
        } catch (error) {
          console.error('Error refreshing leads:', error);
        }
      };
      refreshLeads();
      setTimeout(() => {
        refreshMessages();
      }, 400);

      // Reset textarea height
      setTimeout(() => {
        const textarea = textareaRef.current;
        if (textarea) {
          textarea.style.height = '40px';
        }
      }, 100);

      // Auto-scroll to bottom
      setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 100);

      playWhatsAppMessageSentSound();
      toast.success(whatsAppSendResultToast(result));
    } catch (error) {
      console.error('Error sending message:', error);
      if (optimisticId != null) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      }
      toast.error('Failed to send message: ' + (error as Error).message);
    } finally {
      setSending(false);
    }
  };

  // Send media message (optionally with a specific file)
  const handleSendMedia = async (fileOverride?: File) => {
    const fileToSend = fileOverride || selectedFile;

    if (!fileToSend || !selectedLead || !currentUser) {
      console.log('❌ Cannot send media - missing file, lead, or user:', { fileToSend, selectedFile, fileOverride, selectedLead, currentUser });
      return;
    }

    // Validate file object
    if (!(fileToSend instanceof File) && !(fileToSend instanceof Blob)) {
      console.error('❌ Invalid file object:', fileToSend);
      toast.error('Invalid file. Please try recording again.');
      return;
    }

    // Check if file is WebM format (not supported by WhatsApp)
    const isWebM = fileToSend.type?.includes('webm') || (fileToSend.name && fileToSend.name.endsWith('.webm'));
    if (isWebM) {
      const shouldContinue = window.confirm(
        '⚠️ WebM audio format is not supported by WhatsApp.\n\n' +
        'Your browser recorded in WebM format, which WhatsApp cannot accept.\n\n' +
        'Options:\n' +
        '1. Try recording again - your browser may use a supported format\n' +
        '2. Use Firefox browser which supports OGG/Opus format\n' +
        '3. Cancel and try a different approach\n\n' +
        'Do you want to try sending anyway? (It will likely fail)'
      );
      if (!shouldContinue) {
        if (!fileOverride) setSelectedFile(null);
        return;
      }
    }

    console.log('📤 Starting to send media:', {
      fileName: fileToSend.name,
      fileSize: fileToSend.size,
      fileType: fileToSend.type,
      leadId: selectedLead.id,
      leadName: selectedLead.sender_name
    });

    setUploadingMedia(true);
    try {
      const phoneNumber = selectedLead.phone_number;
      if (!phoneNumber) {
        toast.error('No phone number found for this lead');
        return;
      }

      // Create FormData for file upload
      const formData = new FormData();

      // Ensure we have a proper File object (not just a Blob)
      let fileForUpload: File;
      if (fileToSend instanceof File) {
        fileForUpload = fileToSend;
      } else if (fileToSend instanceof Blob) {
        // Convert Blob to File if needed
        const mimeType = fileToSend.type || 'audio/ogg;codecs=opus';
        const extension = mimeType.includes('ogg') ? 'ogg' : 'webm';
        fileForUpload = new File([fileToSend], `voice_${Date.now()}.${extension}`, { type: mimeType });
      } else {
        throw new Error('Invalid file type');
      }

      formData.append('file', fileForUpload);
      formData.append('leadId', selectedLead.lead_id || selectedLead.id.toString());
      if (selectedLead.phone_number) {
        formData.append('phoneNumber', selectedLead.phone_number);
      }

      // Upload media to WhatsApp
      const uploadResponse = await fetch(buildApiUrl('/api/whatsapp/upload-media'), {
        method: 'POST',
        body: formData,
      });

      const uploadResult = await uploadResponse.json();

      if (!uploadResponse.ok) {
        throw new Error(uploadResult.error || 'Failed to upload media');
      }

      // Send media message
      // Determine media type: check if it's a voice message (audio/webm or audio/ogg) or regular audio
      const isVoiceMessage = fileToSend.type.includes('webm') || fileToSend.type.includes('opus') || fileToSend.type.includes('ogg');
      const mediaType = fileToSend.type.startsWith('image/')
        ? 'image'
        : fileToSend.type.startsWith('audio/') || isVoiceMessage
          ? 'audio'
          : 'document';
      const senderName = currentUser.full_name || currentUser.email;
      const response = await fetch(buildApiUrl('/api/whatsapp/send-media'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          leadId: selectedLead.lead_id || selectedLead.id.toString(),
          mediaUrl: uploadResult.mediaId,
          mediaType: mediaType,
          caption: newMessage.trim() || undefined,
          phoneNumber: phoneNumber,
          sender_name: senderName,
          voiceNote: isVoiceMessage // Flag to indicate this is a voice note
        }),
      });

      const result = await response.json();

      if (!whatsAppDispatchSucceeded(response.ok, result)) {
        throw new Error(result.error || 'Failed to send media');
      }

      // Add message to local state
      console.log('📤 Sending media with sender:', senderName, 'from user:', currentUser);

      const newMsg = {
        id: Date.now(),
        lead_id: selectedLead.lead_id || selectedLead.id.toString(),
        sender_id: currentUser.id,
        sender_name: senderName,
        direction: 'out',
        message: newMessage.trim() || (isVoiceMessage ? 'Voice message' : `${mediaType} message`),
        sent_at: new Date().toISOString(),
        status: 'sent',
        message_type: mediaType as any,
        whatsapp_status: 'sent',
        whatsapp_message_id: result.messageId,
        media_url: uploadResult.mediaId,
        media_id: uploadResult.mediaId, // Also set media_id for compatibility
        caption: newMessage.trim() || undefined,
        voice_note: isVoiceMessage
      };

      setMessages(prev => [...prev, newMsg]);
      setNewMessage('');
      if (!fileOverride) {
        setSelectedFile(null);
      }
      setShowVoiceRecorder(false); // Close voice recorder if it was open
      playWhatsAppMessageSentSound();
      toast.success(result.via === 'pex' ? 'Media saved — PEX will send it' : 'Media sent via WhatsApp!');
    } catch (error) {
      console.error('Error sending media:', error);
      toast.error('Failed to send media: ' + (error as Error).message);
    } finally {
      setUploadingMedia(false);
    }
  };

  const loadConvertLeadCategories = async (phone: string) => {
    try {
      const intake = await fetchWhatsAppIntakeSession(phone);
      return {
        categories: Array.isArray(intake.categories) ? intake.categories as WhatsAppIntakeCategory[] : [],
        proposedCategoryId: proposedWhatsAppIntakeCategoryId(intake.session),
      };
    } catch (error) {
      console.error('Failed to load intake category for convert:', error);
      const { data } = await supabase
        .from('misc_category')
        .select('id, name, parent_id, active, misc_maincategory!parent_id ( id, name, active )')
        .order('name');
      return {
        categories: ((data || []) as WhatsAppIntakeCategory[]).filter((row: any) => row.active !== false),
        proposedCategoryId: null,
      };
    }
  };

  const openConvertLeadCategoryModal = async (lead: WhatsAppLead) => {
    setShowActionDropdown(false);
    setConvertLeadTarget(lead);
    setConvertCategories([]);
    setConvertProposedCategoryId(null);
    setConvertCategoryLoading(true);
    try {
      const loaded = await loadConvertLeadCategories(lead.phone_number || '');
      setConvertCategories(loaded.categories);
      setConvertProposedCategoryId(loaded.proposedCategoryId);
    } finally {
      setConvertCategoryLoading(false);
    }
  };

  const closeConvertLeadCategoryModal = () => {
    if (loading) return;
    setConvertLeadTarget(null);
    setConvertCategories([]);
    setConvertProposedCategoryId(null);
    setConvertCategoryLoading(false);
  };

  // Convert lead to client
  const handleConvertToLead = async (lead: WhatsAppLead, categoryId: number | null = null) => {
    try {
      setLoading(true);
      console.log('🔄 Converting WhatsApp lead to new lead:', lead);

      // Get current user information
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) {
        toast.error('User not authenticated');
        return;
      }

      const leadName = lead.sender_name?.trim() || lead.phone_number || 'WhatsApp Lead';
      const sourceCode = extractParenthesizedSourceCode(
        [lead.message, lead.caption].filter(Boolean).join('\n'),
      );

      let data: any = null;
      let error: any = null;
      let savedWithSourceCode = false;
      if (sourceCode != null) {
        const { data: sourceRow, error: sourceError } = await supabase
          .from('misc_leadsource')
          .select('id, name, active')
          .eq('code', sourceCode)
          .eq('active', true)
          .maybeSingle();
        if (sourceError) {
          console.error('WhatsApp source-code lookup failed:', sourceError);
        }
        if (sourceRow) {
          const created = await supabase.rpc('create_lead_with_source_validation', {
            p_lead_name: leadName,
            p_lead_email: null,
            p_lead_phone: lead.phone_number,
            p_lead_topic: null,
            p_lead_language: 'HE',
            p_lead_source: sourceRow.name || 'WhatsApp',
            p_created_by: user.email,
            p_source_code: sourceCode,
            p_balance_currency: 'NIS',
            p_proposal_currency: 'NIS',
            p_language_id: 2,
          });
          data = created.data;
          error = created.error;
          if (!error && data?.[0]?.id) {
            savedWithSourceCode = true;
            await supabase
              .from('leads')
              .update({
                language_id: 2,
                utm_params: {
                  arrived_via_whatsapp: true,
                  whatsapp_source_code: sourceCode,
                },
              })
              .eq('id', data[0].id);
          }
        }
      }

      if (!data && !error) {
        const created = await supabase.rpc('create_new_lead_v3', {
          p_lead_name: leadName,
          p_lead_email: null,
          p_lead_phone: lead.phone_number,
          p_lead_topic: 'WhatsApp Inquiry',
          p_lead_language: 'HE',
          p_lead_source: 'WhatsApp',
          p_created_by: user.email,
          p_balance_currency: 'NIS',
          p_proposal_currency: 'NIS',
        });
        data = created.data;
        error = created.error;
      }

      if (error) {
        console.error('Error creating lead:', error);
        toast.error('Failed to create lead');
        return;
      }

      const newLead = data?.[0];
      if (newLead?.id && !savedWithSourceCode) {
        await supabase.from('leads').update({ language_id: 2 }).eq('id', newLead.id);
      }
      if (!newLead) {
        toast.error('Could not create lead');
        return;
      }
      if (categoryId) {
        const { error: categoryError } = await supabase
          .from('leads')
          .update({ category_id: categoryId, category: null })
          .eq('id', newLead.id);
        if (categoryError) {
          console.error('Failed to save lead category:', categoryError);
          toast.error(`Lead ${newLead.lead_number} created, but the category could not be saved`);
        }
      }

      try {
        const intake = await fetchWhatsAppIntakeSession(lead.phone_number || '');
        const facts = formatWhatsAppIntakeCaseFacts(intake.session);
        if (facts) {
          const now = new Date().toISOString();
          const { error: factsError } = await supabase
            .from('leads')
            .update({
              facts,
              facts_created_by: user.email,
              facts_created_at: now,
              facts_last_edited_by: user.email,
              facts_last_edited_at: now,
            })
            .eq('id', newLead.id);
          if (factsError) {
            console.error('Failed to save intake summary to facts of case:', factsError);
          }
        }
      } catch (factsError) {
        console.error('Failed to load intake summary for facts of case:', factsError);
      }

      console.log('✅ Created new lead:', newLead);

      // Update the WhatsApp messages to link them to the new lead
      const linkResult = await linkUnconnectedWhatsAppMessagesToLead(
        supabase,
        lead.phone_number || '',
        {
          lead_id: newLead.id,
          legacy_id: null,
        },
        extraPhonesForWhatsAppLead(lead),
      );

      if (linkResult.error) {
        console.error('Error linking messages to lead:', linkResult.error);
        toast.error(`Lead ${newLead.lead_number} created, but WhatsApp messages could not be linked`);
        return;
      }
      if (linkResult.updated === 0) {
        toast.error(`Lead ${newLead.lead_number} created, but no WhatsApp messages matched this phone number`);
        return;
      }

      toast.success(`Lead ${newLead.lead_number} created successfully!`);

      setConvertLeadTarget(null);
      // Refresh the leads list to remove the converted lead
      setLeads(prevLeads => prevLeads.filter(l => l.id !== lead.id));
      setSelectedLead(null);

      // Navigate to the new lead's page
      window.location.href = `/clients/${newLead.lead_number}`;

    } catch (error) {
      console.error('Error converting lead:', error);
      toast.error('Failed to convert lead');
    } finally {
      setLoading(false);
    }
  };

  // Search leads from both leads and leads_lead tables
  const searchLeadsForSelection = async (query: string) => {
    if (!query.trim() || query.length < 2) {
      setLeadSearchResults([]);
      return;
    }

    setIsSearchingLeads(true);
    try {
      // Search in leads table (new leads)
      const { data: leadsData, error: leadsError } = await supabase
        .from('leads')
        .select(`
          id,
          lead_number,
          name,
          email,
          phone,
          mobile,
          stage
        `)
        .or(`lead_number.ilike.%${query}%,name.ilike.%${query}%,email.ilike.%${query}%`)
        .limit(10);

      // Search in leads_lead table (legacy leads)
      const { data: legacyLeadsData, error: legacyError } = await supabase
        .from('leads_lead')
        .select(`
          id,
          lead_number,
          name,
          email,
          phone,
          mobile,
          stage
        `)
        .or(`lead_number.ilike.%${query}%,name.ilike.%${query}%,email.ilike.%${query}%`)
        .limit(10);

      if (leadsError) console.error('Error searching leads:', leadsError);
      if (legacyError) console.error('Error searching legacy leads:', legacyError);

      // Combine and format results
      const allLeads = [
        ...(leadsData || []).map(lead => ({ ...lead, isLegacy: false })),
        ...(legacyLeadsData || []).map(lead => ({ ...lead, isLegacy: true }))
      ];

      // Deduplicate by lead_number
      const uniqueLeads = allLeads.filter((lead, index, self) =>
        index === self.findIndex(l => l.lead_number === lead.lead_number)
      );

      setLeadSearchResults(uniqueLeads.slice(0, 10));
    } catch (error) {
      console.error('Error in lead search:', error);
      setLeadSearchResults([]);
    } finally {
      setIsSearchingLeads(false);
    }
  };

  // Handle lead search input change
  useEffect(() => {
    if (showLeadSearchModal && leadSearchQuery) {
      const timeoutId = setTimeout(() => {
        searchLeadsForSelection(leadSearchQuery);
      }, 300);
      return () => clearTimeout(timeoutId);
    } else {
      setLeadSearchResults([]);
    }
  }, [leadSearchQuery, showLeadSearchModal]);

  useEffect(() => {
    writeWhatsAppLeadsPageCache({
      leads,
      selectedLead,
      messages,
      messagesPhone: cachedMessagesPhoneRef.current,
      archivedPhones: Array.from(archivedPhones),
      employees: allEmployees,
      intakeRuntime,
      testConversationLeads,
      showChat,
      hasList: hadCachedListRef.current || leads.length > 0 || !loading,
      hasArchived: hadCachedArchivedRef.current || !archivedPhonesLoading,
    });
    if (!loading) hadCachedListRef.current = true;
    if (!archivedPhonesLoading) hadCachedArchivedRef.current = true;
  }, [
    leads,
    selectedLead,
    messages,
    archivedPhones,
    allEmployees,
    intakeRuntime,
    testConversationLeads,
    showChat,
    loading,
    archivedPhonesLoading
  ]);

  useEffect(() => {
    if (!selectedLead) {
      setShowLeadInfoPanel(false);
    }
  }, [selectedLead?.id, selectedLead?.phone_number]);

  useEffect(() => {
    if (loading || !selectedLead?.phone_number) return;
    const stillListed = leads.some(
      (lead) =>
        whatsAppPhonesMatch(lead.phone_number, selectedLead.phone_number) ||
        whatsAppPhonesMatch(lead.stored_phone_number, selectedLead.phone_number),
    );
    if (stillListed) return;
    setSelectedLead(null);
    setShowChat(false);
    setMessages([]);
    setShowLeadInfoPanel(false);
  }, [leads, loading, selectedLead]);

  // Handle navigation to client page
  const handleNavigateToClient = (leadNumber: string, e: React.MouseEvent) => {
    const url = `/clients/${leadNumber}`;
    if (e.ctrlKey || e.metaKey) {
      window.open(url, '_blank');
    } else {
      window.location.href = url;
    }
  };

  // Handle create sublead
  const handleCreateSublead = async (parentLead: any) => {
    if (!selectedLead) return;

    try {
      setLoading(true);
      console.log('🔄 Creating sublead for parent:', parentLead);

      // Get current user information
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) {
        toast.error('User not authenticated');
        return;
      }

      const leadName = selectedLead.sender_name?.trim() || selectedLead.phone_number || 'WhatsApp Lead';
      const parentLeadNumber = parentLead.lead_number;

      // Generate sublead number (parent_number/sub_number)
      // First, find the highest sublead number for this parent
      const { data: existingSubLeads } = await supabase
        .from('leads')
        .select('lead_number')
        .like('lead_number', `${parentLeadNumber}/%`)
        .order('lead_number', { ascending: false })
        .limit(1);

      let subNumber = 1;
      if (existingSubLeads && existingSubLeads.length > 0) {
        const lastSubLead = existingSubLeads[0].lead_number;
        const match = lastSubLead.match(/\/(\d+)$/);
        if (match) {
          subNumber = parseInt(match[1], 10) + 1;
        }
      }

      const subLeadNumber = `${parentLeadNumber}/${subNumber}`;

      // Get parent lead's master_id and manual_id
      let masterId: string | number = parentLead.id;
      let manualId: string = parentLead.lead_number;

      if (!parentLead.isLegacy) {
        // For new leads, try to get master_id and manual_id from the parent
        const { data: parentLeadData } = await supabase
          .from('leads')
          .select('master_id, manual_id')
          .eq('id', parentLead.id)
          .maybeSingle();

        if (parentLeadData?.master_id) {
          masterId = parentLeadData.master_id;
        }
        if (parentLeadData?.manual_id) {
          manualId = parentLeadData.manual_id;
        } else {
          // Generate a new manual_id if parent doesn't have one
          const { data: maxLeadData } = await supabase
            .from('leads')
            .select('manual_id')
            .not('manual_id', 'is', null)
            .order('manual_id', { ascending: false })
            .limit(1)
            .single();

          if (maxLeadData?.manual_id) {
            const maxId = BigInt(String(maxLeadData.manual_id));
            manualId = (maxId + BigInt(1)).toString();
          } else {
            manualId = Date.now().toString();
          }
        }
      } else {
        // For legacy leads, extract numeric ID from lead_number
        const numericMatch = parentLead.lead_number.match(/\d+/);
        if (numericMatch) {
          masterId = parseInt(numericMatch[0], 10);
          manualId = parentLead.lead_number;
        }
      }

      const subLeadSourceCode = extractParenthesizedSourceCode(
        [selectedLead.message, selectedLead.caption].filter(Boolean).join('\n'),
      );
      let subLeadSourceName = 'WhatsApp';
      let subLeadSourceId: number | null = null;
      if (subLeadSourceCode != null) {
        const { data: sourceRow } = await supabase
          .from('misc_leadsource')
          .select('id, name')
          .eq('code', subLeadSourceCode)
          .eq('active', true)
          .maybeSingle();
        if (sourceRow?.id != null) {
          subLeadSourceId = Number(sourceRow.id);
          subLeadSourceName = sourceRow.name || subLeadSourceName;
        }
      }

      // Create sublead (default language_id 2 = HE)
      const subLeadData: Record<string, any> = {
        lead_number: subLeadNumber,
        master_id: masterId,
        manual_id: manualId,
        name: leadName,
        email: null,
        phone: selectedLead.phone_number || null,
        mobile: null,
        topic: 'WhatsApp Inquiry',
        language_id: 2,
        source: subLeadSourceName,
        ...(subLeadSourceId != null ? { source_id: subLeadSourceId } : {}),
        ...(subLeadSourceId != null
          ? {
              utm_params: {
                arrived_via_whatsapp: true,
                whatsapp_source_code: subLeadSourceCode,
              },
            }
          : {}),
        stage: 0,
        status: 'new',
        created_at: new Date().toISOString(),
        created_by: user.email,
        balance_currency: 'NIS',
        proposal_currency: 'NIS'
      };

      const { data: insertedSubLead, error: subLeadError } = await supabase
        .from('leads')
        .insert([subLeadData])
        .select('id')
        .single();

      if (subLeadError) {
        console.error('Error creating sublead:', subLeadError);
        toast.error('Failed to create sublead');
        return;
      }

      // Create contact for the sublead
      if (insertedSubLead?.id) {
        const { data: maxContactId } = await supabase
          .from('leads_contact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newContactId = maxContactId ? maxContactId.id + 1 : 1;
        const currentDate = new Date().toISOString().split('T')[0];

        const { error: contactError } = await supabase
          .from('leads_contact')
          .insert([{
            id: newContactId,
            name: leadName,
            mobile: null,
            phone: selectedLead.phone_number || null,
            email: null,
            newlead_id: insertedSubLead.id,
            cdate: currentDate,
            udate: currentDate
          }]);

        if (contactError) {
          console.error('Error creating contact:', contactError);
        } else {
          // Create relationship
          const { data: maxRelationshipId } = await supabase
            .from('lead_leadcontact')
            .select('id')
            .order('id', { ascending: false })
            .limit(1)
            .single();

          const newRelationshipId = maxRelationshipId ? maxRelationshipId.id + 1 : 1;

          const { error: relationshipError } = await supabase
            .from('lead_leadcontact')
            .insert([{
              id: newRelationshipId,
              contact_id: newContactId,
              newlead_id: insertedSubLead.id,
              main: 'true'
            }]);

          if (relationshipError) {
            console.error('Error creating contact relationship:', relationshipError);
          }
        }
      }

      // Update WhatsApp messages to link them to the sublead
      const linkResult = await linkUnconnectedWhatsAppMessagesToLead(
        supabase,
        selectedLead.phone_number || '',
        {
          lead_id: insertedSubLead.id,
          legacy_id: null,
        },
        extraPhonesForWhatsAppLead(selectedLead),
      );

      if (linkResult.error) {
        console.error('Error linking messages to sublead:', linkResult.error);
        toast.error(`Sublead ${subLeadNumber} created, but WhatsApp messages could not be linked`);
        return;
      }
      if (linkResult.updated === 0) {
        toast.error(`Sublead ${subLeadNumber} created, but no WhatsApp messages matched this phone number`);
        return;
      }

      toast.success(`Sublead ${subLeadNumber} created successfully!`);

      // Refresh the leads list
      setLeads(prevLeads => prevLeads.filter(l => l.id !== selectedLead.id));
      setSelectedLead(null);
      setShowLeadSearchModal(false);
      setShowActionDropdown(false);

      // Navigate to the sublead's page
      window.location.href = `/clients/${subLeadNumber}`;

    } catch (error) {
      console.error('Error creating sublead:', error);
      toast.error('Failed to create sublead');
    } finally {
      setLoading(false);
    }
  };

  // Handle add as contact to lead
  const handleAddAsContact = async (targetLead: any) => {
    if (!selectedLead) return;

    try {
      setLoading(true);
      console.log('🔄 Adding WhatsApp lead as contact to:', targetLead);

      const leadName = selectedLead.sender_name?.trim() || selectedLead.phone_number || 'WhatsApp Contact';
      const targetLeadId = targetLead.id;
      const isLegacyLead = targetLead.isLegacy;
      const phonesToMatch = [selectedLead.phone_number, selectedLead.stored_phone_number].filter(Boolean) as string[];
      const existingContacts = await fetchLeadContacts(targetLeadId, Boolean(isLegacyLead));
      const existingContact = existingContacts.find((contact) =>
        phonesToMatch.some(
          (phone) =>
            whatsAppPhonesMatch(contact.phone, phone) || whatsAppPhonesMatch(contact.mobile, phone),
        ),
      );
      let contactIdToLink: number | null = existingContact?.id ?? null;

      // For legacy leads, create contact without lead_id/newlead_id, then link via lead_leadcontact
      // For new leads, use newlead_id in leads_contact and newlead_id in lead_leadcontact
      if (!contactIdToLink && isLegacyLead) {
        // Get the next available contact ID
        const { data: maxContactId } = await supabase
          .from('leads_contact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newContactId = maxContactId ? maxContactId.id + 1 : 1;
        const currentDate = new Date().toISOString().split('T')[0];

        // Create contact (without lead_id or newlead_id for legacy leads)
        let contactResult = await supabase
          .from('leads_contact')
          .insert([{
            id: newContactId,
            name: leadName,
            mobile: null,
            phone: selectedLead.phone_number || null,
            email: null,
            cdate: currentDate,
            udate: currentDate
          }])
          .select('id')
          .single();

        // If duplicate key error, get next available ID
        if (contactResult.error && contactResult.error.code === '23505') {
          const { data: maxIdData } = await supabase
            .from('leads_contact')
            .select('id')
            .order('id', { ascending: false })
            .limit(1)
            .single();

          const nextId = maxIdData ? maxIdData.id + 1 : 1;
          contactResult = await supabase
            .from('leads_contact')
            .insert([{
              id: nextId,
              name: leadName,
              mobile: null,
              phone: selectedLead.phone_number || null,
              email: null,
              cdate: currentDate,
              udate: currentDate
            }])
            .select('id')
            .single();
        }

        if (contactResult.error || !contactResult.data) {
          console.error('Error creating contact:', contactResult.error);
          toast.error('Failed to create contact');
          return;
        }

        const finalContactId = contactResult.data.id;

        // Create relationship in lead_leadcontact with lead_id for legacy leads
        const { data: maxRelationshipId } = await supabase
          .from('lead_leadcontact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newRelationshipId = maxRelationshipId ? maxRelationshipId.id + 1 : 1;

        let relationshipResult = await supabase
          .from('lead_leadcontact')
          .insert([{
            id: newRelationshipId,
            contact_id: finalContactId,
            lead_id: targetLeadId, // For legacy leads
            main: 'false'
          }]);

        // If duplicate key error, get next available ID
        if (relationshipResult.error && relationshipResult.error.code === '23505') {
          const { data: maxRelIdData } = await supabase
            .from('lead_leadcontact')
            .select('id')
            .order('id', { ascending: false })
            .limit(1)
            .single();

          const nextRelId = maxRelIdData ? maxRelIdData.id + 1 : 1;
          relationshipResult = await supabase
            .from('lead_leadcontact')
            .insert([{
              id: nextRelId,
              contact_id: finalContactId,
              lead_id: targetLeadId,
              main: 'false'
            }]);
        }

        if (relationshipResult.error) {
          console.error('Error creating contact relationship:', relationshipResult.error);
          toast.error('Failed to link contact to lead');
          return;
        }

        contactIdToLink = finalContactId;
      } else if (!contactIdToLink) {
        // For new leads
        const { data: maxContactId } = await supabase
          .from('leads_contact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newContactId = maxContactId ? maxContactId.id + 1 : 1;
        const currentDate = new Date().toISOString().split('T')[0];

        // Create contact
        const { error: contactError } = await supabase
          .from('leads_contact')
          .insert([{
            id: newContactId,
            name: leadName,
            mobile: null,
            phone: selectedLead.phone_number || null,
            email: null,
            newlead_id: targetLeadId, // For new leads
            cdate: currentDate,
            udate: currentDate
          }]);

        if (contactError) {
          console.error('Error creating contact:', contactError);
          toast.error('Failed to create contact');
          return;
        }

        // Create relationship
        const { data: maxRelationshipId } = await supabase
          .from('lead_leadcontact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newRelationshipId = maxRelationshipId ? maxRelationshipId.id + 1 : 1;

        const { error: relationshipError } = await supabase
          .from('lead_leadcontact')
          .insert([{
            id: newRelationshipId,
            contact_id: newContactId,
            newlead_id: targetLeadId, // For new leads
            main: 'false'
          }]);

        if (relationshipError) {
          console.error('Error creating contact relationship:', relationshipError);
          toast.error('Failed to link contact to lead');
          return;
        }

        contactIdToLink = newContactId;
      }

      const linkResult = await linkUnconnectedWhatsAppMessagesToLead(
        supabase,
        selectedLead.phone_number || '',
        {
          lead_id: isLegacyLead ? null : targetLeadId,
          legacy_id: isLegacyLead ? targetLeadId : null,
          contact_id: contactIdToLink,
        },
        extraPhonesForWhatsAppLead(selectedLead),
      );

      if (linkResult.error) {
        console.error('Error linking messages to lead:', linkResult.error);
        toast.error('Contact saved, but WhatsApp messages could not be linked');
        return;
      }
      if (linkResult.updated === 0) {
        toast.error('No WhatsApp messages matched this phone number — the chat was not assigned');
        return;
      }

      toast.success(`Contact added to lead ${targetLead.lead_number} successfully!`);

      // Refresh the leads list
      setLeads(prevLeads => prevLeads.filter(l => l.id !== selectedLead.id));
      setSelectedLead(null);
      setShowLeadSearchModal(false);
      setShowActionDropdown(false);

      // Navigate to the target lead's page
      window.location.href = `/clients/${targetLead.lead_number}`;

    } catch (error) {
      console.error('Error adding contact:', error);
      toast.error('Failed to add contact');
    } finally {
      setLoading(false);
    }
  };

  // Format time
  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp);
    const now = new Date();
    const diffTime = now.getTime() - date.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } else if (diffDays <= 7) {
      return date.toLocaleDateString([], { weekday: 'short' });
    } else {
      return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
  };

  // Format date separator (WhatsApp-style)
  const formatDateSeparator = (timestamp: string) => {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    // Check if the date is today
    if (date.toDateString() === today.toDateString()) {
      return 'Today';
    }
    // Check if the date is yesterday
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    // Check if the date is within the last 7 days
    const diffTime = today.getTime() - date.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 7) {
      return date.toLocaleDateString('en-US', { weekday: 'long' });
    }
    // Otherwise, show the full date
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  // Calculate time left in 24-hour window for WhatsApp messaging
  const calculateTimeLeft = (lastMessageTime: string) => {
    const lastMessage = new Date(lastMessageTime);
    const now = new Date();
    const diffMs = now.getTime() - lastMessage.getTime();
    const hoursLeft = 24 - (diffMs / (1000 * 60 * 60));

    if (hoursLeft <= 0) {
      setIsLocked(true);
      setTimeLeft('Locked');
      return;
    }

    setIsLocked(false);
    const hours = Math.floor(hoursLeft);
    const minutes = Math.floor((hoursLeft - hours) * 60);

    if (hours > 0) {
      setTimeLeft(`${hours}h ${minutes}m`);
    } else {
      setTimeLeft(`${minutes}m`);
    }
  };

  // Check if a lead is locked (24 hours passed since last message)
  const isLeadLocked = (lastMessageTime: string) => {
    const lastMessage = new Date(lastMessageTime);
    const now = new Date();
    const diffMs = now.getTime() - lastMessage.getTime();
    const hoursPassed = diffMs / (1000 * 60 * 60);
    return hoursPassed > 24;
  };

  // Get message preview
  const getMessagePreview = (message: string) => {
    return message.length > 50 ? message.substring(0, 50) + '...' : message;
  };

  // Helper function to get document icon
  const getDocumentIcon = (mimeType?: string) => {
    if (!mimeType) return DocumentTextIcon;
    if (mimeType.includes('image/')) return PhotoIcon;
    if (mimeType.includes('pdf')) return DocumentTextIcon;
    if (mimeType.includes('video/')) return FilmIcon;
    return DocumentTextIcon;
  };

  const renderTextWithLinks = (text: string, linkStyle: WhatsAppMessageLinkStyle = 'default'): React.ReactNode => {
    text = preserveWhatsAppLineBreaks(text);
    if (!text) return text;

    // Process links (URLs and emails)
    const processLinks = (input: string, startKey: number = 0): (string | React.ReactElement)[] => {
      input = normalizeMessageUrlsForLinkify(input);
      const linkRegex = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|mailto:[^\s<>"']+|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})|[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"']*)?)/gi;
      const parts: (string | React.ReactElement)[] = [];
      let lastIndex = 0;
      let match;
      let keyCounter = startKey;

      linkRegex.lastIndex = 0;

      while ((match = linkRegex.exec(input)) !== null) {
        // Add text before the link
        if (match.index > lastIndex) {
          parts.push(input.substring(lastIndex, match.index));
        }

        // Determine if it's an email or URL
        const matchedText = match[0];
        let href = matchedText;
        let displayText = matchedText;
        const hasHttpScheme = /^https?:\/\//i.test(matchedText);
        const hasMailtoScheme = /^mailto:/i.test(matchedText);

        if (matchedText.includes('@') && !hasHttpScheme && !hasMailtoScheme) {
          // It's an email address
          href = `mailto:${matchedText}`;
          displayText = matchedText;
        } else if (hasMailtoScheme) {
          // Already has mailto: prefix
          href = matchedText;
          displayText = matchedText.replace(/^mailto:/i, '');
        } else if (!hasHttpScheme && !hasMailtoScheme) {
          // It's a URL without protocol
          href = `https://${matchedText}`;
          displayText = matchedText;
        }

        // Name the link by what it opens: a payment page, contract, proforma or meeting.
        const linkLabel = whatsAppMessageLinkLabel(href, matchedText);
        if (linkLabel) {
          displayText = linkLabel;
        }

        parts.push(
          <a
            key={`link-${keyCounter++}`}
            href={href}
            target={href.startsWith('mailto:') ? undefined : '_blank'}
            rel={href.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
            className="hover:underline break-all"
            dir="ltr"
            style={{
              color: whatsAppMessageLinkColor(linkStyle),
              wordBreak: 'break-all',
              overflowWrap: 'anywhere',
              hyphens: 'auto',
              maxWidth: '100%',
              whiteSpace: 'normal',
              display: 'inline',
              fontWeight: whatsAppMessageLinkFontWeight(linkStyle),
              lineBreak: 'anywhere',
              unicodeBidi: 'isolate',
            }}
          >
            {displayText}
          </a>
        );

        lastIndex = match.index + match[0].length;
      }

      // Add remaining text
      if (lastIndex < input.length) {
        parts.push(input.substring(lastIndex));
      }

      return parts;
    };

    // Process bold formatting (*text*) and links together
    const processBoldAndLinks = (input: string, startKey: number = 0): (string | React.ReactElement)[] => {
      const boldRegex = /\*([^*]+)\*/g;
      const parts: (string | React.ReactElement)[] = [];
      let lastIndex = 0;
      let match;
      let keyCounter = startKey;

      boldRegex.lastIndex = 0;

      while ((match = boldRegex.exec(input)) !== null) {
        // Add text before the bold (process links in it)
        if (match.index > lastIndex) {
          const beforeText = input.substring(lastIndex, match.index);
          const processedBefore = processLinks(beforeText, keyCounter);
          parts.push(...processedBefore);
          // Update key counter based on links added
          keyCounter += processedBefore.filter(p => React.isValidElement(p)).length;
        }

        // Add the bold text (also process links inside bold text)
        const boldContent = match[1];
        const processedBold = processLinks(boldContent, keyCounter);
        if (processedBold.length === 1 && typeof processedBold[0] === 'string') {
          // No links in bold, just make it bold
          parts.push(
            <strong key={`bold-${keyCounter++}`} style={{ fontWeight: WHATSAPP_MESSAGE_BOLD_FONT_WEIGHT }}>
              {boldContent}
            </strong>
          );
        } else {
          // Has links in bold, wrap in strong
          parts.push(
            <strong key={`bold-${keyCounter++}`} style={{ fontWeight: WHATSAPP_MESSAGE_BOLD_FONT_WEIGHT }}>
              {processedBold}
            </strong>
          );
          keyCounter += processedBold.filter(p => React.isValidElement(p)).length;
        }

        lastIndex = match.index + match[0].length;
      }

      // Add remaining text (process links in it)
      if (lastIndex < input.length) {
        const remainingText = input.substring(lastIndex);
        parts.push(...processLinks(remainingText, keyCounter));
      } else if (parts.length === 0) {
        // No bold found, process links in the whole text
        return processLinks(input, 0);
      }

      return parts;
    };

    // Start processing with bold formatting
    const result = processBoldAndLinks(text);

    // If no formatting found, return original text
    if (result.length === 0) {
      return text;
    }

    // If only one part and it's a string, return it directly
    if (result.length === 1 && typeof result[0] === 'string') {
      return result[0];
    }

    return <>{result}</>;
  };

  // Render message status icons
  const renderMessageStatus = (message?: any, readColor?: string) => {
    if (!message) return null;

    const whatsappMessageId = message.whatsapp_message_id;
    const status = message.whatsapp_status || (whatsappMessageId ? 'sent' : 'pending');
    const effectiveStatus = status;

    const baseClasses = "w-3.5 h-3.5";

    switch (effectiveStatus) {
      case 'sent':
      case 'pending':
        return (
          <svg className={baseClasses} fill="none" viewBox="0 0 24 24" stroke="currentColor" style={{ color: WHATSAPP_SENT_RECEIPT_COLOR }}>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        );
      case 'delivered':
        return (
          <svg className={baseClasses} fill="none" viewBox="0 0 24 24" stroke="currentColor" style={{ color: WHATSAPP_SENT_RECEIPT_COLOR }}>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        );
      case 'read':
        return (
          <svg className={WHATSAPP_READ_RECEIPT_ICON_CLASS} fill="none" viewBox="0 0 24 24" stroke="currentColor" style={{ color: readColor || WHATSAPP_READ_RECEIPT_COLOR }}>
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M3 12l4 4L11 8" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 12l4 4L17 8" />
          </svg>
        );
      case 'failed':
        const errorMessage = message.error_message;
        let errorExplanation = 'WhatsApp did not deliver this message.';
        if (errorMessage) {
          errorExplanation = `Failed: ${errorMessage}`;
        } else {
          errorExplanation = 'Message failed to send. Possible reasons: Invalid phone number, WhatsApp Business API error, or network issue.';
        }

        return (
          <div className="flex items-center gap-1.5 group relative" title={errorExplanation}>
            <div className="w-5 h-5 rounded-full bg-red-500 flex items-center justify-center flex-shrink-0">
              <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </div>
            <span className="text-xs text-red-600 font-medium">Failed</span>
            {/* Tooltip on hover */}
            <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-3 py-2 bg-gray-900 text-white text-xs rounded-lg shadow-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50 max-w-xs whitespace-normal">
              {errorExplanation}
              <div className="absolute top-full left-1/2 transform -translate-x-1/2 -mt-1">
                <div className="border-4 border-transparent border-t-gray-900"></div>
              </div>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  // Helper function to process template messages for display
  const processTemplateMessage = (message: any): any => {
    // Debug: Log the message to see what's actually stored
    console.log('🔍 Processing message (Leads):', {
      id: message.id,
      direction: message.direction,
      message: message.message,
      template_id: message.template_id,
      messageType: message.message_type,
      whatsappMessageId: message.whatsapp_message_id
    });

    // Check if this is a template message that needs processing
    if (message.direction === 'out' && message.message) {
      // PRIORITY 1: Match by template_id if available (most reliable)
      if (message.template_id) {
        const template = templates.find(t => t.id === message.template_id);
        if (template) {
          console.log('✅ Found template by ID (Leads):', template.id, template.title);
          const paramCount = Number(template.params) || 0;
          if (paramCount === 0 && template.content) {
            // Template without parameters - check if message already matches template content
            if (message.message && message.message === template.content) {
              return message; // Already correct
            }
            // Otherwise, use template content
            return { ...message, message: template.content };
          } else {
            // Template has parameters - check if message already has filled content
            // Check if message has placeholders like {{1}}, {{2}} (not filled) vs actual text (filled)
            const hasPlaceholders = message.message && /\{\{\d+\}\}/.test(message.message);
            const hasTemplateMarkers = message.message && (message.message.includes('TEMPLATE_MARKER:') || message.message.includes('[Template:'));

            // PRIORITY 1: If message doesn't have template markers and doesn't have placeholders, it's already filled - use it
            if (message.message && !hasTemplateMarkers && !hasPlaceholders) {
              console.log('✅ Message already filled (Leads), using as-is');
              return message; // Already filled content - use as-is
            }

            // PRIORITY 2: If message has template markers, replace with template content
            if (hasTemplateMarkers) {
              console.log('⚠️ Message has template markers (Leads), replacing with template content');
              return { ...message, message: template.content || `Template: ${template.title}` };
            }

            // PRIORITY 3: If message has placeholders but no markers, it means backend stored unfilled content
            // We can't fill it without the original parameters, so return as-is (user will see placeholders)
            if (hasPlaceholders) {
              console.log('⚠️ Message has placeholders but no markers (Leads), returning as-is');
              return message;
            }

            // Fallback: return message as-is
            return message;
          }
        }
      }

      // First, check if the message is already properly formatted (contains actual template content)
      const isAlreadyProperlyFormatted = templates.some(template =>
        template.content && message.message === template.content
      );

      if (isAlreadyProperlyFormatted) {
        console.log('✅ Message already properly formatted (Leads), no processing needed');
        return message;
      }

      // Check for various template message patterns that need processing
      const needsProcessing =
        message.message.includes('Template:') ||
        message.message.includes('[Template:') || // Database format with brackets
        message.message.includes('[template:]') ||
        message.message.includes('template:') ||
        message.message.includes('TEMPLATE_MARKER:') || // Our new marker
        message.message === '' || // Empty message might be a template
        message.message === 'Template sent'; // Default template message

      if (needsProcessing) {
        console.log('📋 Found template message that needs processing (Leads)...');

        // PRIORITY 2: Fallback to name matching for backward compatibility (legacy messages without template_id)
        // Try to find the template by looking for template info in the message
        // First try bracket format, then regular format
        const templateMatch = message.message.match(/\[Template:\s*([^\]]+)\]/) ||
          message.message.match(/Template:\s*(.+)/);
        if (templateMatch) {
          // Clean the template title: remove trailing spaces and brackets
          let templateTitle = templateMatch[1].trim().replace(/\]$/, '');
          console.log('🔍 Looking for template with title (Leads):', templateTitle);
          console.log('📋 Available template titles (Leads):', templates.map(t => t.title));

          // Try case-insensitive matching on title first
          const template = templates.find(t =>
            t.title.toLowerCase() === templateTitle.toLowerCase()
          );
          if (template) {
            console.log('✅ Found template by title (Leads):', template.title, 'Content:', template.content);
            if (template.params === '0' && template.content) {
              return { ...message, message: template.content };
            } else if (template.params === '1') {
              return { ...message, message: template.content || `Template: ${template.title}` };
            }
          } else {
            console.log('❌ Template not found for title (Leads):', templateTitle);
            // Try to find by name360 field as well (case-insensitive)
            const templateByName = templates.find(t =>
              t.name360 && t.name360.toLowerCase() === templateTitle.toLowerCase()
            );
            if (templateByName) {
              console.log('✅ Found template by name360 (Leads):', templateByName.name360, 'Content:', templateByName.content);
              if (templateByName.params === '0' && templateByName.content) {
                return { ...message, message: templateByName.content };
              } else if (templateByName.params === '1') {
                return { ...message, message: templateByName.content || `Template: ${templateByName.title}` };
              }
            } else {
              console.log('❌ Template not found by name360 either (Leads):', templateTitle);
            }
          }
        }

        // Check for our TEMPLATE_MARKER
        const templateMarkerMatch = message.message.match(/TEMPLATE_MARKER:(.+)/);
        if (templateMarkerMatch) {
          const templateTitle = templateMarkerMatch[1];
          const template = templates.find(t => t.title === templateTitle);
          if (template) {
            console.log('✅ Found template by marker (Leads):', template.title);
            if (template.params === '0' && template.content) {
              return { ...message, message: template.content };
            } else if (template.params === '1') {
              return { ...message, message: template.content || `Template: ${template.title}` };
            }
          }
        }

        // If message is empty or "Template sent", try to find the most recent template
        if (message.message === '' || message.message === 'Template sent') {
          console.log('🔍 Empty template message (Leads), looking for recent template...');
          // This is a fallback - we'll show a generic template message
          return { ...message, message: 'Template message sent' };
        }
      }
    }
    return message;
  };

  ingestLiveLeadMessageRef.current = (row, eventType) => {
    if (!pageMountedRef.current || !row) return;
    if (!isCompanyWhatsAppBusinessNumber(row.business_phone_number_id as string | null | undefined)) return;
    const phone = String(row.phone_number || '');
    if (!phone) return;

    const selected = selectedLeadRef.current;
    const selectedPhone = selectedLeadPhoneRef.current;
    const matchesOpenChat = Boolean(
      selectedPhone &&
      (whatsAppPhonesMatch(phone, selectedPhone) ||
        whatsAppPhonesMatch(phone, selected?.stored_phone_number)),
    );

    if (matchesOpenChat) {
      const processed = processTemplateMessage(row);
      setMessages((prev) => {
        const withoutOptimistic = prev.filter((message) => {
          if (!isOptimisticWhatsAppMessage(message)) return true;
          if (processed.direction !== 'out') return true;
          return String(message.message || '') !== String(processed.message || '');
        });
        const merged = applyWhatsAppFetchedMessages(
          sortWhatsAppMessagesBySentAt([...withoutOptimistic, processed]),
          withoutOptimistic,
          true,
        );
        const next = merged.filter((message) => {
          if (typeof message.id === 'number' && suppressedMessageKeysRef.current.has(`id:${message.id}`)) {
            return false;
          }
          if (message.whatsapp_message_id && suppressedMessageKeysRef.current.has(`wa:${message.whatsapp_message_id}`)) {
            return false;
          }
          return true;
        });
        writeWhatsAppLeadsPageCache({
          messages: next,
          messagesPhone: selectedPhone,
        });
        cachedMessagesPhoneRef.current = selectedPhone;
        return next;
      });
      if (processed.direction === 'in') {
        clearUnreadForPhone(selectedPhone);
      }
      window.setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 50);
    }

    setLeads((prev) => {
      const index = prev.findIndex((lead) =>
        whatsAppPhonesMatch(lead.phone_number, phone) ||
        whatsAppPhonesMatch(lead.stored_phone_number, phone),
      );
      if (index < 0) return prev;
      const current = prev[index];
      const isInsert = eventType === 'INSERT' || !eventType;
      const unreadBump = isInsert && row.direction === 'in' && !matchesOpenChat ? 1 : 0;
      const updated = {
        ...current,
        message: String(row.message || row.caption || current.message || ''),
        last_message_at: String(row.sent_at || current.last_message_at || ''),
        sent_at: String(row.sent_at || current.sent_at || ''),
        unread_count: matchesOpenChat ? 0 : (current.unread_count || 0) + unreadBump,
        message_count: (current.message_count || 0) + (isInsert ? 1 : 0),
      };
      const next = [updated, ...prev.filter((_, itemIndex) => itemIndex !== index)];
      writeWhatsAppLeadsPageCache({ leads: next, hasList: true });
      return next;
    });
  };

  // Helper function to download media
  const handleDownloadMedia = (mediaUrl: string, fileName: string) => {
    const url = resolveWhatsAppMediaUrl(mediaUrl) || mediaUrl;
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.target = '_blank';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const adjustTextareaHeight = () => {
    growWhatsAppComposerTextarea(textareaRef.current, {
      minPx: isMobile ? 40 : 36,
      maxPx: whatsAppComposerMaxHeightPx(selectedTemplate),
    });
  };

  // Handle message input change
  const handleMessageChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setNewMessage(e.target.value);
    adjustTextareaHeight();
  };

  // Handle emoji selection
  const handleEmojiClick = (emojiObject: any) => {
    const emoji = emojiObject.emoji;
    setNewMessage(prev => prev + emoji);
    setIsEmojiPickerOpen(false);
  };

  // Handle AI suggestions
  const handleAISuggestions = async () => {
    if (!selectedLead || isLoadingAI) return;

    setIsLoadingAI(true);
    setShowAISuggestions(true);

    try {
      const requestType = newMessage.trim() ? 'improve' : 'suggest';

      const result = await fetchAiMessageSuggestion({
        currentMessage: newMessage.trim(),
        conversationHistory: messages.map(msg => ({
          id: msg.id,
          direction: msg.direction,
          message: msg.message,
          sent_at: msg.sent_at,
          sender_name: msg.sender_name
        })),
        clientName: selectedLead.sender_name,
        requestType
      });

      if (result.success) {
        // Get the single suggestion and clean it
        const suggestion = result.suggestion.trim();
        setAiSuggestions([suggestion]);
      } else {
        if (result.code === 'OPENAI_QUOTA') {
          toast.error('AI quota exceeded. Please check plan/billing or try again later.');
          setAiSuggestions(['Sorry, AI is temporarily unavailable (quota exceeded).']);
          return;
        }
        throw new Error(result.error || 'Failed to get AI suggestions');
      }
    } catch (error) {
      console.error('Error getting AI suggestions:', error);
      toast.error('Failed to get AI suggestions. Please try again later.');
      setAiSuggestions(['Sorry, AI suggestions are not available right now.']);
    } finally {
      setIsLoadingAI(false);
    }
  };

  // Apply AI suggestion
  const applyAISuggestion = (suggestion: string) => {
    setNewMessage(suggestion);
    setShowAISuggestions(false);
    setAiSuggestions([]);
  };

  // Adjust textarea height when message changes or mobile focus state changes
  useEffect(() => {
    adjustTextareaHeight();
  }, [newMessage, isMobile, isInputFocused, selectedTemplate, aiSuggestions]);

  // Expand textarea on mobile when template or AI content is added
  useEffect(() => {
    if (isMobile && textareaRef.current && (selectedTemplate || aiSuggestions.length > 0 || newMessage.length > 100)) {
      setTimeout(() => {
        adjustTextareaHeight();
      }, 0);
    }
  }, [newMessage, selectedTemplate, aiSuggestions, isMobile]);

  // Handle click outside (settings menu, mobile input blur)
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      if (showSidePanelSettingsMenu) {
        if (sidePanelSettingsRef.current && !sidePanelSettingsRef.current.contains(target)) {
          setShowSidePanelSettingsMenu(false);
        }
      }

      if (isMobile && isInputFocused && textareaRef.current) {
        if (!target.closest('textarea') && !target.closest('form')) {
          setIsInputFocused(false);
          textareaRef.current.blur();
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isMobile, isInputFocused, showSidePanelSettingsMenu]);

  const sidePanelIconBtnClass = (active: boolean) =>
    `btn btn-ghost btn-circle w-11 h-11 min-h-11 min-w-11 border-0 flex-shrink-0 ${
      active ? 'bg-gray-300 text-gray-900 hover:bg-gray-400' : 'text-gray-600 hover:bg-gray-300/70'
    }`;

  const sidePanelFilterBtnClass = (active: boolean) =>
    `flex flex-col items-center justify-center gap-0.5 w-full py-1.5 rounded-lg border-0 outline-none ring-0 transition-colors ${
      active ? 'bg-gray-300 text-gray-900' : 'text-gray-600 hover:bg-gray-300/70'
    }`;

  const renderLeadsReadFiltersHorizontal = () => (
    <div className="flex gap-2">
      {(['all', 'unread', 'read'] as const).map((filter) => {
        const label = filter === 'all' ? 'All' : filter === 'unread' ? 'Unread' : 'Read';
        const isActive = readFilter === filter;
        return (
          <button
            key={filter}
            type="button"
            onClick={() => setReadFilter(filter)}
            className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-medium transition-all border-0 outline-none ring-0 ${
              isActive
                ? 'bg-gray-200 text-gray-800 font-semibold'
                : 'bg-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );

  const renderLeadActionsMenuItems = () => (
    <>
      <li>
        <button
          type="button"
          onClick={() => {
            if (showArchivedView) {
              void handleUnarchiveConversation();
            } else {
              void handleArchiveConversation();
            }
          }}
          className="flex items-center gap-2 w-full text-left"
        >
          {showArchivedView ? (
            <>
              <ArchiveBoxArrowDownIcon className="w-4 h-4" />
              <span>Restore from archive</span>
            </>
          ) : (
            <>
              <ArchiveBoxIcon className="w-4 h-4" />
              <span>Archive conversation</span>
            </>
          )}
        </button>
      </li>
      <li>
        <button
          type="button"
          onClick={() => {
            setShowActionDropdown(false);
            void openConvertLeadCategoryModal(selectedLead!);
          }}
          className="flex items-center gap-2 w-full text-left"
        >
          <UserPlusIcon className="w-4 h-4" />
          <span>Convert to Lead</span>
        </button>
      </li>
      <li>
        <button
          type="button"
          onClick={() => {
            setShowActionDropdown(false);
            setActionType('sublead');
            setShowLeadSearchModal(true);
            setLeadSearchQuery('');
            setLeadSearchResults([]);
          }}
          className="flex items-center gap-2 w-full text-left"
        >
          <UserGroupIcon className="w-4 h-4" />
          <span>Create a Sublead</span>
        </button>
      </li>
      <li>
        <button
          type="button"
          onClick={() => {
            setShowActionDropdown(false);
            setActionType('contact');
            setShowLeadSearchModal(true);
            setLeadSearchQuery('');
            setLeadSearchResults([]);
          }}
          className="flex items-center gap-2 w-full text-left"
        >
          <LinkIcon className="w-4 h-4" />
          <span>Add as Contact to Lead</span>
        </button>
      </li>
    </>
  );

  const renderLeadsReadFiltersSidePanel = () => (
    <>
      {(
        [
          { filter: 'all' as const, label: 'All', Icon: ChatBubbleLeftRightIcon },
          { filter: 'unread' as const, label: 'Unread', Icon: InboxIcon },
          { filter: 'read' as const, label: 'Read', Icon: WhatsAppDoubleCheckIcon },
        ] as const
      ).map(({ filter, label, Icon }) => (
        <button
          key={filter}
          type="button"
          title={`${label} conversations`}
          aria-label={`${label} conversations`}
          aria-pressed={readFilter === filter}
          onClick={() => setReadFilter(filter)}
          className={sidePanelFilterBtnClass(readFilter === filter)}
        >
          <Icon className="w-6 h-6 flex-shrink-0" />
          <span className="text-[10px] font-medium leading-none">{label}</span>
        </button>
      ))}
    </>
  );

  return (
    <div
      className={`wa-screen fixed inset-0 bg-gray-100 z-[9999] overflow-hidden ${whatsAppTheme.rootClass}`}
      /* DaisyUI's own per-element theming, so buttons, inputs and dropdowns follow the switch too. */
      data-theme={whatsAppTheme.isDark ? 'dark' : 'light'}
    >
      <WhatsAppThemeStyles />
      <style>{`
        .wa-chat-sheet .wa-bubble-in { background-color: #f3f4f6; }
        .wa-dark .wa-chat-sheet .wa-bubble-in { background-color: #202c33; color: #e9edef; }
      `}</style>
      <div className={`h-full flex flex-col overflow-hidden ${waAiOpen ? 'md:pr-[28rem]' : ''}`} style={{ height: 'calc(100vh - var(--win-taskbar, 0px))', maxHeight: 'calc(100vh - var(--win-taskbar, 0px))' }}>
        {/* Page header — on desktop, active chat contact + actions live here (not in chat panel) */}
        <div className={`relative z-30 flex items-center min-h-0 bg-gray-100 ${
          isMobile ? 'gap-3 p-4' : 'py-3 pr-6'
        }`}>
          <div className={`flex items-center gap-2 md:gap-3 min-w-0 flex-shrink-0 ${
            isMobile ? '' : 'pl-6'
          } ${
            !isMobile && selectedLead ? `${WHATSAPP_LEADS_CHAT_SHEET_LEFT_CLASS} overflow-hidden` : ''
          }`}>
            <FaWhatsapp className="w-6 h-6 md:w-7 md:h-7 text-green-600 flex-shrink-0" />
            <h2 className="text-lg md:text-xl font-bold text-gray-900 flex-shrink-0">WhatsApp Leads</h2>
            <span className="bg-green-100 text-green-800 text-xs font-medium px-2.5 py-0.5 rounded-full whitespace-nowrap">
              {showArchivedView
                ? `${archivedLeadCount} Archived`
                : `${inboxLeadCount} Leads`}
            </span>
            <WhatsAppThemeToggle
              isDark={whatsAppTheme.isDark}
              onToggle={whatsAppTheme.toggle}
              className="md:ml-1"
            />
          </div>

          {!isMobile && selectedLead && (
            <>
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setShowLeadInfoPanel((prev) => !prev)}
                  title="Lead details"
                  aria-label="Lead details"
                  aria-pressed={showLeadInfoPanel}
                  className={`flex-shrink-0 rounded-full ring-2 transition-all ${
                    showLeadInfoPanel ? 'ring-green-500' : 'ring-transparent hover:ring-gray-200'
                  }`}
                >
                  <WhatsAppAvatar
                    name={leadHasSidebarDisplayName(selectedLead) ? getLeadSidebarTitle(selectedLead) : '?'}
                    profilePictureUrl={selectedLead.profile_picture_url}
                    size="md"
                    colorSeed={String(selectedLead.phone_number ?? selectedLead.id)}
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold text-gray-900 truncate text-sm md:text-base">
                    {getLeadSidebarTitle(selectedLead)}
                  </h3>
                  <p className="text-xs text-gray-500 truncate">
                    {getLeadHeaderPhone(selectedLead)
                      ? `${getLeadHeaderPhone(selectedLead)} · `
                      : ''}
                    {selectedLead.message_count} messages · Last {formatTime(selectedLead.last_message_at)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0 ml-3">
                {timeLeft && (
                  <div
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap ${
                      pexAdminBypass
                        ? 'bg-violet-100 text-violet-800'
                        : isLocked
                          ? 'bg-red-100 text-red-700'
                          : 'bg-yellow-100 text-yellow-700'
                      }`}
                  >
                    {pexAdminBypass ? (
                      <>
                        <LockOpenIcon className="w-4 h-4" />
                        <span>Test</span>
                      </>
                    ) : isLocked ? (
                      <>
                        <LockClosedIcon className="w-4 h-4" />
                        <span>Locked</span>
                      </>
                    ) : (
                      <>
                        <ClockIcon className="w-4 h-4" />
                        <span>{timeLeft}</span>
                      </>
                    )}
                  </div>
                )}
                <div className="relative">
                  <button
                    type="button"
                    className="btn btn-sm rounded-xl border-0 bg-gray-200 text-gray-800 hover:bg-gray-300 font-medium min-h-9 h-9"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowActionDropdown(!showActionDropdown);
                    }}
                  >
                    <UserPlusIcon className="w-4 h-4 mr-1" />
                    Actions
                    <ChevronDownIcon className="w-4 h-4 ml-1" />
                  </button>
                  {showActionDropdown && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setShowActionDropdown(false)}
                      />
                      <ul
                        className="absolute right-0 top-full mt-2 menu p-2 shadow-lg bg-base-100 rounded-box w-64 z-50 border border-gray-200"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {renderLeadActionsMenuItems()}
                      </ul>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {!isMobile && selectedLead && (
            <div className="ml-3 flex-shrink-0">
              <WhatsAppAiOpenButton onClick={() => setWaAiOpen(true)} />
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              const historyIndex = (window.history.state as { idx?: number } | null)?.idx;
              if (typeof historyIndex === 'number' && historyIndex > 0) {
                navigate(-1);
                return;
              }
              navigate('/', { replace: true });
            }}
            className={`btn btn-ghost btn-circle flex-shrink-0 ${
              !isMobile && selectedLead ? 'ml-3' : 'ml-auto'
            }`}
          >
            <svg className="w-5 h-5 md:w-6 md:h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 flex overflow-hidden min-h-0">
          {/* Desktop: grey icon rail with settings */}
          {!isMobile && (
            <div className="flex-shrink-0 w-[4.5rem] bg-gray-50 border-r border-gray-200 flex flex-col items-center min-h-0">
              <div className="flex flex-col items-stretch gap-2 pt-4 px-1 w-full">
                {renderLeadsReadFiltersSidePanel()}
              </div>
              <div className="flex-1 min-h-0" />
              <div className="relative flex flex-col items-center gap-2 pb-4 px-1" ref={sidePanelSettingsRef}>
                <button
                  type="button"
                  title="Archived conversations"
                  aria-label="Archived conversations"
                  aria-pressed={showArchivedView}
                  onClick={() => {
                    setShowArchivedView((prev) => !prev);
                    setShowSidePanelSettingsMenu(false);
                  }}
                  className={sidePanelFilterBtnClass(showArchivedView)}
                >
                  <ArchiveBoxIcon className="w-6 h-6 flex-shrink-0" />
                  <span className="text-[10px] font-medium leading-none">Archive</span>
                </button>
                <button
                  type="button"
                  title="Settings"
                  aria-label="Settings"
                  aria-expanded={showSidePanelSettingsMenu}
                  onClick={() => setShowSidePanelSettingsMenu((prev) => !prev)}
                  className={`btn btn-ghost btn-circle w-11 h-11 min-h-11 min-w-11 border-0 flex-shrink-0 ${
                    showSidePanelSettingsMenu
                      ? 'bg-gray-300 text-gray-900 hover:bg-gray-400'
                      : 'text-gray-600 hover:bg-gray-300/70'
                  }`}
                >
                  <Cog6ToothIcon className="w-6 h-6" />
                </button>
                {showSidePanelSettingsMenu && (
                  <div
                    className="absolute left-full bottom-0 ml-2 z-30 bg-white border border-gray-200 rounded-lg shadow-lg min-w-[200px] pointer-events-auto"
                    role="menu"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!selectedLead}
                      onClick={() => void handleMarkConversationAsUnread()}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed rounded-lg"
                    >
                      <EnvelopeIcon className="w-5 h-5 text-gray-600 flex-shrink-0" />
                      <span className="text-sm text-gray-700 whitespace-nowrap">Mark as unread</span>
                    </button>
                    <WhatsAppPexUnlockMenuItem
                      isPex={isPexChat}
                      isSuperuser={isSuperUser}
                      windowLocked={isLocked}
                      unlocked={pexWindowUnlocked}
                      onToggle={togglePexWindowUnlock}
                      onClose={() => setShowSidePanelSettingsMenu(false)}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Left Panel - Leads List */}
          <div className={`${isMobile ? `w-full border-r border-gray-200 ${WHATSAPP_PANEL_EDGE_CLASS} bg-white` : `${WHATSAPP_CONTACT_PANEL_WIDTH_CLASS} my-3 ml-3 xl:my-4 xl:ml-4 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm`} flex flex-col min-h-0 flex-shrink-0 ${isMobile && showChat ? 'hidden' : ''}`}>
            <div className={`flex-none px-3 pb-3 ${isMobile ? 'pt-3 border-b border-gray-200' : 'pt-3'} bg-white`}>
              <div className="relative search-container">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search by phone or message..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-gray-100 border-0 rounded-full outline-none ring-0 focus:outline-none focus:ring-0 focus:border-0 placeholder:text-gray-500"
                />
              </div>
              {isMobile && (
                <div className="mt-3 space-y-2">
                  {renderLeadsReadFiltersHorizontal()}
                  <button
                    type="button"
                    aria-pressed={showArchivedView}
                    onClick={() => setShowArchivedView((prev) => !prev)}
                    className={`w-full flex items-center justify-center gap-2 px-2 py-2 rounded-lg text-xs font-medium transition-all border-0 outline-none ring-0 ${
                      showArchivedView
                        ? 'bg-gray-200 text-gray-800 font-semibold'
                        : 'bg-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                    }`}
                  >
                    <ArchiveBoxIcon className="w-4 h-4 flex-shrink-0" />
                    {showArchivedView ? 'Showing archived' : 'Archive'}
                  </button>
                </div>
              )}
            </div>

            {/* Leads List */}
            <div ref={leadsListRef} className="flex-1 overflow-y-auto">
              {loading || archivedPhonesLoading ? (
                <div className="flex items-center justify-center h-32">
                  <div className="loading loading-spinner loading-lg text-green-600"></div>
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  {showArchivedView ? (
                    <ArchiveBoxIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  ) : (
                    <ChatBubbleLeftRightIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  )}
                  <p className="text-lg font-medium">
                    {showArchivedView ? 'No archived conversations' : 'No WhatsApp leads found'}
                  </p>
                  <p className="text-sm">
                    {showArchivedView
                      ? searchTerm || readFilter !== 'all'
                        ? 'No archived conversations match your filters'
                        : 'Archived conversations will appear here'
                      : searchTerm || readFilter !== 'all'
                        ? 'No leads match your filters'
                        : 'New leads will appear here when potential clients message your WhatsApp number'}
                  </p>
                </div>
              ) : (
                filteredLeads.map((lead) => {
                  const isSelected = selectedLead?.id === lead.id;
                  const locked = isLeadLocked(lead.last_message_at);

                  return (
                    <div
                      key={lead.id}
                      onClick={() => {
                        setSelectedLead({ ...lead, unread_count: 0 });
                        clearUnreadForPhone(lead.phone_number);
                        if (isMobile) {
                          setShowChat(true);
                        }
                      }}
                      className={`${isMobile ? 'p-4' : 'p-3 md:p-4'} border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors overflow-hidden ${isSelected ? 'bg-green-50 border-l-4 border-l-green-500' : ''
                        }`}
                    >
                      <div className={`flex items-start ${isMobile ? 'gap-3.5' : 'gap-3'}`}>
                        {/* Avatar */}
                        <div className="flex-shrink-0 relative pt-0.5">
                          <div className={isMobile ? 'w-14 h-14' : 'w-12 h-12'}>
                            <WhatsAppAvatar
                              name={leadHasSidebarDisplayName(lead) ? getLeadSidebarTitle(lead) : '?'}
                              profilePictureUrl={lead.profile_picture_url}
                              size={isMobile ? 'xl' : 'lg'}
                              className="w-full h-full"
                              colorSeed={String(lead.phone_number ?? lead.id)}
                            />
                          </div>
                          {/* Lock icon overlay */}
                          {locked && (
                            <div className="absolute -bottom-1 -right-1 bg-red-500 rounded-full p-1">
                              <LockClosedIcon className="w-3 h-3 text-white" />
                            </div>
                          )}
                        </div>

                        {/* Lead Info */}
                        <div className="flex-1 min-w-0 overflow-hidden">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <div className="flex flex-col min-w-0 flex-1">
                              <h3
                                className={`font-semibold text-gray-900 truncate ${isMobile ? 'text-lg' : 'text-base'}`}
                              >
                                {getLeadSidebarTitle(lead)}
                              </h3>
                              {isWhatsAppIntakeTestPhone(lead.phone_number, intakeRuntime) && (
                                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 w-fit mt-1">
                                  Test Conversation
                                </span>
                              )}
                            </div>
                            <div className={`flex items-center flex-shrink-0 ${isMobile ? 'gap-1.5' : 'gap-1'}`}>
                              <span
                                className={`${whatsAppTimestampClass((lead.unread_count ?? 0) > 0)} whitespace-nowrap ${isMobile ? 'text-base' : 'text-sm'}`}
                              >
                                {formatTime(lead.last_message_at)}
                              </span>
                              {lead.unread_count && lead.unread_count > 0 && (
                                <span
                                  className={`bg-green-500 text-white rounded-full text-center shadow-[0_4px_12px_rgba(34,197,94,0.35)] flex-shrink-0 font-semibold ${
                                    isMobile
                                      ? 'text-sm min-w-[26px] min-h-[26px] px-2 py-1 flex items-center justify-center leading-none'
                                      : 'text-xs px-1.5 py-0.5 min-w-[16px]'
                                  }`}
                                >
                                  {lead.unread_count}
                                </span>
                              )}
                            </div>
                          </div>

                          <p
                            className={`line-clamp-2 leading-snug ${isMobile ? 'text-base mt-1' : 'text-sm mt-0.5'} ${
                              (lead.unread_count ?? 0) > 0 ? 'text-gray-800 font-medium' : 'text-gray-600'
                            }`}
                          >
                            {getMessagePreview(lead.message)}
                          </p>

                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel - Chat */}
          <div className={`${isMobile ? 'w-full' : 'flex-1 p-3 xl:p-4'} flex flex-col ${WHATSAPP_CHAT_THREAD_BG_CLASS} relative min-h-0 ${isMobile && !showChat ? 'hidden' : ''}`} style={isMobile ? { height: 'calc(100vh - var(--win-taskbar, 0px))', overflow: 'hidden', position: 'fixed', top: 0, left: 0, right: 0, bottom: 'var(--win-taskbar, 0px)', zIndex: 40 } : { overflow: 'hidden' }}>
            {selectedLead ? (
              <div
                className={`flex flex-1 min-h-0 min-w-0 w-full ${
                  showLeadInfoPanel && !isMobile ? 'overflow-visible' : ''
                }`}
              >
                <div className={`flex flex-col flex-1 min-h-0 min-w-0 relative ${!isMobile ? 'wa-chat-sheet overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm' : 'bg-white'}`}>
                {/* Loading overlay when switching between chats */}
                {isSwitchingChat && (
                  <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-white/95 backdrop-blur-sm">
                    <FaWhatsapp className="w-14 h-14 text-green-500 mb-4 animate-pulse" />
                    <div className="loading loading-spinner loading-lg text-green-500"></div>
                    <p className="mt-3 text-sm text-gray-500">Loading conversation...</p>
                  </div>
                )}

                {/* Mobile Chat Header */}
                {isMobile && (
                  <div className={`absolute top-0 inset-x-0 z-40 flex items-center gap-2 p-4 ${WHATSAPP_CHAT_HEADER_GLASS_CLASS} border-b-0`}>
                    <button
                      onClick={() => setShowChat(false)}
                      className="btn btn-ghost btn-circle btn-sm flex-shrink-0"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setShowLeadInfoPanel((prev) => !prev)}
                        className={`relative flex-shrink-0 rounded-full ring-2 transition-all ${
                          showLeadInfoPanel ? 'ring-green-500' : 'ring-transparent'
                        }`}
                        title="Lead details"
                        aria-label="Lead details"
                        aria-pressed={showLeadInfoPanel}
                      >
                        <WhatsAppAvatar
                          name={leadHasSidebarDisplayName(selectedLead) ? getLeadSidebarTitle(selectedLead) : '?'}
                          profilePictureUrl={selectedLead.profile_picture_url}
                          size="sm"
                          colorSeed={String(selectedLead.phone_number ?? selectedLead.id)}
                        />
                        {inputLocked && (
                          <div className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 pointer-events-none">
                            <LockClosedIcon className="w-3.5 h-3.5 text-white" />
                          </div>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-semibold text-gray-900 text-sm truncate">
                          {getLeadSidebarTitle(selectedLead)}
                        </h3>
                        <p className="text-xs text-gray-500 truncate">
                          {getLeadHeaderPhone(selectedLead)
                            ? `${getLeadHeaderPhone(selectedLead)} · `
                            : ''}
                          {selectedLead.message_count} messages
                        </p>
                      </div>
                    </div>
                    <WhatsAppAiOpenButton onClick={() => setWaAiOpen(true)} />
                    {/* Actions dropdown (same as desktop - Convert to Lead, Create Sublead, Add as Contact) */}
                    <div className="relative flex-shrink-0">
                      <button
                        type="button"
                        className="btn btn-sm rounded-xl border-0 bg-gray-200 text-gray-800 hover:bg-gray-300 font-medium min-h-9 h-9"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowActionDropdown(!showActionDropdown);
                        }}
                      >
                        <UserPlusIcon className="w-4 h-4" />
                        <ChevronDownIcon className="w-4 h-4 ml-1" />
                      </button>
                      {showActionDropdown && (
                        <>
                          <div
                            className="fixed inset-0 z-40"
                            onClick={() => setShowActionDropdown(false)}
                          />
                          <ul
                            className="absolute right-0 top-full mt-2 menu p-2 shadow-lg bg-base-100 rounded-box w-64 z-50 border border-gray-200"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {renderLeadActionsMenuItems()}
                          </ul>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {selectedLead && (
                  <div className={`flex-none ${isMobile ? 'pt-[80px]' : ''}`}>
                    <WhatsAppIntakeChrome
                      phone={selectedLead.phone_number}
                      testConversation={isWhatsAppIntakeTestPhone(selectedLead.phone_number, intakeRuntime)}
                      productionAutomationDisabled={Boolean(intakeRuntime?.productionAutomationDisabled)}
                    />
                  </div>
                )}

                {/* Messages */}
                <div
                  className="scrollbar-hide flex-1 overflow-y-auto bg-white px-4 pb-4 space-y-4 min-h-0 overscroll-contain"
                  style={isMobile
                    ? {
                        flex: '1 1 auto',
                        paddingTop: 8,
                        paddingBottom: '120px',
                        WebkitOverflowScrolling: 'touch',
                        overflowX: 'hidden',
                        maxWidth: '100%',
                      }
                    : { overflowX: 'hidden', maxWidth: '100%', paddingTop: 16 }}
                >
                  {messages.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">
                      <ChatBubbleLeftRightIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                      <p className="text-lg font-medium">No messages yet</p>
                      <p className="text-sm">Messages from this number will appear here</p>
                    </div>
                  ) : (
                    messages.map((message, index) => {
                      // Check if we need to show a date separator
                      const showDateSeparator = index === 0 ||
                        new Date(message.sent_at).toDateString() !== new Date(messages[index - 1].sent_at).toDateString();
                      const lookedUpSenderId = getEmployeeById(message.sender_name)?.id;
                      const outgoingSender =
                        message.direction === 'out'
                          ? resolveWhatsAppOutgoingSenderUi(message, lookedUpSenderId)
                          : {
                              label: message.sender_first_name || message.sender_name || 'You',
                              employeeId: lookedUpSenderId ?? null,
                            };
                      const outgoingSenderLabel =
                        outgoingSender.label === AI_AGENT_DISPLAY_NAME
                          ? AI_AGENT_DISPLAY_NAME
                          : message.sender_first_name || outgoingSender.label || message.sender_name || 'You';
                      const isIntakeAssistantMessage =
                        message.direction === 'out' &&
                        String(message.sender_name || '').trim().toLowerCase() === 'intake assistant';
                      const outgoingEmployeeId = isIntakeAssistantMessage
                        ? AI_AGENT_EMPLOYEE_ID
                        : outgoingSender.employeeId;

                      if (isWhatsAppSystemNotice(message)) {
                        return (
                          <React.Fragment key={message.id || index}>
                            {showDateSeparator && (
                              <div className="w-full text-center my-3 shrink-0">
                                <span className="text-sm font-medium text-gray-500">
                                  {formatDateSeparator(message.sent_at)}
                                </span>
                              </div>
                            )}
                            <WhatsAppSystemNoticeLine text={message.message || 'WhatsApp update'} />
                          </React.Fragment>
                        );
                      }

                      return (
                        <React.Fragment key={message.id || index}>
                          {/* Date Separator */}
                          {showDateSeparator && (
                            <div className="w-full text-center my-3 shrink-0">
                              <span className="text-sm font-medium text-gray-500">
                                {formatDateSeparator(message.sent_at)}
                              </span>
                            </div>
                          )}

                          <div
                            className={`mb-3 flex w-full min-w-0 ${message.direction === 'out' ? 'items-end justify-end gap-4' : 'flex-col items-start'}`}
                          >
                            {/* Image or Emoji-only messages - render outside bubble */}
                            {(message.message_type === 'image' || (message.message_type === 'text' && message.message && (() => {
                              const cleanText = message.message.trim();
                              if (cleanText.length === 0 || cleanText.length > 5) return false;
                              // Exclude Hebrew text (Unicode range \u0590-\u05FF)
                              if (/[\u0590-\u05FF]/.test(cleanText)) return false;
                              // Check for emoji Unicode ranges
                              const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E0}-\u{1F1FF}]/u;
                              return emojiRegex.test(cleanText);
                            })())) ? (
                              <div className={`flex flex-col ${getMessageMediaWidthClass(message.direction)}`}>
                                {/* Image content */}
                                {message.message_type === 'image' && getMessageMediaRef(message) && (
                                  <div
                                    className="relative cursor-pointer group"
                                    onClick={() => {
                                      const mediaUrl = resolveWhatsAppMediaUrl(getMessageMediaRef(message));
                                      if (mediaUrl) {
                                        setSelectedMedia({
                                          url: mediaUrl,
                                          type: 'image',
                                          caption: message.caption
                                        });
                                      }
                                    }}
                                  >
                                    <img
                                      src={resolveWhatsAppMediaUrl(getMessageMediaRef(message)) || ''}
                                      alt="Image"
                                      className="max-w-full max-h-80 md:max-h-[600px] rounded-lg object-cover transition-transform group-hover:scale-105"
                                      onError={(e) => {
                                        e.currentTarget.onerror = null;
                                        e.currentTarget.src = WHATSAPP_MEDIA_UNAVAILABLE_PLACEHOLDER;
                                        e.currentTarget.classList.add('border', 'border-gray-200');
                                      }}
                                    />
                                    <div className="absolute inset-0 bg-black/20 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                      <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
                                      </svg>
                                    </div>
                                  </div>
                                )}

                                {/* Emoji-only content */}
                                {message.message_type === 'text' && message.message && (() => {
                                  const cleanText = message.message.trim();
                                  if (cleanText.length === 0 || cleanText.length > 5) return false;
                                  // Exclude Hebrew text (Unicode range \u0590-\u05FF)
                                  if (/[\u0590-\u05FF]/.test(cleanText)) return false;
                                  // Check for emoji Unicode ranges
                                  const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E0}-\u{1F1FF}]/u;
                                  return emojiRegex.test(cleanText);
                                })() && (
                                    <div className="text-6xl leading-tight">
                                      {message.message}
                                    </div>
                                  )}

                                {/* Caption for images */}
                                {message.message_type === 'image' && message.caption && (
                                  <p
                                    className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-base mt-1`}
                                    dir={whatsAppComposerDir(message.caption || '')}
                                    style={{
                                      wordBreak: 'break-word',
                                      overflowWrap: 'break-word',
                                      overflow: 'visible',
                                      maxWidth: '100%',
                                      minWidth: 0,
                                      height: 'auto',
                                      color: message.direction === 'out' ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined
                                    }}
                                  >
                                    {renderTextWithLinks(message.caption, 'outgoing')}
                                  </p>
                                )}

                                {/* Timestamp and read receipts at bottom of image/emoji */}
                                <div className="flex items-center justify-end gap-1 mt-1">
                                  <span className="text-xs text-gray-500">
                                    {new Date(message.sent_at).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}
                                  </span>
                                  {message.direction === 'out' && (
                                    <span className="inline-block align-middle text-current">
                                      {renderMessageStatus(message)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div
                                className={`group ${getMessageBubbleWidthClass(message.direction)} ${whatsAppBubbleShapeClass(message.direction)} relative ${message.direction === 'out'
                                  ? WHATSAPP_OUTGOING_BUBBLE_CLASS
                                  : WHATSAPP_INCOMING_BUBBLE_CLASS
                                  }`}
                                style={{
                                  wordBreak: 'break-word',
                                  overflowWrap: 'break-word',
                                  ...(message.direction === 'out'
                                    ? { background: WHATSAPP_OUTGOING_MESSAGE_GRADIENT }
                                    : {}),
                                }}
                              >
                                {/* Edit input or message content */}
                                {editingMessage === message.id ? (
                                  <textarea
                                    value={editMessageText}
                                    onChange={(e) => {
                                      setEditMessageText(e.target.value);
                                      growWhatsAppComposerTextarea(e.target, { minPx: 20, maxPx: 200 });
                                    }}
                                    className={`w-full bg-transparent border-none outline-none resize-none overflow-y-auto text-start [unicode-bidi:plaintext] ${WHATSAPP_OUTGOING_EDIT_TEXTAREA_CLASS}`}
                                    dir={whatsAppComposerDir(editMessageText)}
                                    autoFocus
                                    style={{
                                      minHeight: '20px',
                                      maxHeight: '200px',
                                      wordWrap: 'break-word',
                                      overflowWrap: 'break-word',
                                      whiteSpace: 'pre-wrap'
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        handleEditMessage(message.id, editMessageText);
                                      } else if (e.key === 'Escape') {
                                        setEditingMessage(null);
                                        setEditMessageText('');
                                      }
                                    }}
                                  />
                                ) : (
                                  <>
                                    {/* Text message - only show if no media */}
                                    {(!message.message_type || message.message_type === 'text') && !message.media_url && !message.message?.includes('.pdf') && (
                                      <p
                                        className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-[17px] leading-snug`}
                                        dir={whatsAppComposerDir(message.message || '')}
                                        style={{
                                          color: message.direction === 'out' ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined,
                                        }}
                                      >
                                        {renderTextWithLinks(message.message, 'outgoing')}
                                      </p>
                                    )}

                                    {/* Button response */}
                                    {message.message_type === 'button_response' && (
                                      <div className="flex items-center gap-2 p-2 bg-blue-50 rounded-lg border border-blue-200">
                                        <svg className="w-5 h-5 text-blue-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122" />
                                        </svg>
                                        <p className="text-base font-medium text-blue-900">{message.message}</p>
                                      </div>
                                    )}

                                    {/* List response */}
                                    {message.message_type === 'list_response' && (
                                      <div className="flex items-center gap-2 p-2 bg-green-50 rounded-lg border border-green-200">
                                        <svg className="w-5 h-5 text-green-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                                        </svg>
                                        <p className="text-base font-medium text-green-900">{message.message}</p>
                                      </div>
                                    )}
                                  </>
                                )}

                                {/* Voice message */}
                                {(message.message_type === 'audio' || message.voice_note) && (message.media_url || message.media_id) && (
                                  <div className="mt-2">
                                    <VoiceMessagePlayer
                                      messageId={message.id}
                                      transcript={message.transcript}
                                      audioUrl={resolveWhatsAppMediaUrl(getMessageMediaRef(message)) || ''}
                                      className={message.direction === 'out' ? WHATSAPP_OUTGOING_VOICE_PLAYER_CLASS : 'bg-gray-50'}
                                      senderName={message.sender_name || 'Unknown'}
                                      profilePictureUrl={message.profile_picture_url}
                                      showAvatar={false}
                                    />
                                    {message.caption && (
                                      <p
                                        className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-base mt-2`}
                                        dir={whatsAppComposerDir(message.caption || '')}
                                        style={{
                                          wordBreak: 'break-word',
                                          overflowWrap: 'break-word',
                                          overflow: 'visible',
                                          maxWidth: '100%',
                                          minWidth: 0,
                                          height: 'auto',
                                          color: message.direction === 'out' ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined
                                        }}
                                      >
                                        {renderTextWithLinks(message.caption, 'outgoing')}
                                      </p>
                                    )}
                                    {!message.caption && message.message && !/^(voice|audio) message$/i.test(message.message.trim()) && (
                                      <p
                                        className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-base mt-2`}
                                        dir={whatsAppComposerDir(message.message || '')}
                                        style={{
                                          wordBreak: 'break-word',
                                          overflowWrap: 'break-word',
                                          overflow: 'visible',
                                          maxWidth: '100%',
                                          minWidth: 0,
                                          height: 'auto',
                                          color: message.direction === 'out' ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined
                                        }}
                                      >
                                        {renderTextWithLinks(message.message, 'outgoing')}
                                      </p>
                                    )}
                                  </div>
                                )}

                                {isWhatsAppVideoMessage(message) && getMessageMediaRef(message) && (
                                  <div className="mb-2">
                                    <button
                                      type="button"
                                      className="relative block w-full overflow-hidden rounded-lg bg-black text-left"
                                      onClick={() => {
                                        const videos = messages.filter(
                                          (item) => isWhatsAppVideoMessage(item) && getMessageMediaRef(item),
                                        );
                                        const docs: DocumentViewerItem[] = videos.flatMap((item) => {
                                          const url = resolveWhatsAppMediaUrl(getMessageMediaRef(item));
                                          if (!url) return [];
                                          return [{
                                            id: String(item.id),
                                            name: item.media_filename || item.caption || 'Video',
                                            url,
                                            fileType: item.media_mime_type || 'video/mp4',
                                          }];
                                        });
                                        const index = Math.max(0, videos.findIndex((item) => item.id === message.id));
                                        if (docs.length > 0) setVideoViewer({ docs, index });
                                      }}
                                    >
                                      <video
                                        src={resolveWhatsAppMediaUrl(getMessageMediaRef(message)) || ''}
                                        muted
                                        playsInline
                                        preload="metadata"
                                        className="max-h-80 w-full object-contain md:max-h-[420px]"
                                      />
                                      <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                                        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white">
                                          <FilmIcon className="h-7 w-7" />
                                        </span>
                                      </span>
                                    </button>
                                    {(message.caption || (message.message && message.message !== 'Video message')) && (
                                      <p
                                        className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-base mt-2`}
                                        dir={whatsAppComposerDir(message.caption || message.message || '')}
                                        style={{
                                          wordBreak: 'break-word',
                                          overflowWrap: 'break-word',
                                          color: message.direction === 'out' ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined,
                                        }}
                                      >
                                        {renderTextWithLinks(message.caption || message.message || '', 'outgoing')}
                                      </p>
                                    )}
                                  </div>
                                )}

                                {/* Document message with WhatsApp-style design */}
                                {!isWhatsAppVideoMessage(message) && (message.message_type === 'document' || (message.message && message.message.includes('.pdf'))) && getMessageMediaRef(message) && (
                                  <div className="mb-2">
                                    {/* WhatsApp-style document card */}
                                    <div className="bg-white rounded-lg border border-gray-300 overflow-hidden shadow-sm">
                                      {/* Document header */}
                                      <div className="p-3 border-b border-gray-200 flex items-center gap-3 bg-gray-50">
                                        <div className="bg-blue-100 p-3 rounded-lg">
                                          {React.createElement(getDocumentIcon(message.media_mime_type), { className: "w-6 h-6 text-blue-600" })}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <p className="font-medium text-sm truncate">
                                            {message.media_filename || message.message?.match(/[\w.-]+\.pdf/) || 'Document'}
                                          </p>
                                          {message.media_size && (
                                            <p className="text-xs text-gray-500">
                                              {(message.media_size / 1024).toFixed(1)} KB
                                            </p>
                                          )}
                                        </div>
                                        <button
                                          onClick={() => handleDownloadMedia(getMessageMediaRef(message)!, message.media_filename || message.message || 'document')}
                                          className="btn btn-ghost btn-sm p-2 hover:bg-gray-200"
                                          title="Download"
                                        >
                                          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                          </svg>
                                        </button>
                                      </div>

                                      {/* PDF Preview for PDF documents */}
                                      {(message.media_mime_type === 'application/pdf' || message.message?.includes('.pdf')) && (
                                        <div className="p-2 bg-gray-100">
                                          <iframe
                                            src={`${resolveWhatsAppMediaUrl(getMessageMediaRef(message))}#toolbar=0&navpanes=0&scrollbar=0`}
                                            className="w-full h-80 md:h-96 border-0 rounded"
                                            title="PDF Preview"
                                          />
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}

                                <div className={WHATSAPP_CHAT_BUBBLE_META_CLASS}>
                                  <span>
                                    {new Date(message.sent_at).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit'
                                    })}
                                  </span>
                                  {message.direction === 'out' && (
                                    <span className="inline-block align-middle text-current">
                                      {renderMessageStatus(message)}
                                    </span>
                                  )}
                                  {(message as any).is_edited && (
                                    <span className="text-xs opacity-60 italic">
                                      (edited{(message as any).edited_by ? ` by ${userCache[(message as any).edited_by] || '...'}` : ''})
                                    </span>
                                  )}
                                  {(message as any).is_deleted && (message as any).deleted_by && (
                                    <span className="text-xs opacity-60 italic text-red-600">
                                      (deleted by {userCache[(message as any).deleted_by] || '...'})
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}
                            {message.direction === 'out' && (
                              <div className="flex shrink-0 flex-col items-center gap-1">
                                {!isIntakeAssistantMessage && (
                                  <span className="max-w-[4.5rem] truncate text-center text-[11px] font-medium leading-none text-gray-500">
                                    {outgoingSenderLabel}
                                  </span>
                                )}
                                <EmployeeAvatar
                                  employeeId={outgoingEmployeeId}
                                  size="sm"
                                />
                              </div>
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Input Area - Sticky with glassy blur on mobile */}
                <div
                  className={`wa-composer-dock flex-none transition-all duration-200 relative ${isMobile
                    ? 'bg-white/80 backdrop-blur-lg supports-[backdrop-filter]:bg-white/70'
                    : 'bg-white'
                    }`}
                  style={isMobile ? { zIndex: 50, position: 'sticky', bottom: 0, paddingBottom: `calc(30px + env(safe-area-inset-bottom) + var(--win-taskbar, 0px))` } : { overflow: 'visible' }}
                >
                  {/* Input Form */}
                  <form onSubmit={handleSendMessage} className={`flex items-center ${isMobile ? 'p-3' : 'px-3 py-2'}`}>
                    <div className="relative space-y-2 pointer-events-auto" style={{ overflow: 'visible', flex: 1, minWidth: 0 }}>
                      <div className="flex items-center gap-2" style={{ width: '100%' }}>
                      <div className={`${WHATSAPP_COMPOSER_FIELD_CLASS} min-w-0 flex-1 !w-auto items-center`}>
                        {/* Dropdown Button - Always visible */}
                        <div className="relative flex-shrink-0" ref={mobileToolsRef} style={{ overflow: 'visible' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setShowMobileDropdown(!showMobileDropdown);
                              setShowTemplateSelector(false);
                            }}
                            className={`${WHATSAPP_COMPOSER_TOOLS_BTN_CLASS} w-10 h-10 min-h-10 min-w-10`}
                            title={inputLocked ? (isPexChat ? PEX_TEMPLATES_UNAVAILABLE_SHORT : 'Messaging window expired — use templates') : 'Message tools'}
                          >
                            <PlusIcon className="w-6 h-6" strokeWidth={2} />
                          </button>
                          {inputLocked && (
                            <div
                              className="absolute -top-1 -right-1 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 pointer-events-none"
                              title="Messaging window expired"
                            >
                              <LockClosedIcon className="h-3 w-3 text-white" />
                            </div>
                          )}
                          {showMobileDropdown && (
                            <div className="absolute left-0 z-[9999] bg-white border border-gray-200 rounded-xl shadow-xl w-64 divide-y divide-gray-100 pointer-events-auto" style={{ top: 'auto', bottom: 'calc(100% + 8px)' }}>
                              <WhatsAppTemplateMenuItem
                                isPex={isPexChat}
                                compact
                                onOpen={() => {
                                  setShowTemplateSelector(true);
                                  setShowMobileDropdown(false);
                                }}
                              />
                              <WhatsAppPexUnlockMenuItem
                                isPex={isPexChat}
                                isSuperuser={isSuperUser}
                                windowLocked={isLocked}
                                unlocked={pexWindowUnlocked}
                                onToggle={togglePexWindowUnlock}
                                onClose={() => setShowMobileDropdown(false)}
                                compact
                              />
                              <label className="w-full text-left px-4 py-3 text-sm hover:bg-gray-50 flex items-center gap-2 cursor-pointer">
                                <PaperClipIcon className="w-4 h-4 text-gray-600" />
                                Attachment
                                <input
                                  type="file"
                                  className="hidden"
                                  accept="image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,audio/*,video/*"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                      console.log('📁 File selected:', file);
                                      setSelectedFile(file);
                                    }
                                    setShowMobileDropdown(false);
                                  }}
                                  disabled={uploadingMedia || inputLocked}
                                />
                              </label>
                              <button
                                onClick={() => {
                                  setShowVoiceRecorder(!showVoiceRecorder);
                                  setShowMobileDropdown(false);
                                }}
                                disabled={inputLocked}
                                className="w-full text-left px-4 py-3 text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                              >
                                <MicrophoneIcon className="w-4 h-4 text-gray-600" />
                                Voice Message
                              </button>
                              <button
                                onClick={() => {
                                  setIsEmojiPickerOpen(!isEmojiPickerOpen);
                                  setShowMobileDropdown(false);
                                }}
                                disabled={inputLocked}
                                className="w-full text-left px-4 py-3 text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                              >
                                <FaceSmileIcon className="w-4 h-4 text-yellow-500" />
                                Add emojis
                              </button>
                              <button
                                onClick={() => {
                                  handleAISuggestions();
                                  setShowMobileDropdown(false);
                                }}
                                disabled={isLoadingAI || inputLocked || !selectedLead}
                                className="w-full text-left px-4 py-3 text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                              >
                                {isLoadingAI ? (
                                  <div className="loading loading-spinner loading-xs"></div>
                                ) : (
                                  <svg className="w-4 h-4 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                                  </svg>
                                )}
                                AI Suggestions
                              </button>
                            </div>
                          )}

                          {showTemplateSelector && (
                            <div className="absolute left-0 bottom-[calc(100%+8px)] z-[10000] w-[min(26rem,calc(100vw-1.5rem))] pointer-events-auto">
                              <WhatsAppTemplatePicker
                                templates={templates}
                                selectedTemplate={selectedTemplate}
                                searchTerm={templateSearchTerm}
                                onSearchChange={setTemplateSearchTerm}
                                selectedLanguage={selectedLanguage}
                                onLanguageChange={setSelectedLanguage}
                                isLoading={isLoadingTemplates}
                                onClose={() => setShowTemplateSelector(false)}
                                onSelect={(template) => {
                                  if (template.active !== 't') {
                                    toast.error('Template pending approval');
                                    return;
                                  }
                                  setSelectedTemplate(template);
                                  setShowTemplateSelector(false);
                                  setTemplateSearchTerm('');
                                  setSelectedLanguage('');
                                  if (template.params === '0') {
                                    setNewMessage(template.content || '');
                                  } else {
                                    setNewMessage('');
                                  }
                                }}
                                className="max-h-[min(24rem,60vh)]"
                              />
                            </div>
                          )}

                          {/* Mobile Emoji Picker */}
                          {isEmojiPickerOpen && !inputLocked && (
                            <div className="absolute left-0 z-[9999] pointer-events-auto" style={{ top: 'auto', bottom: 'calc(100% + 8px)' }}>
                              <EmojiPicker
                                onEmojiClick={handleEmojiClick}
                                width={isMobile ? window.innerWidth - 40 : 350}
                                height={400}
                                skinTonesDisabled={false}
                                searchDisabled={false}
                                previewConfig={{
                                  showPreview: true,
                                  defaultEmoji: '1f60a',
                                  defaultCaption: 'Choose your emoji!'
                                }}
                                lazyLoadEmojis={false}
                              />
                            </div>
                          )}
                        </div>

                        <textarea
                          ref={textareaRef}
                          value={newMessage}
                          onChange={handleMessageChange}
                          onFocus={(e) => {
                            if (isMobile) {
                              setIsInputFocused(true);
                              // Expand to max height when focused on mobile
                              adjustTextareaHeight();
                            }
                          }}
                          onBlur={(e) => {
                            if (isMobile) {
                              setIsInputFocused(false);
                              // Reset to normal height when blurred
                            }
                          }}
                            placeholder={
                              selectedTemplate
                                ? selectedTemplate.params === '1'
                                  ? `Parameter for: ${selectedTemplate.title}`
                                  : `Template: ${selectedTemplate.title}`
                                : inputLocked
                                  ? whatsAppLockedPlaceholder(isPexChat, false)
                                  : 'Type a message...'
                            }
                          className={`${WHATSAPP_COMPOSER_TEXTAREA_CLASS} ${isMobile ? '' : 'text-sm'}`}
                          dir={whatsAppComposerDir(newMessage)}
                          rows={1}
                          disabled={sending || whatsAppComposerTextDisabled(inputLocked, selectedTemplate)}
                          style={{
                            backgroundColor: 'transparent',
                            maxHeight: `${whatsAppComposerMaxHeightPx(selectedTemplate)}px`,
                            cursor: whatsAppComposerTextDisabled(inputLocked, selectedTemplate) || (selectedTemplate && selectedTemplate.params !== '1') ? 'not-allowed' : 'text',
                            minHeight: isMobile ? '40px' : '36px',
                          }}
                        />
                      </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            if (selectedFile) {
                              handleSendMedia();
                            } else {
                              const syntheticEvent = {
                                preventDefault: () => { },
                                stopPropagation: () => { },
                                currentTarget: e.currentTarget,
                                target: e.target,
                              } as React.FormEvent;
                              handleSendMessage(syntheticEvent);
                            }
                          }}
                          disabled={(!newMessage.trim() && !selectedTemplate && !selectedFile) || sending || uploadingMedia || whatsAppSendBlockedByWindow(inputLocked, selectedTemplate, isPexChat)}
                          className={`${WHATSAPP_COMPOSER_SEND_BTN_CLASS} h-10 w-10 min-h-10 min-w-10 shrink-0`}
                          style={{ background: '#000000', borderColor: 'transparent' }}
                          title={selectedFile ? 'Send media' : selectedTemplate ? 'Send template' : 'Send message'}
                        >
                          {sending || uploadingMedia ? (
                            <div className="loading loading-spinner loading-sm"></div>
                          ) : (
                            <PaperAirplaneIcon className="w-5 h-5" />
                          )}
                        </button>
                      </div>

                      {/* Selected file preview */}
                      {selectedFile && (
                        <div className="flex items-center gap-2 bg-gray-100/80 backdrop-blur-md rounded-lg px-3 py-1 border border-gray-300/50">
                          <span className="text-xs text-gray-700">{selectedFile.name}</span>
                          <button
                            type="button"
                            onClick={() => setSelectedFile(null)}
                            className="text-red-500 hover:text-red-700"
                          >
                            <XMarkIcon className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </form>
                </div>
                </div>
                {!isMobile && showLeadInfoPanel && (
                  <WhatsAppLeadInfoPanel
                    key={String(selectedLead.id)}
                    lead={selectedLead}
                    displayName={getLeadSidebarTitle(selectedLead)}
                    hasDisplayName={leadHasSidebarDisplayName(selectedLead)}
                    connectedLeads={[]}
                    connectedContacts={[]}
                    loadingConnections={false}
                    messages={messages}
                    isLocked={isLocked}
                    timeLeft={timeLeft}
                    getMessagePreview={getMessagePreview}
                    onClose={() => setShowLeadInfoPanel(false)}
                    onOpenLead={(leadNumber, openInNewTab) => {
                      const syntheticEvent = {
                        ctrlKey: openInNewTab,
                        metaKey: openInNewTab,
                      } as React.MouseEvent;
                      handleNavigateToClient(leadNumber, syntheticEvent);
                    }}
                  />
                )}
              </div>
            ) : (
              /* No lead selected */
              <div className={`flex min-h-0 flex-1 items-center justify-center ${!isMobile ? 'overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm' : 'bg-white'}`}>
                <div className="text-center text-gray-500">
                  <ChatBubbleLeftRightIcon className="w-16 h-16 mx-auto mb-4 text-gray-300" />
                  <h2 className="text-xl font-medium mb-2">WhatsApp Leads</h2>
                  <p className="text-sm">Select a lead to view messages and start a conversation</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile: lead details full-screen overlay */}
      {isMobile && showLeadInfoPanel && selectedLead && (
        <WhatsAppLeadInfoPanel
          key={String(selectedLead.id)}
          lead={selectedLead}
          displayName={getLeadSidebarTitle(selectedLead)}
          hasDisplayName={leadHasSidebarDisplayName(selectedLead)}
          connectedLeads={[]}
          connectedContacts={[]}
          loadingConnections={false}
          messages={messages}
          isLocked={isLocked}
          timeLeft={timeLeft}
          getMessagePreview={getMessagePreview}
          onClose={() => setShowLeadInfoPanel(false)}
          onOpenLead={(leadNumber, openInNewTab) => {
            const syntheticEvent = {
              ctrlKey: openInNewTab,
              metaKey: openInNewTab,
            } as React.MouseEvent;
            handleNavigateToClient(leadNumber, syntheticEvent);
          }}
          className="fixed inset-0 z-[110] w-full max-w-none h-[100dvh] min-h-[100dvh] border-0 shadow-none"
        />
      )}

      <DocumentViewerModal
        isOpen={videoViewer != null}
        onClose={() => setVideoViewer(null)}
        documents={videoViewer?.docs || []}
        initialIndex={videoViewer?.index || 0}
      />

      {/* Media Modal */}
      {selectedMedia && (
        <div className="fixed inset-0 z-[9999] bg-black bg-opacity-90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="relative w-full h-full flex items-center justify-center" onClick={() => setSelectedMedia(null)}>
            {/* Close button */}
            <button
              onClick={() => setSelectedMedia(null)}
              className="absolute top-4 right-4 z-10 btn btn-circle btn-ghost bg-black bg-opacity-50 text-white hover:bg-opacity-70 transition-all duration-200"
            >
              <XMarkIcon className="w-6 h-6" />
            </button>

            {/* Download button */}
            <button
              onClick={() => {
                if (!selectedMedia) return;
                const link = document.createElement('a');
                link.href = selectedMedia.url;
                link.download = `media_${Date.now()}.${selectedMedia.type === 'image' ? 'jpg' : 'mp4'}`;
                link.click();
              }}
              className="absolute top-4 left-4 z-10 btn btn-circle btn-ghost bg-black bg-opacity-50 text-white hover:bg-opacity-70 transition-all duration-200"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </button>

            {/* Media content */}
            <div className="relative w-full h-full flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
              {selectedMedia.type === 'image' ? (
                <img
                  src={selectedMedia.url}
                  alt="Full size image"
                  className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                  onError={(e) => {
                    console.log('Failed to load image in modal:', selectedMedia.url);
                    e.currentTarget.src = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAwIiBoZWlnaHQ9IjIwMCIgdmlld0JveD0iMCAwIDIwMCAyMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+CjxyZWN0IHdpZHRoPSIyMDAiIGhlaWdodD0iMjAwIiBmaWxsPSIjRjNGNEY2Ii8+CjxwYXRoIGQ9Ik01MCAxMDAgTDEwMCA1MCBMMTUwIDEwMCBMMTAwIDE1MCBMNTAgMTAwWiIgZmlsbD0iI0QxRDVEMCIvPgo8dGV4dCB4PSIxMDAiIHk9IjExMCIgZm9udC1mYW1pbHk9IkFyaWFsIiBmb250LXNpemU9IjE0IiBmaWxsPSIjNjc3NDhCIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5JbWFnZSBVbmF2YWlsYWJsZTwvdGV4dD4KPC9zdmc+';
                  }}
                />
              ) : (
                <video
                  controls
                  className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
                  onError={(e) => {
                    console.log('Failed to load video in modal:', selectedMedia.url);
                    e.currentTarget.style.display = 'none';
                    const errorDiv = document.createElement('div');
                    errorDiv.className = 'text-center text-white p-8 bg-gray-800 rounded-lg';
                    errorDiv.innerHTML = `
                      <div class="w-16 h-16 mx-auto mb-4 text-gray-400">Video Unavailable</div>
                      <p class="text-lg font-medium">Video Unavailable</p>
                      <p class="text-sm opacity-70">Media may have expired</p>
                    `;
                    e.currentTarget.parentNode?.appendChild(errorDiv);
                  }}
                >
                  <source src={selectedMedia.url} />
                  Your browser does not support the video tag.
                </video>
              )}

              {/* Caption */}
              {selectedMedia.caption && (
                <div className="absolute bottom-4 left-4 right-4 bg-black bg-opacity-50 text-white p-4 rounded-lg backdrop-blur-sm">
                  <p className="text-sm">{selectedMedia.caption}</p>
                </div>
              )}
            </div>

            {/* Footer Gallery - Show all images from conversation */}
            {selectedMedia.type === 'image' && (
              <div className="absolute bottom-0 left-0 right-0 px-4 pb-4 flex items-center justify-center">
                <div className="bg-black bg-opacity-60 rounded-lg p-2 flex gap-2 overflow-x-auto max-w-[90vw] scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-transparent">
                  {messages.filter(m => m.message_type === 'image' && getMessageMediaRef(m)).map((img) => {
                    const url = resolveWhatsAppMediaUrl(getMessageMediaRef(img))!;
                    const isActive = selectedMedia.url === url;
                    return (
                      <img
                        key={img.id}
                        src={url}
                        alt="thumb"
                        className={`h-16 w-16 object-cover rounded-md cursor-pointer border-2 transition-all duration-200 ${isActive ? 'border-green-400 shadow-lg scale-110' : 'border-transparent opacity-70 hover:opacity-100'}`}
                        onClick={e => {
                          e.stopPropagation();
                          setSelectedMedia({ url, type: 'image', caption: img.caption });
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {convertLeadTarget && (
        <WhatsAppConvertLeadCategoryModal
          loading={convertCategoryLoading}
          converting={loading}
          categories={convertCategories}
          proposedCategoryId={convertProposedCategoryId}
          onCancel={closeConvertLeadCategoryModal}
          onSaveCategory={(categoryId) => {
            void handleConvertToLead(convertLeadTarget, categoryId);
          }}
          onSkip={() => {
            void handleConvertToLead(convertLeadTarget, null);
          }}
        />
      )}

      {/* Lead Search Modal */}
      {showLeadSearchModal && (
        <div className="fixed inset-0 z-[9999] bg-black bg-opacity-50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h3 className="text-lg font-semibold text-gray-900">
                {actionType === 'sublead' ? 'Select Parent Lead for Sublead' : 'Select Lead to Add Contact'}
              </h3>
              <button
                onClick={() => {
                  setShowLeadSearchModal(false);
                  setLeadSearchQuery('');
                  setLeadSearchResults([]);
                  setActionType(null);
                }}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Search Input */}
            <div className="p-4 border-b border-gray-200">
              <div className="relative">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search by lead number, name, or email..."
                  value={leadSearchQuery}
                  onChange={(e) => setLeadSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
                  autoFocus
                />
              </div>
            </div>

            {/* Search Results */}
            <div className="flex-1 overflow-y-auto p-4">
              {isSearchingLeads ? (
                <div className="flex items-center justify-center py-8">
                  <div className="loading loading-spinner loading-lg text-green-600"></div>
                </div>
              ) : leadSearchResults.length === 0 ? (
                <div className="text-center py-8 text-gray-500">
                  {leadSearchQuery.length >= 2 ? (
                    <>
                      <p className="text-lg font-medium">No leads found</p>
                      <p className="text-sm">Try a different search term</p>
                    </>
                  ) : (
                    <>
                      <MagnifyingGlassIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                      <p className="text-lg font-medium">Search for a lead</p>
                      <p className="text-sm">Enter at least 2 characters to search</p>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {leadSearchResults.map((lead) => (
                    <button
                      key={`${lead.id}-${lead.isLegacy}`}
                      onClick={() => {
                        if (actionType === 'sublead') {
                          handleCreateSublead(lead);
                        } else if (actionType === 'contact') {
                          handleAddAsContact(lead);
                        }
                      }}
                      className="w-full text-left p-4 border border-gray-200 rounded-lg hover:bg-gray-50 hover:border-green-300 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-semibold text-gray-900">{lead.lead_number}</span>
                          </div>
                          <p className="text-sm font-medium text-gray-700 truncate">{lead.name || 'No name'}</p>
                          {lead.email && (
                            <p className="text-xs text-gray-500 truncate">{lead.email}</p>
                          )}
                          {(lead.phone || lead.mobile) && (
                            <p className="text-xs text-gray-500 truncate">{lead.phone || lead.mobile}</p>
                          )}
                        </div>
                        <div className="ml-4 flex-shrink-0">
                          {actionType === 'sublead' ? (
                            <UserGroupIcon className="w-5 h-5 text-green-600" />
                          ) : (
                            <LinkIcon className="w-5 h-5 text-green-600" />
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <WhatsAppAiAssistant
        isOpen={waAiOpen}
        onClose={() => setWaAiOpen(false)}
        draft={newMessage}
        onDraftChange={(text) => {
          setSelectedTemplate(null);
          setNewMessage(text);
        }}
        windowClosed={inputLocked}
        clientName={selectedLead?.sender_name}
        leadNumber={null}
        leadId={
          selectedLead?.lead_id
            ? String(selectedLead.lead_id)
            : selectedLead?.legacy_id != null
              ? String(selectedLead.legacy_id)
              : null
        }
        isLegacy={!selectedLead?.lead_id && selectedLead?.legacy_id != null}
        messages={messages}
      />
    </div>
  );
};

export default WhatsAppLeadsPage;
