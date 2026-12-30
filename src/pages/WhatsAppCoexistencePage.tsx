import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowPathIcon, ChevronDownIcon, ExclamationTriangleIcon, LockClosedIcon, MagnifyingGlassIcon, PlusIcon, SparklesIcon } from '@heroicons/react/24/outline';
import { UserIcon } from '@heroicons/react/24/solid';
import { FaWhatsapp } from 'react-icons/fa';
import toast from 'react-hot-toast';
import { useAuthContext } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { buildApiUrl } from '../lib/api';
import WhatsAppAvatar from '../components/whatsapp/WhatsAppAvatar';
import WhatsAppCrmComposer, { WhatsAppCrmWindowChip } from '../components/whatsapp/WhatsAppCrmComposer';
import WhatsAppCrmBroadcastPanel from '../components/whatsapp/WhatsAppCrmBroadcastPanel';
import WhatsAppConnectedMenu from '../components/whatsapp/WhatsAppConnectedMenu';
import VoiceMessagePlayer from '../components/whatsapp/VoiceMessagePlayer';
import DocumentViewerModal, { type DocumentViewerItem } from '../components/DocumentViewerModal';
import DocxPreviewBox from '../components/whatsapp/DocxPreviewBox';
import PdfPreviewBox from '../components/whatsapp/PdfPreviewBox';
import WhatsAppThemeStyles from '../components/WhatsAppThemeStyles';
import WhatsAppThemeToggle from '../components/WhatsAppThemeToggle';
import { useWhatsAppBusinessLines } from '../components/whatsapp/WhatsAppBusinessLineBadge';
import {
  COMPANY_WHATSAPP_LINE,
  isGenericWhatsAppBusinessSender,
  isWhatsAppTestLine,
  isWabaWhatsAppLine,
  latestIncomingOnBusinessLine,
  resolveWhatsAppLineIdForMessage,
  businessLineWindowLocked,
  whatsAppCustomerWindowState,
  whatsAppLineEmployeeName,
  whatsAppLineForMessage,
} from '../lib/whatsappBusinessLine';
import { buildContactBridgeRoute } from '../lib/contactBridgeApi';
import { useWhatsAppTheme } from '../lib/whatsappTheme';
import {
  WHATSAPP_BUBBLE_TEXT_CLASS,
  WHATSAPP_CHAT_BUBBLE_META_CLASS,
  WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS,
  WHATSAPP_CHAT_HEADER_GLASS_CLASS,
  WHATSAPP_CHAT_THREAD_BG_CLASS,
  WHATSAPP_INCOMING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_MESSAGE_GRADIENT,
  WHATSAPP_OUTGOING_TEXT_COLOR,
  WHATSAPP_PANEL_EDGE_CLASS,
  whatsAppBubbleShapeClass,
  whatsAppChatBubbleAlignClass,
  preserveWhatsAppLineBreaks,
  whatsAppComposerDir,
} from '../lib/whatsappOutgoingMessageStyle';
import { splitWhatsAppBubbleLinks } from '../lib/whatsappBubbleLinks';
import { isDocxFile } from '../lib/docxPreviewText';
import { isPdfFile } from '../lib/pdfPreviewFile';
import { fetchStageNames } from '../lib/stageUtils';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import {
  clearStoredConnectionModeChoice,
  employeeLineCanComposeInCrm,
  historySyncKind,
  metaConfigIdForConnectionMode,
  metaSignupExtras,
  metaSignupReadyToSave,
  persistConnectionModeChoice,
  readSignupPayload,
  readStoredConnectionModeChoice,
  syncModalStartedAt,
  syncModalTimedOut,
  WHATSAPP_SYNC_MODAL_DISMISS_KEY,
  WHATSAPP_SYNC_MODAL_MAX_MS,
  type SignupInfo,
  type WhatsAppEmployeeConnectionMode,
} from '../lib/whatsappCoexistenceSignup';
import {
  fetchCoexistenceChatRows,
  fetchRowsInChunks,
  inboxCutoffForLine,
  isOwnCoexistenceLinePhone,
  rowBelongsInCrmOnlyInbox,
  shouldHideCoexistenceThreadAsWhatsAppLead,
  wabaAccountMenuLabel,
} from '../lib/whatsappCoexistenceChats';
import {
  cloudApiLineIdsFromNumbers,
  markLocalMessagesRead,
  markWhatsAppMessagesRead,
  notifyMyWhatsAppUnreadChanged,
  unreadIncomingWhatsAppCount,
  unreadIncomingWhatsAppIds,
} from '../lib/whatsappMyUnread';

type ConnectedNumber = {
  id: number;
  phone_number_id: string;
  waba_id: string;
  display_phone_number: string | null;
  status: string;
  history_sync_status: string | null;
  connected_at?: string | null;
  auto_create_leads?: boolean | null;
  connection_mode?: string | null;
  employee_id?: number | null;
  employee_name?: string | null;
};

type WhatsAppCoexistencePageProps = {
  scope?: 'mine' | 'all';
};

type ChatRow = {
  id: number;
  phone_number: string | null;
  sender_name: string | null;
  direction: string | null;
  message: string | null;
  sent_at: string | null;
  message_type: string | null;
  business_phone_number_id: string | null;
  ingest_source: string | null;
  lead_id: string | null;
  legacy_id: number | null;
  contact_id: number | null;
  whatsapp_message_id: string | null;
  media_url: string | null;
  media_id: string | null;
  media_filename: string | null;
  media_mime_type: string | null;
  caption: string | null;
  voice_note: boolean | null;
  is_read?: boolean | null;
};

type LeadLabel = {
  name: string;
  number: string;
  source: string;
  createdAt: string;
  stage: string;
  inactive: boolean;
};

type PartyLabels = {
  contacts: Record<number, string>;
  leads: Record<string, LeadLabel>;
  legacy: Record<number, LeadLabel>;
  leadContactIds: Record<string, number>;
  legacyContactIds: Record<number, number>;
};

type ConnectedLead = {
  key: string;
  name: string;
  number: string;
  path: string;
  stage: string;
  inactive: boolean;
};

type ConnectedContact = {
  id: number;
  name: string;
  path: string;
};


function connectedRecently(value: string | null | undefined, windowMs: number): boolean {
  const time = Date.parse(String(value || ''));
  return Number.isFinite(time) && Date.now() - time < windowMs;
}

function historySyncFailureReason(status: string | null | undefined): string {
  const value = String(status || '').trim().toLowerCase();
  if (value === 'declined') {
    return 'Chat history was not shared from the WhatsApp Business app. Connect again and approve history sharing.';
  }
  if (value === 'error') {
    return 'Meta could not sync the chat history for this number.';
  }
  return 'The WhatsApp chat sync did not finish.';
}

function WhatsAppSyncSpinner() {
  return (
    <div className="relative flex h-24 w-24 items-center justify-center">
      <span className="absolute inset-0 rounded-full bg-[#25D366] opacity-25 animate-ping" aria-hidden />
      <span
        className="absolute inset-2 rounded-full border-[3px] border-transparent border-t-[#25D366] border-r-[#25D366]/40 animate-spin"
        aria-hidden
      />
      <span
        className="absolute inset-5 rounded-full border-2 border-transparent border-b-[#128C7E]/80 animate-spin [animation-direction:reverse] [animation-duration:1.1s]"
        aria-hidden
      />
      <ArrowPathIcon className="relative h-8 w-8 text-[#128C7E]" aria-hidden />
    </div>
  );
}

function WhatsAppSyncModal({
  open,
  mode,
  progressLabel,
  error,
  onTryAgain,
  onClose,
}: {
  open: boolean;
  mode: 'working' | 'error' | 'done';
  progressLabel: string | null;
  error: string;
  onTryAgain: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose, open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-sync-modal-title"
    >
      <div className="relative w-full max-w-md rounded-3xl border border-white/70 bg-white px-7 py-8 text-center shadow-[0_24px_60px_-28px_rgba(15,23,42,0.55)]">
        <button
          type="button"
          className="btn btn-ghost btn-circle btn-sm absolute right-3 top-3 text-slate-500"
          aria-label="Close sync modal"
          onClick={onClose}
        >
          ✕
        </button>
        {mode === 'error' ? (
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <ExclamationTriangleIcon className="h-8 w-8" />
          </div>
        ) : (
          <div className="mb-5 flex justify-center">
            <WhatsAppSyncSpinner />
          </div>
        )}
        <h2 id="whatsapp-sync-modal-title" className="text-xl font-semibold tracking-tight text-slate-900">
          {mode === 'error' ? 'WhatsApp sync stopped' : mode === 'done' ? 'Chats are ready' : 'Syncing WhatsApp chats'}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          {mode === 'error'
            ? error
            : mode === 'done'
              ? 'The latest chats are now on this page.'
              : 'Please wait until the sync is done. Keep the WhatsApp Business app open. You can close this window if history sharing was skipped.'}
        </p>
        {mode === 'working' && progressLabel ? (
          <p className="mt-3 text-xs font-medium uppercase tracking-[0.16em] text-[#128C7E]">{progressLabel}</p>
        ) : null}
        {mode === 'working' ? (
          <button type="button" className="btn btn-ghost mt-6 w-full" onClick={onClose}>
            Close
          </button>
        ) : null}
        {mode === 'error' ? (
          <div className="mt-6 flex flex-col gap-2">
            <button type="button" className="btn w-full border-0 bg-[#25D366] text-white hover:bg-[#1ebe5d]" onClick={onTryAgain}>
              Try again
            </button>
            <button type="button" className="btn btn-ghost w-full" onClick={onClose}>
              Close
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

const META_APP_ID = import.meta.env.VITE_META_APP_ID || '';
const META_CONFIG_ID = import.meta.env.VITE_META_WHATSAPP_CONFIG_ID || '';
/** Meta Embedded Signup config for Cloud API only (no Business app). Create in Meta if different from coexistence. */
const META_CONFIG_ID_CRM_ONLY = import.meta.env.VITE_META_WHATSAPP_CONFIG_ID_CRM_ONLY || '';

function formatWhen(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${time}`;
}

function formatBubbleTime(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateSeparator(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const diffDays = Math.ceil((today.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 7) return date.toLocaleDateString('en-US', { weekday: 'long' });
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function threadKey(row: ChatRow) {
  const line = row.business_phone_number_id || '';
  const phone = String(row.phone_number || '').replace(/\D/g, '');
  if (phone) return `${line}:p:${phone}`;
  const person = row.contact_id != null
    ? `c:${row.contact_id}`
    : row.lead_id
      ? `l:${row.lead_id}`
      : row.legacy_id != null
        ? `g:${row.legacy_id}`
        : 'unknown';
  return `${line}:${person}`;
}

function formatWhatsAppNumber(phone: string | null | undefined) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return String(phone || '');
  if (digits.startsWith('972') && digits.length === 12) {
    return `+972 ${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
  }
  if (digits.startsWith('44') && digits.length === 12) {
    return `+44 ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  if (digits.startsWith('1') && digits.length === 11) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return `+${digits}`;
}

function phoneDigits(value: string | null | undefined) {
  return String(value || '').replace(/\D/g, '');
}

function titleIsPhoneNumber(title: string, phone: string) {
  const titleDigits = phoneDigits(title);
  const phoneNumberDigits = phoneDigits(phone);
  return Boolean(titleDigits && phoneNumberDigits && titleDigits === phoneNumberDigits);
}

function whatsAppMediaSrc(message: ChatRow) {
  const key = String(message.media_url || message.media_id || '').trim();
  if (!key) return '';
  return key.startsWith('http') ? key : buildApiUrl(`/api/whatsapp/media/${key}`);
}

function whatsAppMediaFileType(message: ChatRow) {
  if (message.media_mime_type) return message.media_mime_type;
  const name = String(message.media_filename || '').toLowerCase();
  if (name.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (name.endsWith('.pdf') || message.message_type === 'document') return 'application/pdf';
  if (message.message_type === 'image') return 'image/jpeg';
  if (message.message_type === 'video') return 'video/mp4';
  if (message.message_type === 'audio' || message.voice_note) return 'audio/mpeg';
  return '';
}

function whatsAppMediaViewerName(message: ChatRow) {
  if (message.media_filename) return message.media_filename;
  if (message.caption) return message.caption;
  if (message.message_type === 'image') return 'Photo';
  if (message.message_type === 'video') return 'Video';
  if (message.message_type === 'audio' || message.voice_note) return 'Audio';
  return 'Document';
}

function isChatMediaMessage(message: ChatRow) {
  if (!whatsAppMediaSrc(message)) return false;
  const type = String(message.message_type || '');
  return type === 'image' || type === 'video' || type === 'document' || type === 'audio' || Boolean(message.voice_note);
}

function placeholderKind(message: string | null | undefined) {
  const match = String(message || '').trim().match(/^\[WhatsApp message type: ([^\]]+)\]$/);
  return match?.[1] || '';
}

function isLeadInactive(status: string | number | null | undefined, legacy: boolean) {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'inactive' || value === 'unactivated') return true;
  return legacy && value === '10';
}

function unnamedNumberIcon(size: 'sm' | 'md') {
  return <UserIcon className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />;
}

function chatMessagePreview(message: ChatRow | null | undefined) {
  if (!message) return 'No messages yet';
  const kind = placeholderKind(message.message);
  const mediaSrc = whatsAppMediaSrc(message);
  if (message.message_type === 'image' || kind === 'image') return message.caption || 'Photo';
  if (message.message_type === 'audio' || message.voice_note || kind === 'audio') {
    return message.voice_note ? 'Voice message' : 'Audio';
  }
  if (message.message_type === 'video' || kind === 'video') return message.caption || 'Video';
  if (message.message_type === 'document' || kind === 'document') {
    return message.media_filename || message.message || 'Document';
  }
  if (kind === 'media_placeholder' || message.message === 'Media') return mediaSrc ? 'Media' : 'Media';
  if (kind === 'edit' || message.message === 'Edited message') return 'Edited message';
  if (kind === 'errors' || message.message === 'Media unavailable') return 'Media unavailable';
  return message.message || message.message_type || 'No messages yet';
}

function formatEmployeeLineNumber(phone: string | null | undefined) {
  const raw = String(phone || '').trim();
  if (/[\s-]/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 12 && digits.startsWith('972')) {
    return `+972 ${digits.slice(3, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
  }
  return formatWhatsAppNumber(raw);
}

function whatsAppDisplayName(messages: ChatRow[], phone: string) {
  const digits = phone.replace(/\D/g, '');
  for (const row of messages) {
    if (row.direction !== 'in') continue;
    const name = String(row.sender_name || '').trim();
    if (!name || name === phone || name.replace(/\D/g, '') === digits || /^\+?[\d\s-]+$/.test(name)) continue;
    if (name.startsWith('WhatsApp User')) continue;
    if (name === 'Unknown Client' || name === 'Unknown contact' || name === 'Unknown') continue;
    return name;
  }
  return formatWhatsAppNumber(phone) || 'Unknown contact';
}

function earliestSentAt(messages: ChatRow[]) {
  return messages.reduce((earliest, row) => {
    const sent = row.sent_at || '';
    if (!sent) return earliest;
    if (!earliest || sent < earliest) return sent;
    return earliest;
  }, '');
}

/** A new WhatsApp inquiry converted from the company WhatsApp leads page. */
function leadEnteredAsWhatsAppLead(source: string, createdAt: string, firstMessageAt: string) {
  if (source !== 'WhatsApp') return false;
  if (!createdAt || !firstMessageAt) return true;
  return new Date(createdAt).getTime() + 1000 >= new Date(firstMessageAt).getTime();
}

function threadEnteredAsWhatsAppLead(messages: ChatRow[], labels: PartyLabels) {
  const linked = messages.filter((row) => row.lead_id || row.legacy_id != null);
  if (!linked.length) return false;
  const firstMessageAt = earliestSentAt(messages);
  return linked.every((row) => {
    if (row.lead_id) {
      const lead = labels.leads[row.lead_id];
      if (!lead) return false;
      return leadEnteredAsWhatsAppLead(lead.source, lead.createdAt, firstMessageAt);
    }
    if (row.legacy_id != null) {
      const lead = labels.legacy[row.legacy_id];
      if (!lead) return false;
      return leadEnteredAsWhatsAppLead(lead.source, lead.createdAt, firstMessageAt);
    }
    return false;
  });
}

function collectConnections(messages: ChatRow[], labels: PartyLabels) {
  const leads: ConnectedLead[] = [];
  const contacts: ConnectedContact[] = [];
  const seenLeads = new Set<string>();
  const seenContacts = new Set<number>();

  const addContact = (contactId: number | null | undefined) => {
    if (contactId == null || seenContacts.has(contactId)) return;
    seenContacts.add(contactId);
    contacts.push({
      id: contactId,
      name: labels.contacts[contactId] || 'Contact',
      path: buildContactBridgeRoute(contactId),
    });
  };

  for (const row of messages) {
    if (row.lead_id && !seenLeads.has(`lead:${row.lead_id}`)) {
      seenLeads.add(`lead:${row.lead_id}`);
      const lead = labels.leads[row.lead_id];
        if (lead?.number) {
          leads.push({
            key: `lead:${row.lead_id}`,
            name: lead.name || lead.number,
            number: lead.number,
            path: `/clients/${encodeURIComponent(lead.number)}`,
            stage: lead.stage,
            inactive: lead.inactive,
          });
        }
      addContact(row.contact_id ?? labels.leadContactIds[row.lead_id]);
    }
    if (row.legacy_id != null && !seenLeads.has(`legacy:${row.legacy_id}`)) {
      seenLeads.add(`legacy:${row.legacy_id}`);
      const lead = labels.legacy[row.legacy_id];
      const number = lead?.number || String(row.legacy_id);
      leads.push({
        key: `legacy:${row.legacy_id}`,
        name: lead?.name || number,
        number,
        path: `/clients/${encodeURIComponent(String(row.legacy_id))}`,
        stage: lead?.stage || '',
        inactive: Boolean(lead?.inactive),
      });
      addContact(row.contact_id ?? labels.legacyContactIds[row.legacy_id]);
    }
    addContact(row.contact_id);
  }

  leads.sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  contacts.sort((a, b) => a.name.localeCompare(b.name));
  return { leads, contacts };
}

function dedupeThread(messages: ChatRow[]) {
  const seen = new Set<string>();
  const unique: ChatRow[] = [];
  for (const message of messages) {
    const key = message.whatsapp_message_id
      || `${message.sent_at || ''}|${message.direction || ''}|${message.message || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(message);
  }
  return unique;
}

function renderBubbleTextWithLinks(text: string) {
  const nodes: React.ReactNode[] = [];
  splitWhatsAppBubbleLinks(text).forEach((part, partIndex) => {
    if (part.type === 'link') {
      nodes.push(
        <a
          key={`link-${partIndex}`}
          href={part.href}
          target={part.href.startsWith('mailto:') ? undefined : '_blank'}
          rel={part.href.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
          className="break-all underline"
          dir="ltr"
          style={{ color: '#2563eb', textDecoration: 'underline' }}
          onClick={(event) => event.stopPropagation()}
        >
          {part.value}
        </a>,
      );
      return;
    }
    part.value.split('\n').forEach((line, lineIndex) => {
      if (lineIndex > 0) nodes.push(<br key={`br-${partIndex}-${lineIndex}`} />);
      if (line) nodes.push(<React.Fragment key={`text-${partIndex}-${lineIndex}`}>{line}</React.Fragment>);
    });
  });
  return nodes;
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const LIVE_CONNECT_URL = 'https://rainmakerqueen.org/my-whatsapp';

function pageRedirectUri() {
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return LIVE_CONNECT_URL;
  return `${window.location.origin}${window.location.pathname}`;
}

function isSafariBrowser() {
  const ua = navigator.userAgent || '';
  return /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/i.test(ua);
}

function openFacebookRedirect(appId: string, configId: string, mode: WhatsAppEmployeeConnectionMode) {
  const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  url.searchParams.set('client_id', appId);
  url.searchParams.set('config_id', configId);
  url.searchParams.set('redirect_uri', pageRedirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('override_default_response_type', 'true');
  url.searchParams.set('extras', JSON.stringify(metaSignupExtras(mode)));
  window.location.assign(url.toString());
}

let facebookSdkLoad: Promise<void> | null = null;

function loadFacebookSdk(appId: string) {
  if (window.FB) {
    window.FB.init({ appId, cookie: true, xfbml: false, version: 'v21.0' });
    return Promise.resolve();
  }
  if (!facebookSdkLoad) {
    facebookSdkLoad = new Promise<void>((resolve, reject) => {
      window.fbAsyncInit = () => {
        window.FB.init({ appId, cookie: true, xfbml: false, version: 'v21.0' });
        resolve();
      };
      const existing = document.querySelector<HTMLScriptElement>('script[data-facebook-sdk="true"]');
      if (existing) return;
      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.dataset.facebookSdk = 'true';
      script.onerror = () => {
        facebookSdkLoad = null;
        reject(new Error('Facebook SDK failed to load'));
      };
      document.body.appendChild(script);
    });
  }
  return facebookSdkLoad;
}

const WhatsAppCoexistencePage: React.FC<WhatsAppCoexistencePageProps> = ({ scope = 'mine' }) => {
  const whatsAppTheme = useWhatsAppTheme();
  const { isLoading: authLoading, sessionCheckComplete, userFullName, isSuperUser } = useAuthContext();
  const viewingAllAccounts = scope === 'all';
  const whatsAppLines = useWhatsAppBusinessLines();
  const [contactQuery, setContactQuery] = useState('');
  const [numbers, setNumbers] = useState<ConnectedNumber[]>([]);
  const [rows, setRows] = useState<ChatRow[]>([]);
  const [labels, setLabels] = useState<PartyLabels>({
    contacts: {},
    leads: {},
    legacy: {},
    leadContactIds: {},
    legacyContactIds: {},
  });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const stickChatToBottomRef = useRef(true);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const numbersButtonRef = useRef<HTMLButtonElement>(null);
  const [numbersMenuStyle, setNumbersMenuStyle] = useState<React.CSSProperties>({});
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [autoCreateSaving, setAutoCreateSaving] = useState(false);
  const [awaitingMeta, setAwaitingMeta] = useState(false);
  const [sdkReady, setSdkReady] = useState(() => typeof window !== 'undefined' && Boolean(window.FB));
  const [sdkFailed, setSdkFailed] = useState(false);
  const [pendingFinish, setPendingFinish] = useState(false);
  const [notice, setNotice] = useState('');
  const [syncModal, setSyncModal] = useState<'hidden' | 'working' | 'error' | 'done'>('hidden');
  const [syncError, setSyncError] = useState('');
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const syncWatchStartedAt = useRef<number | null>(null);
  const syncTimedOut = useRef(false);
  const syncDismissed = useRef((() => {
    try {
      return sessionStorage.getItem(WHATSAPP_SYNC_MODAL_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  })());
  const [mediaViewer, setMediaViewer] = useState<{ docs: DocumentViewerItem[]; index: number } | null>(null);
  const [broadcastOpen, setBroadcastOpen] = useState(false);

  const numbersRef = useRef<string[]>([]);
  numbersRef.current = numbers.map((item) => item.phone_number_id);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      const headers = await authHeader();
      const response = await fetch(
        buildApiUrl(viewingAllAccounts ? '/api/whatsapp/coexistence/all' : '/api/whatsapp/coexistence/mine'),
        { headers },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(body.error || (viewingAllAccounts ? 'Could not load WhatsApp numbers.' : 'Could not load your WhatsApp numbers.'));
        if (!opts?.silent) {
          setNumbers([]);
          setPendingFinish(false);
          setRows([]);
        }
        return;
      }
      const list = ((body.numbers || []) as ConnectedNumber[]).filter((item) => item.status !== 'pending' && !String(item.phone_number_id || '').startsWith('pending:'));
      const pending = viewingAllAccounts
        ? false
        : ((body.numbers || []) as ConnectedNumber[]).some((item) => item.status === 'pending' || String(item.phone_number_id || '').startsWith('pending:'));
      setPendingFinish(pending);
      setNumbers(list);
      setNotice(body.error || '');
      if (list.length === 0) {
        setRows([]);
        return;
      }
      const ids = viewingAllAccounts
        ? [selectedLineId && list.some((item) => item.phone_number_id === selectedLineId)
          ? selectedLineId
          : list[0].phone_number_id]
        : list.map((item) => item.phone_number_id);
      const { rows: loadedRows, error } = await fetchCoexistenceChatRows<ChatRow>(supabase, ids);
      if (error) {
        setNotice('Could not load the chats.');
        if (!opts?.silent) setRows([]);
        return;
      }
      const displayPhones = list
        .filter((item) => ids.includes(item.phone_number_id))
        .map((item) => item.display_phone_number);
      const crmOnlyCutoffByLineId: Record<string, string> = {};
      for (const item of list) {
        if (!ids.includes(item.phone_number_id)) continue;
        const cutoff = inboxCutoffForLine(item);
        if (cutoff) crmOnlyCutoffByLineId[item.phone_number_id] = cutoff;
      }
      const chatRows = loadedRows.filter((row) => {
        if (isOwnCoexistenceLinePhone(row.phone_number, displayPhones)) return false;
        const cutoff = crmOnlyCutoffByLineId[String(row.business_phone_number_id || '')];
        return rowBelongsInCrmOnlyInbox(row.sent_at, cutoff);
      });
      setRows(chatRows);
      const leadIds = [...new Set(chatRows.map((row) => row.lead_id).filter((id): id is string => Boolean(id)))];
      const legacyIds = [...new Set(chatRows.map((row) => row.legacy_id).filter((id): id is number => id != null))];
      const [leadRows, legacyRows, newLinkRows, legacyLinkRows] = await Promise.all([
        fetchRowsInChunks(leadIds, (chunk) => supabase.from('leads').select('id, name, lead_number, source, created_at, stage, status').in('id', chunk)),
        fetchRowsInChunks(legacyIds, (chunk) => supabase.from('leads_lead').select('id, name, lead_number, stage, status').in('id', chunk)),
        fetchRowsInChunks(leadIds, (chunk) => supabase.from('lead_leadcontact').select('contact_id, newlead_id, main').in('newlead_id', chunk)),
        fetchRowsInChunks(legacyIds, (chunk) => supabase.from('lead_leadcontact').select('contact_id, lead_id, main').in('lead_id', chunk)),
      ]);
      const leadRes = { data: leadRows as Array<{ id: string; name: string | null; lead_number: string | null; source: string | null; created_at: string | null; stage: string | number | null; status: string | null }> };
      const legacyRes = { data: legacyRows as Array<{ id: number; name: string | null; lead_number: string | null; stage: string | number | null; status: string | number | null }> };
      const newLinks = { data: newLinkRows as Array<{ contact_id: number | null; newlead_id: string | null; main: boolean | null }> };
      const legacyLinks = { data: legacyLinkRows as Array<{ contact_id: number | null; lead_id: number | null; main: boolean | null }> };
      const leadContactIds: Record<string, number> = {};
      for (const link of newLinks.data || []) {
        if (link.contact_id == null || !link.newlead_id) continue;
        const leadId = String(link.newlead_id);
        if (link.main || leadContactIds[leadId] == null) leadContactIds[leadId] = Number(link.contact_id);
      }
      const legacyContactIds: Record<number, number> = {};
      for (const link of legacyLinks.data || []) {
        if (link.contact_id == null || link.lead_id == null) continue;
        const leadId = Number(link.lead_id);
        if (link.main || legacyContactIds[leadId] == null) legacyContactIds[leadId] = Number(link.contact_id);
      }
      const contactIds = [...new Set([
        ...chatRows.map((row) => row.contact_id).filter((id): id is number => id != null),
        ...Object.values(leadContactIds),
        ...Object.values(legacyContactIds),
      ])];
      const contactRes = {
        data: await fetchRowsInChunks(contactIds, (chunk) => supabase.from('leads_contact').select('id, name').in('id', chunk)) as Array<{ id: number; name: string | null }>,
      };
      const nextLabels: PartyLabels = { contacts: {}, leads: {}, legacy: {}, leadContactIds, legacyContactIds };
      for (const contact of contactRes.data || []) {
        if (contact.name) nextLabels.contacts[Number(contact.id)] = contact.name;
      }
      for (const lead of leadRes.data || []) {
        nextLabels.leads[String(lead.id)] = {
          name: lead.name || '',
          number: lead.lead_number || '',
          source: lead.source || '',
          createdAt: lead.created_at || '',
          stage: lead.stage == null ? '' : String(lead.stage),
          inactive: isLeadInactive(lead.status, false),
        };
      }
      for (const lead of legacyRes.data || []) {
        nextLabels.legacy[Number(lead.id)] = {
          name: lead.name || '',
          number: lead.lead_number || String(lead.id),
          source: '',
          createdAt: '',
          stage: lead.stage == null ? '' : String(lead.stage),
          inactive: isLeadInactive(lead.status, true),
        };
      }
      setLabels(nextLabels);
      void fetchStageNames();
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [selectedLineId, viewingAllAccounts]);

  useEffect(() => {
    if (!sessionCheckComplete || authLoading) return;
    if (viewingAllAccounts && !isSuperUser) return;
    void load();
  }, [authLoading, isSuperUser, load, sessionCheckComplete, viewingAllAccounts]);

  useRealtimeRefresh({
    channelName: viewingAllAccounts ? 'waba-accounts-messages' : 'my-whatsapp-messages',
    enabled: sessionCheckComplete && !authLoading,
    debounceMs: 300,
    tables: [
      {
        table: 'whatsapp_messages',
        match: (payload) => {
          const row = (payload.new || payload.old) as { business_phone_number_id?: string | null } | null;
          const phoneNumberId = String(row?.business_phone_number_id || '').trim();
          return Boolean(phoneNumberId && numbersRef.current.includes(phoneNumberId));
        },
      },
    ],
    onChange: () => load({ silent: true }),
  });

  useEffect(() => {
    if (viewingAllAccounts || !META_APP_ID || isSafariBrowser()) return;
    let cancelled = false;
    void loadFacebookSdk(META_APP_ID)
      .then(() => {
        if (!cancelled) {
          setSdkReady(true);
          setSdkFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setSdkFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [viewingAllAccounts]);

  const crmOnlyLineIds = useMemo(
    () => new Set(cloudApiLineIdsFromNumbers(numbers)),
    [numbers],
  );

  const threads = useMemo(() => {
    const map = new Map<string, ChatRow[]>();
    for (const row of rows) {
      const key = threadKey(row);
      const list = map.get(key) || [];
      list.push(row);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .filter(([, bundled]) => {
        const linkedLeadCount = bundled.filter((row) => row.lead_id || row.legacy_id != null).length;
        const lineId = bundled[0]?.business_phone_number_id || '';
        const number = numbers.find((item) => item.phone_number_id === lineId);
        return !shouldHideCoexistenceThreadAsWhatsAppLead(
          linkedLeadCount,
          threadEnteredAsWhatsAppLead(bundled, labels),
          {
            testLine: isWhatsAppTestLine({
              phone_number_id: lineId,
              display_phone_number: number?.display_phone_number,
              status: number?.status,
            }),
            messages: bundled,
          },
        );
      })
      .map(([key, bundled]) => {
        const messages = dedupeThread(bundled);
        const connections = collectConnections(bundled, labels);
        const primaryLead = connections.leads[0];
        const sample = messages.find((row) => row.lead_id || row.legacy_id != null) || messages.find((row) => row.contact_id != null) || messages[0];
        const contactId = sample?.contact_id
          ?? (sample?.lead_id ? labels.leadContactIds[sample.lead_id] : null)
          ?? (sample?.legacy_id != null ? labels.legacyContactIds[sample.legacy_id] : null)
          ?? connections.contacts[0]?.id
          ?? null;
        const phone = sample?.phone_number || '';
        const title = whatsAppDisplayName(messages, phone);
        const leadId = sample?.legacy_id != null
          ? `legacy_${sample.legacy_id}`
          : (sample?.lead_id || null);
        return {
          key,
          title,
          detail: formatWhatsAppNumber(phone),
          phone,
          leadId,
          leadNumber: primaryLead?.number || '',
          leadPath: primaryLead?.path || null,
          contactId,
          connectedLeads: connections.leads,
          connectedContacts: connections.contacts,
          lineId: sample?.business_phone_number_id || '',
          latest: messages[0],
          messages: [...messages].reverse(),
          unreadCount: crmOnlyLineIds.has(sample?.business_phone_number_id || '')
            ? unreadIncomingWhatsAppCount(messages)
            : 0,
        };
      })
      .sort((a, b) => String(b.latest?.sent_at || '').localeCompare(String(a.latest?.sent_at || '')));
  }, [crmOnlyLineIds, labels, numbers, rows]);

  useEffect(() => {
    if (!numbers.length) {
      setSelectedLineId(null);
      return;
    }
    setSelectedLineId((current) => (
      current && numbers.some((item) => item.phone_number_id === current)
        ? current
        : numbers[0].phone_number_id
    ));
  }, [numbers]);

  const lineThreads = useMemo(() => {
    if (!selectedLineId) return threads;
    return threads.filter((thread) => thread.lineId === selectedLineId);
  }, [selectedLineId, threads]);

  const visibleThreads = useMemo(() => {
    const query = contactQuery.trim().toLowerCase();
    if (!query) return lineThreads;
    const queryDigits = query.replace(/\D/g, '');
    return lineThreads.filter((thread) => {
      const leadText = thread.connectedLeads.map((lead) => `${lead.name} ${lead.number}`).join(' ');
      const contactText = thread.connectedContacts.map((contact) => contact.name).join(' ');
      const text = `${thread.title} ${thread.detail} ${thread.leadNumber} ${leadText} ${contactText}`.toLowerCase();
      if (text.includes(query)) return true;
      if (!queryDigits) return false;
      const digits = `${thread.detail} ${thread.leadNumber} ${thread.connectedLeads.map((lead) => lead.number).join(' ')}`.replace(/\D/g, '');
      return digits.includes(queryDigits);
    });
  }, [contactQuery, lineThreads]);

  const openThread = useCallback((key: string) => {
    setBroadcastOpen(false);
    setSelectedKey(key);
    const thread = threads.find((item) => item.key === key);
    if (!thread || !crmOnlyLineIds.has(thread.lineId)) return;
    const ids = unreadIncomingWhatsAppIds(thread.messages);
    if (!ids.length) return;
    setRows((prev) => markLocalMessagesRead(prev, ids));
    void markWhatsAppMessagesRead(supabase, ids)
      .then(() => notifyMyWhatsAppUnreadChanged())
      .catch(() => {
        void load({ silent: true });
      });
  }, [crmOnlyLineIds, load, threads]);

  const selected = lineThreads.find((thread) => thread.key === selectedKey) || lineThreads[0] || null;
  const selectedNumber = numbers.find((item) => item.phone_number_id === selectedLineId) || numbers[0] || null;
  const selectedLatestId = selected?.latest?.id ?? null;
  const selectedMessageCount = selected?.messages.length ?? 0;

  const scrollChatToBottom = useCallback(() => {
    const el = chatMessagesRef.current;
    if (!el) return;
    const apply = () => {
      if (el.scrollHeight <= el.clientHeight + 8) {
        el.scrollTop = 0;
        return;
      }
      el.scrollTop = el.scrollHeight;
    };
    apply();
    requestAnimationFrame(apply);
  }, []);

  const handleChatMessagesScroll = useCallback(() => {
    const el = chatMessagesRef.current;
    if (!el) return;
    stickChatToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  useLayoutEffect(() => {
    stickChatToBottomRef.current = true;
    scrollChatToBottom();
  }, [selected?.key, scrollChatToBottom]);

  useLayoutEffect(() => {
    if (!stickChatToBottomRef.current) return;
    scrollChatToBottom();
  }, [selectedLatestId, selectedMessageCount, scrollChatToBottom]);

  useEffect(() => {
    setNumbersOpen(false);
    setBroadcastOpen(false);
  }, [selectedLineId]);

  useEffect(() => {
    setNumbersOpen(false);
  }, [selected?.key]);
  const returnHandled = useRef(false);
  const pendingAutoFinishStarted = useRef(false);
  const returnedFromMeta = useRef(false);
  const metaFlowActive = useRef(false);

  const finishConnectSaved = useCallback(async (opts?: { quiet?: boolean }) => {
    setAwaitingMeta(false);
    metaFlowActive.current = false;
    setConnecting(true);
    setSyncModal('working');
    setSyncError('');
    syncWatchStartedAt.current = Date.now();
    syncTimedOut.current = false;
    syncDismissed.current = false;
    try {
      sessionStorage.removeItem(WHATSAPP_SYNC_MODAL_DISMISS_KEY);
    } catch {
      /* ignore */
    }
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/finish'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = body.error || 'Could not finish this WhatsApp connection.';
        if (!opts?.quiet || !body.pending) {
          setNotice(message);
          toast.error(message);
          setSyncError(message);
          setSyncModal('error');
        }
        await load();
        return body.pending ? 'pending' : 'error';
      }
      toast.success(body.displayPhone ? `Connected ${body.displayPhone}` : 'WhatsApp number connected');
      toast('Keep the WhatsApp Business app open while the chats sync.');
      setNotice('');
      await load();
      return 'connected';
    } catch (err: any) {
      const message = err?.message || 'Could not finish this WhatsApp connection.';
      setNotice(message);
      toast.error(message);
      setSyncError(message);
      setSyncModal('error');
      return 'error';
    } finally {
      setConnecting(false);
    }
  }, [load]);

  const finishPendingAutomatically = useCallback(async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const result = await finishConnectSaved({ quiet: attempt < 5 });
      if (result !== 'pending') return result;
      await new Promise((resolve) => window.setTimeout(resolve, 2500));
    }
    const message = 'Meta connected the number. The CRM is still waiting for the phone details.';
    setNotice(message);
    setSyncError(message);
    setSyncModal('error');
    return 'pending';
  }, [finishConnectSaved]);

  const finishConnect = useCallback(async (
    code: string,
    signup: SignupInfo,
    redirectUri = '',
    connectionMode: WhatsAppEmployeeConnectionMode = readStoredConnectionModeChoice(),
  ) => {
    setAwaitingMeta(false);
    metaFlowActive.current = false;
    setConnecting(true);
    setSyncModal('working');
    setSyncError('');
    syncWatchStartedAt.current = Date.now();
    syncTimedOut.current = false;
    syncDismissed.current = false;
    try {
      sessionStorage.removeItem(WHATSAPP_SYNC_MODAL_DISMISS_KEY);
    } catch {
      /* ignore */
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120000);
    try {
      const headers = await authHeader();
      if (!headers.Authorization) {
        try { sessionStorage.setItem('wa_oauth_code', code); } catch { /* ignore */ }
        returnHandled.current = false;
        throw new Error('Sign in again, then finish the WhatsApp connection.');
      }
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/connect'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          code,
          phoneNumberId: signup.phone_number_id || '',
          wabaId: signup.waba_id || '',
          businessId: signup.business_id || '',
          redirectUri,
          connectionMode,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) {
        try { sessionStorage.setItem('wa_oauth_code', code); } catch { /* ignore */ }
        returnHandled.current = false;
      } else {
        try { sessionStorage.removeItem('wa_oauth_code'); } catch { /* ignore */ }
      }
      if (response.status === 409 && body.pending) {
        pendingAutoFinishStarted.current = true;
        await finishPendingAutomatically();
        return;
      }
      if (!response.ok) {
        const message = body.error || 'Could not connect this number.';
        setNotice(message);
        toast.error(message);
        setSyncError(message);
        setSyncModal('error');
        await load();
        return;
      }
      clearStoredConnectionModeChoice();
      if (body.warning) toast(body.warning);
      else toast.success(body.displayPhone ? `Connected ${body.displayPhone}` : 'WhatsApp number connected');
      if (body.connectionMode === 'cloud_api') {
        toast('This number is CRM-only. Send and receive here — not on the phone app.');
        setSyncModal('done');
      } else {
        toast('Keep the WhatsApp Business app open while the chats sync.');
      }
      setNotice('');
      await load();
    } catch (err: any) {
      const message = err?.name === 'AbortError'
        ? 'The CRM took too long to save this WhatsApp connection. Reloading will finish it automatically if Meta already connected the number.'
        : (err?.message || 'Could not connect this number.');
      setNotice(message);
      toast.error(message);
      setSyncError(message);
      setSyncModal('error');
      await load();
      if (err?.name === 'AbortError') await finishPendingAutomatically();
    } finally {
      window.clearTimeout(timer);
      setConnecting(false);
    }
  }, [finishPendingAutomatically, load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const facebookError = params.get('error_description') || params.get('error');
    if (code) {
      returnedFromMeta.current = true;
      try { sessionStorage.setItem('wa_oauth_code', code); } catch { /* ignore */ }
    }
    if (facebookError) {
      toast.error(facebookError);
    }
    if (code || facebookError) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!sessionCheckComplete || authLoading) return;
    if (returnHandled.current) return;
    let code = '';
    try { code = sessionStorage.getItem('wa_oauth_code') || ''; } catch { code = ''; }
    if (!code) return;
    returnHandled.current = true;
    returnedFromMeta.current = true;
    let saved: SignupInfo = {};
    try {
      saved = JSON.parse(sessionStorage.getItem('wa_signup_info') || '{}') as SignupInfo;
    } catch {
      saved = {};
    }
    void finishConnect(code, saved, pageRedirectUri());
  }, [authLoading, finishConnect, sessionCheckComplete]);

  useEffect(() => {
    if (!pendingFinish) {
      pendingAutoFinishStarted.current = false;
      return;
    }
    if (connecting || awaitingMeta || pendingAutoFinishStarted.current) return;
    if (!returnedFromMeta.current) return;
    pendingAutoFinishStarted.current = true;
    void finishPendingAutomatically();
  }, [awaitingMeta, connecting, finishPendingAutomatically, pendingFinish]);

  useEffect(() => {
    const watching = syncModal === 'working'
      || connecting
      || (pendingFinish && returnedFromMeta.current)
      || numbers.some((item) => historySyncKind(item.history_sync_status) === 'syncing');
    if (!watching) return undefined;
    const timer = window.setInterval(() => {
      void load({ silent: true });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [awaitingMeta, connecting, load, numbers, pendingFinish, syncModal]);



  useEffect(() => {
    if (awaitingMeta) return;
    if (syncDismissed.current && syncModal !== 'working') return;
    if (connecting || (pendingFinish && returnedFromMeta.current && syncModal === 'working')) {
      if (syncDismissed.current) return;
      if (syncModal !== 'error') setSyncModal('working');
      setSyncProgress(pendingFinish ? 'Saving the number' : 'Connecting');
      if (!syncWatchStartedAt.current) syncWatchStartedAt.current = Date.now();
      return;
    }

    const failed = numbers.find((item) => historySyncKind(item.history_sync_status) === 'failed');
    if (
      failed
      && !syncDismissed.current
      && syncModal !== 'error'
      && syncModal !== 'done'
      && (syncModal === 'working' || connectedRecently(failed.connected_at, 24 * 60 * 60 * 1000))
    ) {
      setSyncError(historySyncFailureReason(failed.history_sync_status));
      setSyncModal('error');
      return;
    }

    const syncing = numbers.find((item) => historySyncKind(item.history_sync_status) === 'syncing');
    if (
      syncing
      && !syncTimedOut.current
      && !syncDismissed.current
      && (syncModal === 'working' || connectedRecently(syncing.connected_at, 30 * 60 * 1000))
    ) {
      const status = String(syncing.history_sync_status || 'syncing');
      setSyncProgress(status.toLowerCase().startsWith('syncing') ? status.replace(/^syncing/i, 'Syncing') : 'Syncing chats');
      if (syncModal !== 'error') setSyncModal('working');
      const startedAt = syncModalStartedAt(syncing.connected_at, syncWatchStartedAt.current);
      syncWatchStartedAt.current = startedAt;
      if (syncModalTimedOut(startedAt)) {
        syncTimedOut.current = true;
        if (rows.length > 0 || numbers.length > 0) {
          setSyncModal('done');
        } else {
          setSyncError('The chat sync is taking too long and no chats have arrived yet.');
          setSyncModal('error');
        }
      }
      return;
    }

    if (syncModal === 'working' && numbers.length > 0) {
      setSyncModal('done');
    }
  }, [awaitingMeta, connecting, numbers, pendingFinish, rows.length, syncModal]);

  useEffect(() => {
    if (syncModal !== 'working' || syncDismissed.current) return undefined;
    const syncing = numbers.find((item) => historySyncKind(item.history_sync_status) === 'syncing');
    const startedAt = syncModalStartedAt(syncing?.connected_at, syncWatchStartedAt.current);
    syncWatchStartedAt.current = startedAt;
    const remaining = Math.max(0, WHATSAPP_SYNC_MODAL_MAX_MS - (Date.now() - startedAt));
    const timer = window.setTimeout(() => {
      if (syncDismissed.current) return;
      syncTimedOut.current = true;
      if (rows.length > 0 || numbers.length > 0) {
        setSyncModal('done');
      } else {
        setSyncError('The chat sync is taking too long. You can close this window and keep using the connected number.');
        setSyncModal('error');
      }
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [numbers, rows.length, syncModal]);

  useEffect(() => {
    if (syncModal !== 'done') return undefined;
    const timer = window.setTimeout(() => setSyncModal('hidden'), 1400);
    return () => window.clearTimeout(timer);
  }, [syncModal]);

  const setAutoCreateLeads = async (enabled: boolean) => {
    if (!selectedNumber?.phone_number_id || autoCreateSaving) return;
    const phoneNumberId = selectedNumber.phone_number_id;
    setAutoCreateSaving(true);
    setNumbers((prev) => prev.map((item) => (
      item.phone_number_id === phoneNumberId ? { ...item, auto_create_leads: enabled } : item
    )));
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/auto-create-leads'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone_number_id: phoneNumberId, enabled }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.error || 'Could not save the auto-create lead setting.');
      }
      if (enabled) {
        toast.success('Auto-create is on. Chats with no CRM lead will get a lead.');
        void load({ silent: true });
      } else {
        toast.success('Auto-create is off for this number.');
      }
    } catch (err: any) {
      setNumbers((prev) => prev.map((item) => (
        item.phone_number_id === phoneNumberId ? { ...item, auto_create_leads: !enabled } : item
      )));
      toast.error(err?.message || 'Could not save the auto-create lead setting.');
    } finally {
      setAutoCreateSaving(false);
    }
  };

  const connect = (connectionMode: WhatsAppEmployeeConnectionMode) => {
    const configId = metaConfigIdForConnectionMode(connectionMode, META_CONFIG_ID, META_CONFIG_ID_CRM_ONLY);
    if (!META_APP_ID || !configId) {
      const missing = connectionMode === 'cloud_api' && !META_CONFIG_ID_CRM_ONLY
        ? 'Set VITE_META_WHATSAPP_CONFIG_ID_CRM_ONLY for CRM-only numbers (or use the same config if Meta allows it).'
        : 'Set VITE_META_APP_ID and VITE_META_WHATSAPP_CONFIG_ID, then reload.';
      toast.error(missing);
      return;
    }
    if (metaFlowActive.current || connecting || awaitingMeta) return;
    persistConnectionModeChoice(connectionMode);

    const safari = isSafariBrowser();
    if (safari || (sdkFailed && !window.FB)) {
      openFacebookRedirect(META_APP_ID, configId, connectionMode);
      return;
    }
    if (!window.FB) {
      toast('Meta is still loading. Click Connect again in a moment.');
      void loadFacebookSdk(META_APP_ID)
        .then(() => {
          setSdkReady(true);
          setSdkFailed(false);
        })
        .catch(() => setSdkFailed(true));
      return;
    }

    metaFlowActive.current = true;
    setAwaitingMeta(true);
    setConnecting(false);
    setSyncModal('hidden');
    setSyncError('');
    setNotice('');
    const signup: SignupInfo = {};
    const onMessage = (event: MessageEvent) => {
      readSignupPayload(event, signup);
    };
    window.addEventListener('message', onMessage);

    const stopWaitingForMeta = (message?: string) => {
      window.removeEventListener('message', onMessage);
      metaFlowActive.current = false;
      setAwaitingMeta(false);
      setConnecting(false);
      if (message) toast.error(message);
    };

    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      stopWaitingForMeta('The WhatsApp connection window did not finish. Click Connect and complete the Meta form.');
    }, 15 * 60 * 1000);

    window.FB.login((response: any) => {
      window.clearTimeout(timeout);
      if (settled) return;
      const code = String(response?.authResponse?.code || '');
      void (async () => {
        try {
          const waitUntil = Date.now() + (code ? 60000 : 3000);
          while (Date.now() < waitUntil) {
            if (signup.cancelled && !signup.finished) break;
            if (code && metaSignupReadyToSave(code, signup)) break;
            if (!code && (signup.finished || signup.cancelled)) break;
            await new Promise((resolve) => window.setTimeout(resolve, 250));
          }
          if (settled) return;
          settled = true;
          try {
            sessionStorage.setItem('wa_signup_info', JSON.stringify(signup));
          } catch {
            /* ignore */
          }
          if (signup.cancelled && !signup.waba_id && !signup.phone_number_id) {
            stopWaitingForMeta('The WhatsApp connection was cancelled.');
            return;
          }
          if (!code) {
            stopWaitingForMeta('The WhatsApp connection window was closed.');
            return;
          }
          window.removeEventListener('message', onMessage);
          await finishConnect(code, signup, '', connectionMode);
        } catch (err: any) {
          if (!settled) settled = true;
          stopWaitingForMeta(err?.message || 'Could not finish the Meta connection.');
        }
      })();
    }, {
      config_id: configId,
      response_type: 'code',
      override_default_response_type: true,
      extras: metaSignupExtras(connectionMode),
    });
  };

  const closeSyncModal = useCallback(() => {
    syncDismissed.current = true;
    syncTimedOut.current = true;
    setSyncModal('hidden');
    try {
      sessionStorage.setItem(WHATSAPP_SYNC_MODAL_DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  }, []);

  const retryWhatsAppSync = () => {
    setSyncError('');
    setSyncProgress(null);
    setSyncModal('working');
    syncWatchStartedAt.current = Date.now();
    syncTimedOut.current = false;
    syncDismissed.current = false;
    try {
      sessionStorage.removeItem(WHATSAPP_SYNC_MODAL_DISMISS_KEY);
    } catch {
      /* ignore */
    }
    pendingAutoFinishStarted.current = false;
    if (pendingFinish) {
      void finishPendingAutomatically();
      return;
    }
    connect(readStoredConnectionModeChoice());
  };

  const syncModalNode = (
    <WhatsAppSyncModal
      open={syncModal !== 'hidden'}
      mode={syncModal === 'hidden' ? 'working' : syncModal}
      progressLabel={syncProgress}
      error={syncError || notice || 'The WhatsApp chat sync did not finish.'}
      onTryAgain={retryWhatsAppSync}
      onClose={closeSyncModal}
    />
  );

  if (viewingAllAccounts && sessionCheckComplete && !authLoading && !isSuperUser) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4">
        <p className="text-sm text-gray-600">Superuser access is required to see every WABA account.</p>
      </div>
    );
  }

  if (!sessionCheckComplete || authLoading || (loading && numbers.length === 0) || (viewingAllAccounts && !isSuperUser)) {
    return (
      <>
        <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center">
          <span className="loading loading-spinner loading-md" />
        </div>
        {syncModalNode}
      </>
    );
  }

  if (numbers.length === 0) {
    return (
      <>
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-3xl border border-base-200 bg-white px-8 py-8 text-center shadow-[0_20px_50px_-24px_rgba(15,23,42,0.35)]">
          <div className="mx-auto mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#25D366] text-white">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden="true">
              <path d="M12.04 2C6.58 2 2.15 6.4 2.15 11.83c0 1.74.46 3.44 1.34 4.94L2 22l5.39-1.41a10 10 0 0 0 4.65 1.12h.01c5.46 0 9.89-4.4 9.89-9.83C21.94 6.4 17.5 2 12.04 2zm5.76 14.05c-.24.68-1.4 1.25-1.94 1.33-.5.07-1.12.1-1.81-.11-.41-.13-.95-.31-1.64-.6-2.88-1.25-4.76-4.15-4.9-4.35-.14-.19-1.17-1.55-1.17-2.96s.74-2.1 1-2.39c.26-.28.57-.35.76-.35h.55c.17 0 .41-.07.64.49.24.58.82 2 .89 2.15.07.14.12.31.02.5-.1.19-.14.31-.28.48-.14.17-.3.37-.42.5-.14.14-.28.29-.12.56.16.26.7 1.15 1.5 1.86 1.03.92 1.9 1.2 2.17 1.34.26.14.42.12.57-.07.16-.19.66-.77.84-1.03.17-.26.35-.22.58-.13.24.1 1.5.71 1.76.84.26.12.43.19.49.29.07.1.07.61-.17 1.29z" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">{viewingAllAccounts ? 'WABA accounts' : 'My WhatsApp'}</h1>
          <p className="mt-1 text-sm text-base-content/60">
            {viewingAllAccounts
              ? 'No employee WhatsApp numbers are connected yet.'
              : pendingFinish
                ? 'Meta already connected this number. Saving it in the CRM now.'
                : 'Connect your WhatsApp number to see the chats.'}
          </p>
          {notice && <p className="mt-4 text-sm text-rose-600">{notice}</p>}
          {viewingAllAccounts ? null : pendingFinish ? (
            <button type="button" className="btn btn-primary mt-6 w-full" onClick={() => void finishConnectSaved()} disabled={connecting}>
              {connecting ? 'Finishing…' : 'Finish connection'}
            </button>
          ) : (
            <div className="mt-6 flex w-full flex-col gap-2">
              <button
                type="button"
                className="btn btn-primary w-full"
                onClick={() => void connect('coexistence')}
                disabled={connecting || awaitingMeta || (!isSafariBrowser() && Boolean(META_APP_ID) && !sdkReady && !sdkFailed)}
              >
                {awaitingMeta ? 'Finish in the Meta window…' : connecting ? 'Connecting…' : (!isSafariBrowser() && Boolean(META_APP_ID) && !sdkReady && !sdkFailed) ? 'Loading Meta…' : 'Connect with WhatsApp Business app'}
              </button>
              <button
                type="button"
                className="btn btn-outline w-full"
                onClick={() => void connect('cloud_api')}
                disabled={connecting || awaitingMeta || (!isSafariBrowser() && Boolean(META_APP_ID) && !sdkReady && !sdkFailed)}
              >
                Connect for CRM only (no phone app)
              </button>
              <p className="text-xs text-base-content/55 leading-snug">
                CRM only: new or existing WABA numbers used only in this CRM. Messages do not sync with the WhatsApp app on your phone.
              </p>
            </div>
          )}
        </div>
      </div>
      {syncModalNode}
      </>
    );
  }

  const headerLineId = selected?.lineId || selectedNumber?.phone_number_id || null;
  const selectedLine = whatsAppLines.find((item) => item.phoneNumberId === headerLineId);
  const headerLineDisplay = formatEmployeeLineNumber(selectedLine?.display || selectedNumber?.display_phone_number)
    || selectedLine?.display
    || '';
  const headerLineIsCompany = !headerLineId || headerLineId === COMPANY_WHATSAPP_LINE.phoneNumberId;
  const headerLineIsTest = Boolean(selectedLine?.test);
  const canCompose = employeeLineCanComposeInCrm(selectedNumber?.connection_mode);
  const composeLineId = selectedNumber?.phone_number_id || selected?.lineId || null;
  const composeWindow = canCompose
    ? whatsAppCustomerWindowState(
      latestIncomingOnBusinessLine(selected?.messages || [], composeLineId)?.sent_at,
    )
    : null;
  const composeLocked = Boolean(
    canCompose && businessLineWindowLocked(selected?.messages || [], composeLineId),
  );

  const openChatMedia = (message: ChatRow) => {
    const docs: DocumentViewerItem[] = [];
    let index = 0;
    for (const item of selected?.messages || []) {
      if (!isChatMediaMessage(item)) continue;
      if (item.id === message.id) index = docs.length;
      docs.push({
        id: String(item.id),
        name: whatsAppMediaViewerName(item),
        url: whatsAppMediaSrc(item),
        fileType: whatsAppMediaFileType(item),
      });
    }
    if (docs.length) setMediaViewer({ docs, index });
  };

  return (
    <div
      className={`flex h-full min-h-0 flex-col overflow-hidden md:flex-row ${WHATSAPP_CHAT_THREAD_BG_CLASS} ${whatsAppTheme.rootClass}`}
      data-theme={whatsAppTheme.isDark ? 'dark' : 'light'}
    >
      <WhatsAppThemeStyles />
      <style>{`
        .wa-chat-sheet .wa-bubble-in { background-color: #f3f4f6; }
        .wa-dark .wa-chat-sheet .wa-bubble-in { background-color: #202c33; color: #e9edef; }
      `}</style>
      <div className={`flex h-[38vh] min-h-0 w-full shrink-0 flex-col overflow-hidden border-b border-gray-200 bg-gray-100 md:h-full md:w-96 md:shrink-0 md:border-b-0 md:border-r 2xl:md:w-[28rem] ${WHATSAPP_PANEL_EDGE_CLASS}`}>
        <div className="flex-none px-4 pb-3 pt-4">
          <div className="flex items-center gap-3">
            <FaWhatsapp className="h-7 w-7 flex-shrink-0 text-green-600" />
            <h1 className="text-xl font-semibold tracking-tight text-gray-900">{viewingAllAccounts ? 'WABA accounts' : 'Contacts'}</h1>
            <div className="ml-auto flex items-center gap-1">
              {(viewingAllAccounts ? numbers.length > 0 : numbers.length > 1) && (
                <button
                  ref={numbersButtonRef}
                  type="button"
                  className={`inline-flex h-8 items-center gap-1 rounded-full border-0 bg-gray-100 px-3 text-xs font-medium text-gray-600 hover:bg-gray-200 ${viewingAllAccounts ? 'max-w-[16rem]' : 'max-w-[12.5rem]'}`}
                  aria-expanded={numbersOpen}
                  aria-haspopup="menu"
                  aria-label="Switch WhatsApp number"
                  onClick={() => {
                    const rect = numbersButtonRef.current?.getBoundingClientRect();
                    if (rect) {
                      const width = viewingAllAccounts ? 300 : 240;
                      const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
                      const top = rect.bottom + 8;
                      setNumbersMenuStyle({
                        position: 'fixed',
                        top,
                        left,
                        width,
                        maxHeight: Math.min(viewingAllAccounts ? 420 : 280, Math.max(120, window.innerHeight - top - 8)),
                        zIndex: 60,
                      });
                    }
                    setNumbersOpen((open) => !open);
                  }}
                >
                  <span className="truncate">
                    {viewingAllAccounts
                      ? wabaAccountMenuLabel(
                        selectedNumber?.employee_name,
                        selectedNumber?.display_phone_number,
                        formatEmployeeLineNumber(selectedNumber?.display_phone_number) || '',
                      )
                      : (formatEmployeeLineNumber(selectedNumber?.display_phone_number) || 'Number')}
                  </span>
                  <ChevronDownIcon className="h-3.5 w-3.5 flex-shrink-0" />
                </button>
              )}
              {canCompose && (
                <button
                  type="button"
                  className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-medium ${
                    broadcastOpen
                      ? 'bg-sky-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                  onClick={() => setBroadcastOpen((open) => !open)}
                  aria-pressed={broadcastOpen}
                  title="Send a template or 24-hour message to several contacts"
                >
                  <SparklesIcon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Automations</span>
                </button>
              )}
              {selectedNumber && (
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gray-100 px-2 py-1"
                  title={selectedNumber.auto_create_leads
                    ? 'Auto-create leads is on for this number'
                    : 'Auto-create a lead when a chat has no CRM lead'}
                >
                  <span className="hidden text-[10px] font-medium text-gray-600 sm:inline">Auto lead</span>
                  <input
                    type="checkbox"
                    className="toggle toggle-success toggle-xs"
                    checked={Boolean(selectedNumber.auto_create_leads)}
                    disabled={autoCreateSaving}
                    aria-label="Auto-create leads for chats with no CRM lead"
                    onChange={(event) => void setAutoCreateLeads(event.target.checked)}
                  />
                </label>
              )}
              {!viewingAllAccounts && (
              <div className="relative">
              <button
                type="button"
                className="btn btn-circle btn-ghost btn-sm"
                onClick={() => {
                  if (pendingFinish) {
                    void finishConnectSaved();
                    return;
                  }
                  setAddMenuOpen((open) => !open);
                }}
                disabled={connecting || awaitingMeta || (!pendingFinish && !isSafariBrowser() && Boolean(META_APP_ID) && !sdkReady && !sdkFailed)}
                aria-label={pendingFinish ? 'Finish connection' : 'Add a number'}
                title={pendingFinish ? 'Finish connection' : awaitingMeta ? 'Finish in the Meta window' : 'Add a number'}
              >
                {connecting || awaitingMeta ? <span className="loading loading-spinner loading-xs" /> : <PlusIcon className="h-5 w-5" />}
              </button>
              {addMenuOpen && !pendingFinish && (
                <div className="absolute right-0 z-50 mt-1 w-64 rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-50"
                    onClick={() => {
                      setAddMenuOpen(false);
                      void connect('coexistence');
                    }}
                  >
                    Connect with WhatsApp Business app
                  </button>
                  <button
                    type="button"
                    className="block w-full px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-50"
                    onClick={() => {
                      setAddMenuOpen(false);
                      void connect('cloud_api');
                    }}
                  >
                    Connect for CRM only (no phone app)
                  </button>
                </div>
              )}
              </div>
              )}
            </div>
          </div>
          {numbersOpen && (viewingAllAccounts ? numbers.length > 0 : numbers.length > 1) && createPortal(
            <>
              <button
                type="button"
                className="fixed inset-0 z-50 cursor-default"
                aria-label="Close number list"
                onClick={() => setNumbersOpen(false)}
              />
              <div
                role="menu"
                style={numbersMenuStyle}
                className="overflow-y-auto rounded-xl border border-gray-200 bg-white py-2 shadow-lg"
              >
                {numbers.map((item) => {
                  const active = item.phone_number_id === selectedLineId;
                  const phoneLabel = formatEmployeeLineNumber(item.display_phone_number) || item.phone_number_id;
                  const label = viewingAllAccounts
                    ? wabaAccountMenuLabel(item.employee_name, item.display_phone_number, phoneLabel)
                    : phoneLabel;
                  return (
                    <button
                      key={item.phone_number_id}
                      type="button"
                      role="menuitem"
                      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                        active ? 'bg-green-50 font-medium text-gray-900' : 'text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => {
                        setSelectedLineId(item.phone_number_id);
                        setSelectedKey(null);
                        setNumbersOpen(false);
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {employeeLineCanComposeInCrm(item.connection_mode) ? (
                        <span className="shrink-0 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                          CRM
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </>,
            document.body
          )}
          {!viewingAllAccounts && pendingFinish && (
            <button
              type="button"
              className="btn btn-primary mt-3 w-full"
              onClick={() => void finishConnectSaved()}
              disabled={connecting}
            >
              {connecting ? 'Finishing…' : 'Finish connection'}
            </button>
          )}
          {notice && numbers.length > 0 && <p className="mt-3 text-sm text-rose-600">{notice}</p>}
          <div className="relative mt-3">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={contactQuery}
              onChange={(event) => setContactQuery(event.target.value)}
              placeholder="Name, number, or lead"
              className="w-full rounded-full border border-transparent bg-white py-2.5 pl-10 pr-4 text-sm outline-none ring-0 placeholder:text-gray-500 focus:border-gray-300"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {visibleThreads.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-gray-500">
              {contactQuery.trim() ? 'No contacts match' : 'No contacts yet'}
            </div>
          ) : null}
          {visibleThreads.map((thread) => {
            const active = selected?.key === thread.key;
            const unreadCount = thread.unreadCount || 0;
            const windowLocked = crmOnlyLineIds.has(thread.lineId)
              && businessLineWindowLocked(thread.messages, thread.lineId);
            return (
              <div key={thread.key} className="border-b border-gray-200">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => openThread(thread.key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openThread(thread.key);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 border-l-4 px-4 py-3 text-left transition-colors ${
                    active ? 'border-green-500 bg-green-50' : 'border-transparent hover:bg-gray-50'
                  }`}
                >
                  <div className="relative flex-shrink-0">
                    <WhatsAppAvatar
                      name={titleIsPhoneNumber(thread.title, thread.detail) ? '' : thread.title}
                      icon={titleIsPhoneNumber(thread.title, thread.detail) ? unnamedNumberIcon('md') : undefined}
                      colorSeed={thread.detail || thread.key}
                      size="md"
                    />
                    {windowLocked ? (
                      <div className="absolute -bottom-0.5 -right-0.5 rounded-full bg-red-500 p-1">
                        <LockClosedIcon className="h-3 w-3 text-white" />
                      </div>
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`truncate ${unreadCount > 0 ? 'font-semibold text-gray-900' : 'font-medium text-gray-900'}`}>{thread.title}</span>
                      <span className="ml-auto flex flex-none items-center gap-1.5">
                        {unreadCount > 0 ? (
                          <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-green-100 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-green-700">
                            {unreadCount > 99 ? '99+' : unreadCount}
                          </span>
                        ) : null}
                        <span className="whitespace-nowrap rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-medium leading-none text-gray-600">
                          {formatWhen(thread.latest?.sent_at || null)}
                        </span>
                      </span>
                    </div>
                    {thread.detail && !titleIsPhoneNumber(thread.title, thread.detail) ? (
                      <div className="truncate text-[11px] leading-4 text-gray-500">{thread.detail}</div>
                    ) : null}
                    <div
                      className={`line-clamp-2 text-xs ${unreadCount > 0 ? 'font-medium text-gray-800' : 'text-gray-500'}`}
                      dir={whatsAppComposerDir(chatMessagePreview(thread.latest))}
                      style={{ textAlign: whatsAppComposerDir(chatMessagePreview(thread.latest)) === 'rtl' ? 'right' : 'left' }}
                    >
                      {chatMessagePreview(thread.latest)}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${WHATSAPP_CHAT_THREAD_BG_CLASS} p-3 xl:p-4`}>
        {broadcastOpen && canCompose ? (
          <WhatsAppCrmBroadcastPanel
            threads={lineThreads}
            businessPhoneNumberId={selectedNumber?.phone_number_id || composeLineId || ''}
            senderName={String(userFullName || '').trim() || 'You'}
            onClose={() => setBroadcastOpen(false)}
            onSent={() => void load({ silent: true })}
          />
        ) : (
        <div className="wa-chat-sheet relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className={`absolute inset-x-0 top-0 z-40 flex items-center justify-between overflow-visible rounded-t-2xl px-3 py-1.5 ${WHATSAPP_CHAT_HEADER_GLASS_CLASS}`}>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FaWhatsapp className="h-5 w-5 flex-shrink-0 text-green-600" />
              {selected && (
                <div className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate text-sm font-semibold text-gray-900">{selected.title}</span>
                  {selected.detail && !titleIsPhoneNumber(selected.title, selected.detail) ? (
                    <span className="truncate text-xs text-gray-500">{selected.detail}</span>
                  ) : null}
                </div>
              )}
              {selected ? (
                <div className="relative ml-2 shrink-0">
                  <WhatsAppConnectedMenu
                    leads={selected.connectedLeads}
                    contacts={selected.connectedContacts}
                    conversationKey={selected.key}
                  />
                </div>
              ) : null}
            </div>
            <div className="ml-2 flex shrink-0 items-center gap-2">
              {headerLineDisplay ? (
                <span
                  className="inline-flex max-w-[14rem] items-center gap-1.5 text-xs text-gray-500"
                  title={headerLineDisplay}
                >
                  <span className="truncate">{headerLineDisplay}</span>
                  {headerLineIsTest ? (
                    <span className="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                      Test
                    </span>
                  ) : canCompose ? (
                    <span className="shrink-0 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                      CRM
                    </span>
                  ) : !headerLineIsCompany ? (
                    <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                      WABA
                    </span>
                  ) : null}
                </span>
              ) : null}
              {canCompose && composeWindow ? (
                <WhatsAppCrmWindowChip
                  locked={composeLocked}
                  label={composeWindow.label}
                />
              ) : null}
              <WhatsAppThemeToggle
                isDark={whatsAppTheme.isDark}
                onToggle={whatsAppTheme.toggle}
                className="flex-shrink-0 scale-90"
              />
            </div>
          </div>
          <div
            ref={chatMessagesRef}
            onScroll={handleChatMessagesScroll}
            className="scrollbar-hide flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-4"
            style={{ paddingTop: 52 }}
          >
            <div className="flex flex-col space-y-6">
            {(selected?.messages || []).map((message, index, list) => {
              const mine = message.direction === 'out';
              const previous = list[index - 1];
              const showDate = index === 0 || (
                message.sent_at && previous?.sent_at
                && new Date(message.sent_at).toDateString() !== new Date(previous.sent_at).toDateString()
              );
              const lineId = resolveWhatsAppLineIdForMessage(
                message,
                selected?.lineId || headerLineId,
              );
              const line = whatsAppLineForMessage(lineId, whatsAppLines);
              const employeeName = whatsAppLineEmployeeName(line)
                || (!isGenericWhatsAppBusinessSender(message.sender_name) ? String(message.sender_name || '').trim() : '')
                || String(userFullName || '').trim();
              const speaker = mine
                ? (employeeName || 'You')
                : (selected?.title || message.sender_name || 'Unknown');
              const showSentWaba = mine && isWabaWhatsAppLine(line);
              const mediaSrc = whatsAppMediaSrc(message);
              const preview = preserveWhatsAppLineBreaks(chatMessagePreview(message));
              const unnamedSpeaker = Boolean(selected && titleIsPhoneNumber(selected.title, selected.detail));
              return (
                <React.Fragment key={message.id}>
                  {showDate && (
                    <div className="my-4 flex w-full justify-center">
                      <div className="rounded-full border border-gray-300 bg-gray-200 px-3 py-1.5 text-sm font-medium text-gray-900">
                        {formatDateSeparator(message.sent_at)}
                      </div>
                    </div>
                  )}
                  <div className={`flex w-full min-w-0 items-end gap-4 ${mine ? 'justify-end' : 'justify-start'}`}>
                    {!mine && (
                      <WhatsAppAvatar
                        name={unnamedSpeaker ? '' : speaker}
                        icon={unnamedSpeaker ? unnamedNumberIcon('sm') : undefined}
                        colorSeed={String(selected?.contactId || speaker)}
                        size="sm"
                      />
                    )}
                    <div className={`flex min-w-0 max-w-full flex-1 flex-col ${mine ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`${WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS} ${whatsAppChatBubbleAlignClass(mine ? 'out' : 'in')} ${whatsAppBubbleShapeClass(mine ? 'out' : 'in')} ${
                          mine ? WHATSAPP_OUTGOING_BUBBLE_CLASS : WHATSAPP_INCOMING_BUBBLE_CLASS
                        }`}
                        style={mine ? { background: WHATSAPP_OUTGOING_MESSAGE_GRADIENT } : undefined}
                      >
                        {message.message_type === 'image' && mediaSrc ? (
                          <button
                            type="button"
                            className="block w-full cursor-pointer"
                            onClick={() => openChatMedia(message)}
                          >
                            <img
                              src={mediaSrc}
                              alt={message.caption || 'Photo'}
                              className="max-h-80 w-full rounded-lg object-cover"
                              onLoad={() => {
                                if (stickChatToBottomRef.current) scrollChatToBottom();
                              }}
                            />
                          </button>
                        ) : null}
                        {(message.message_type === 'audio' || message.voice_note) && mediaSrc ? (
                          <div className="min-w-[240px]">
                            <VoiceMessagePlayer
                              messageId={message.id}
                              audioUrl={mediaSrc}
                              variant={mine ? 'outgoing' : 'incoming'}
                            />
                          </div>
                        ) : null}
                        {message.message_type === 'video' && mediaSrc ? (
                          <button
                            type="button"
                            className="block w-full cursor-pointer"
                            onClick={() => openChatMedia(message)}
                          >
                            <video src={mediaSrc} muted playsInline preload="metadata" className="max-h-80 w-full rounded-lg" />
                          </button>
                        ) : null}
                        {message.message_type === 'document' && mediaSrc && isDocxFile(message.media_filename, message.media_mime_type) ? (
                          <DocxPreviewBox
                            name={message.media_filename || 'Document.docx'}
                            url={mediaSrc}
                            onOpen={() => openChatMedia(message)}
                          />
                        ) : message.message_type === 'document' && mediaSrc && isPdfFile(message.media_filename, message.media_mime_type) ? (
                          <PdfPreviewBox
                            name={message.media_filename || 'Document.pdf'}
                            url={mediaSrc}
                            onOpen={() => openChatMedia(message)}
                          />
                        ) : message.message_type === 'document' && mediaSrc ? (
                          <button
                            type="button"
                            className="text-[15px] font-medium underline"
                            style={{ color: mine ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined }}
                            onClick={() => openChatMedia(message)}
                          >
                            {message.media_filename || 'Document'}
                          </button>
                        ) : null}
                        {!(
                          (message.message_type === 'image' && mediaSrc)
                          || ((message.message_type === 'audio' || message.voice_note) && mediaSrc)
                          || (message.message_type === 'video' && mediaSrc)
                          || (message.message_type === 'document' && mediaSrc)
                        ) || (message.message_type === 'image' && message.caption) ? (
                          <p
                            className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-[17px] leading-snug`}
                            dir={whatsAppComposerDir(message.caption || preview)}
                            style={{
                              color: mine ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined,
                              whiteSpace: 'pre-wrap',
                            }}
                          >
                            {renderBubbleTextWithLinks(message.message_type === 'image' && mediaSrc ? (message.caption || '') : preview)}
                          </p>
                        ) : null}
                        <div className={WHATSAPP_CHAT_BUBBLE_META_CLASS}>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium leading-none ${
                              mine ? 'bg-black/10 text-gray-800' : 'bg-white text-gray-600 shadow-sm'
                            }`}
                          >
                            {formatBubbleTime(message.sent_at)}
                          </span>
                        </div>
                      </div>
                    </div>
                    {mine && (
                      <div className="flex shrink-0 flex-col items-center gap-1">
                        <span className="inline-flex max-w-[7.5rem] items-center justify-center gap-1 text-center text-[11px] font-medium leading-none text-gray-500">
                          <span className="truncate">{speaker}</span>
                          {showSentWaba ? (
                            <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
                              WABA
                            </span>
                          ) : null}
                        </span>
                        <WhatsAppAvatar name={speaker} colorSeed={speaker} size="sm" />
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}
            </div>
          </div>
          {canCompose && selected ? (
            <WhatsAppCrmComposer
              phoneNumber={selected.phone}
              businessPhoneNumberId={selectedNumber?.phone_number_id || selected.lineId}
              leadId={selected.leadId}
              contactId={selected.contactId}
              senderName={String(userFullName || '').trim() || 'You'}
              clientName={selected.title}
              leadNumber={selected.leadNumber || null}
              messages={selected.messages}
              onSent={() => void load({ silent: true })}
            />
          ) : selected ? (
            <p className="flex-none border-t border-gray-100 px-4 py-2 text-center text-xs text-gray-500">
              This number is connected with the WhatsApp Business app. Send from the phone.
            </p>
          ) : null}
        </div>
        )}
      </div>
      <DocumentViewerModal
        isOpen={mediaViewer != null}
        onClose={() => setMediaViewer(null)}
        documents={mediaViewer?.docs || []}
        initialIndex={mediaViewer?.index || 0}
      />
      {syncModalNode}
    </div>
  );
};

declare global {
  interface Window {
    FB: any;
    fbAsyncInit?: () => void;
  }
}

export function WhatsAppWabaAccountsPage() {
  return <WhatsAppCoexistencePage scope="all" />;
}

export default WhatsAppCoexistencePage;
