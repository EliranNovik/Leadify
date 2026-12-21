import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDownIcon, MagnifyingGlassIcon, NoSymbolIcon, PlusIcon, UserIcon } from '@heroicons/react/24/outline';
import { FaWhatsapp } from 'react-icons/fa';
import toast from 'react-hot-toast';
import { useAuthContext } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { buildApiUrl } from '../lib/api';
import WhatsAppAvatar from '../components/whatsapp/WhatsAppAvatar';
import VoiceMessagePlayer from '../components/whatsapp/VoiceMessagePlayer';
import DocumentViewerModal, { type DocumentViewerItem } from '../components/DocumentViewerModal';
import WhatsAppThemeStyles from '../components/WhatsAppThemeStyles';
import WhatsAppThemeToggle from '../components/WhatsAppThemeToggle';
import { useWhatsAppBusinessLines, WhatsAppBusinessLineBadge } from '../components/whatsapp/WhatsAppBusinessLineBadge';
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
import { fetchStageNames, getSoftStageBadgeStyle, getStageColour, getStageName } from '../lib/stageUtils';

type ConnectedNumber = {
  id: number;
  phone_number_id: string;
  waba_id: string;
  display_phone_number: string | null;
  status: string;
  history_sync_status: string | null;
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

type SignupInfo = {
  phone_number_id?: string;
  waba_id?: string;
  business_id?: string;
  cancelled?: boolean;
};

function facebookOrigin(origin: string) {
  return origin.endsWith('facebook.com') || origin.endsWith('facebook.net');
}

function readSignupPayload(event: MessageEvent, signup: SignupInfo) {
  if (!facebookOrigin(String(event.origin || ''))) return;
  let payload: any = event.data;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { return; }
  }
  if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;
  if (payload.event === 'CANCEL') signup.cancelled = true;
  const data = payload.data || payload;
  if (data.phone_number_id) signup.phone_number_id = String(data.phone_number_id);
  if (data.waba_id) signup.waba_id = String(data.waba_id);
  if (!signup.waba_id && Array.isArray(data.waba_ids) && data.waba_ids[0]) {
    signup.waba_id = String(data.waba_ids[0]);
  }
  if (data.business_id) signup.business_id = String(data.business_id);
}

const META_APP_ID = import.meta.env.VITE_META_APP_ID || '';
const META_CONFIG_ID = import.meta.env.VITE_META_WHATSAPP_CONFIG_ID || '';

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
  if (message.message_type === 'image') return 'image/jpeg';
  if (message.message_type === 'video') return 'video/mp4';
  if (message.message_type === 'audio' || message.voice_note) return 'audio/mpeg';
  if (message.message_type === 'document') return 'application/pdf';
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
  if (!linked.length) return true;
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

function openFacebookRedirect(appId: string, configId: string) {
  const url = new URL('https://www.facebook.com/v21.0/dialog/oauth');
  url.searchParams.set('client_id', appId);
  url.searchParams.set('config_id', configId);
  url.searchParams.set('redirect_uri', pageRedirectUri());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('override_default_response_type', 'true');
  url.searchParams.set('extras', JSON.stringify({
    featureType: 'whatsapp_business_app_onboarding',
    sessionInfoVersion: '3',
  }));
  window.location.assign(url.toString());
}

function loadFacebookSdk(appId: string) {
  if (window.FB) {
    window.FB.init({ appId, cookie: true, xfbml: false, version: 'v21.0' });
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB.init({ appId, cookie: true, xfbml: false, version: 'v21.0' });
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.onerror = () => reject(new Error('Facebook SDK failed to load'));
    document.body.appendChild(script);
  });
}

const WhatsAppCoexistencePage: React.FC = () => {
  const navigate = useNavigate();
  const whatsAppTheme = useWhatsAppTheme();
  const { isAdmin, isLoading: authLoading, sessionCheckComplete } = useAuthContext();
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
  const [stagesReady, setStagesReady] = useState(0);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const numbersButtonRef = useRef<HTMLButtonElement>(null);
  const [numbersMenuStyle, setNumbersMenuStyle] = useState<React.CSSProperties>({});
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const connectionsButtonRef = useRef<HTMLButtonElement>(null);
  const [connectionsMenuStyle, setConnectionsMenuStyle] = useState<React.CSSProperties>({});
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [pendingFinish, setPendingFinish] = useState(false);
  const [notice, setNotice] = useState('');
  const [mediaViewer, setMediaViewer] = useState<{ docs: DocumentViewerItem[]; index: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/mine'), { headers });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNotice(body.error || 'Could not load your WhatsApp numbers.');
        setNumbers([]);
        setPendingFinish(false);
        setRows([]);
        return;
      }
      const list = ((body.numbers || []) as ConnectedNumber[]).filter((item) => item.status !== 'pending' && !String(item.phone_number_id || '').startsWith('pending:'));
      const pending = ((body.numbers || []) as ConnectedNumber[]).some((item) => item.status === 'pending' || String(item.phone_number_id || '').startsWith('pending:'));
      setPendingFinish(pending);
      setNumbers(list);
      setNotice(body.error || '');
      if (list.length === 0) {
        setRows([]);
        return;
      }
      const ids = list.map((item) => item.phone_number_id);
      const { data, error } = await supabase
        .from('whatsapp_messages')
        .select('id, phone_number, sender_name, direction, message, sent_at, message_type, business_phone_number_id, ingest_source, lead_id, legacy_id, contact_id, whatsapp_message_id, media_url, media_id, media_filename, media_mime_type, caption, voice_note')
        .in('business_phone_number_id', ids)
        .order('sent_at', { ascending: false })
        .limit(400);
      if (error) {
        setNotice('Could not load the chats.');
        setRows([]);
        return;
      }
      const chatRows = (data || []) as ChatRow[];
      setRows(chatRows);
      const leadIds = [...new Set(chatRows.map((row) => row.lead_id).filter((id): id is string => Boolean(id)))];
      const legacyIds = [...new Set(chatRows.map((row) => row.legacy_id).filter((id): id is number => id != null))];
      const [leadRes, legacyRes, newLinks, legacyLinks] = await Promise.all([
        leadIds.length
          ? supabase.from('leads').select('id, name, lead_number, source, created_at, stage, status').in('id', leadIds)
          : Promise.resolve({ data: [] as Array<{ id: string; name: string | null; lead_number: string | null; source: string | null; created_at: string | null; stage: string | number | null; status: string | null }> }),
        legacyIds.length
          ? supabase.from('leads_lead').select('id, name, lead_number, stage, status').in('id', legacyIds)
          : Promise.resolve({ data: [] as Array<{ id: number; name: string | null; lead_number: string | null; stage: string | number | null; status: string | number | null }> }),
        leadIds.length
          ? supabase.from('lead_leadcontact').select('contact_id, newlead_id, main').in('newlead_id', leadIds)
          : Promise.resolve({ data: [] as Array<{ contact_id: number | null; newlead_id: string | null; main: boolean | null }> }),
        legacyIds.length
          ? supabase.from('lead_leadcontact').select('contact_id, lead_id, main').in('lead_id', legacyIds)
          : Promise.resolve({ data: [] as Array<{ contact_id: number | null; lead_id: number | null; main: boolean | null }> }),
      ]);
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
      const contactRes = contactIds.length
        ? await supabase.from('leads_contact').select('id, name').in('id', contactIds)
        : { data: [] as Array<{ id: number; name: string | null }> };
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
      void fetchStageNames().then(() => setStagesReady((ready) => ready + 1));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sessionCheckComplete || authLoading) return;
    if (!isAdmin) navigate('/', { replace: true });
  }, [authLoading, isAdmin, navigate, sessionCheckComplete]);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  useEffect(() => {
    if (!isAdmin || !META_APP_ID || isSafariBrowser()) return;
    void loadFacebookSdk(META_APP_ID).catch(() => undefined);
  }, [isAdmin]);

  const threads = useMemo(() => {
    const map = new Map<string, ChatRow[]>();
    for (const row of rows) {
      const key = threadKey(row);
      const list = map.get(key) || [];
      list.push(row);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .filter(([, bundled]) => !threadEnteredAsWhatsAppLead(bundled, labels))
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
        return {
          key,
          title,
          detail: formatWhatsAppNumber(phone),
          leadNumber: primaryLead?.number || '',
          leadPath: primaryLead?.path || null,
          contactId,
          connectedLeads: connections.leads,
          connectedContacts: connections.contacts,
          lineId: sample?.business_phone_number_id || '',
          latest: messages[0],
          messages: [...messages].reverse(),
        };
      })
      .sort((a, b) => String(b.latest?.sent_at || '').localeCompare(String(a.latest?.sent_at || '')));
  }, [labels, rows]);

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

  const selected = lineThreads.find((thread) => thread.key === selectedKey) || lineThreads[0] || null;
  const selectedNumber = numbers.find((item) => item.phone_number_id === selectedLineId) || numbers[0] || null;

  useEffect(() => {
    setConnectionsOpen(false);
    setNumbersOpen(false);
  }, [selected?.key, selectedLineId]);
  const returnHandled = useRef(false);

  const finishConnect = useCallback(async (code: string, signup: SignupInfo, redirectUri = '') => {
    setConnecting(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 90000);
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
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) {
        try { sessionStorage.setItem('wa_oauth_code', code); } catch { /* ignore */ }
        returnHandled.current = false;
      } else {
        try { sessionStorage.removeItem('wa_oauth_code'); } catch { /* ignore */ }
      }
      if (!response.ok) {
        const message = body.error || 'Could not connect this number.';
        setNotice(message);
        if (body.pending) toast(message);
        else toast.error(message);
        await load();
        return;
      }
      if (body.warning) toast(body.warning);
      else toast.success(body.displayPhone ? `Connected ${body.displayPhone}` : 'WhatsApp number connected');
      toast('Keep the WhatsApp Business app open while the chats sync.');
      setNotice('');
      await load();
    } catch (err: any) {
      const message = err?.name === 'AbortError'
        ? 'The CRM took too long to save this WhatsApp connection. Reload the page and use Finish connection if it appears.'
        : (err?.message || 'Could not connect this number.');
      setNotice(message);
      toast.error(message);
      await load();
    } finally {
      window.clearTimeout(timer);
      setConnecting(false);
    }
  }, [load]);

  const finishConnectSaved = async () => {
    setConnecting(true);
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/finish'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = body.error || 'Could not finish this WhatsApp connection.';
        setNotice(message);
        toast.error(message);
        await load();
        return;
      }
      toast.success(body.displayPhone ? `Connected ${body.displayPhone}` : 'WhatsApp number connected');
      toast('Keep the WhatsApp Business app open while the chats sync.');
      setNotice('');
      await load();
    } catch (err: any) {
      const message = err?.message || 'Could not finish this WhatsApp connection.';
      setNotice(message);
      toast.error(message);
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const facebookError = params.get('error_description') || params.get('error');
    if (code) {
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
    if (!sessionCheckComplete || authLoading || !isAdmin) return;
    if (returnHandled.current) return;
    let code = '';
    try { code = sessionStorage.getItem('wa_oauth_code') || ''; } catch { code = ''; }
    if (!code) return;
    returnHandled.current = true;
    let saved: SignupInfo = {};
    try {
      saved = JSON.parse(sessionStorage.getItem('wa_signup_info') || '{}') as SignupInfo;
    } catch {
      saved = {};
    }
    void finishConnect(code, saved, pageRedirectUri());
  }, [authLoading, finishConnect, isAdmin, sessionCheckComplete]);

  const connect = () => {
    if (!META_APP_ID || !META_CONFIG_ID) {
      toast.error('Set VITE_META_APP_ID and VITE_META_WHATSAPP_CONFIG_ID, then reload.');
      return;
    }
    if (window.location.protocol !== 'https:' || isSafariBrowser() || !window.FB) {
      openFacebookRedirect(META_APP_ID, META_CONFIG_ID);
      return;
    }
    setConnecting(true);
    const signup: SignupInfo = {};
    const onMessage = (event: MessageEvent) => {
      readSignupPayload(event, signup);
    };
    window.addEventListener('message', onMessage);
    const timeout = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      setConnecting(false);
      toast.error('The WhatsApp connection window did not return a code. Click Connect and finish the Meta window again.');
    }, 180000);
    window.FB.login((response: any) => {
      window.clearTimeout(timeout);
      const code = response?.authResponse?.code;
      void (async () => {
        try {
          if (!code) {
            toast.error('The WhatsApp connection window was closed.');
            setConnecting(false);
            return;
          }
          for (let attempt = 0; attempt < 60 && !signup.waba_id; attempt += 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 250));
          }
          try {
            sessionStorage.setItem('wa_signup_info', JSON.stringify(signup));
          } catch {
            /* ignore */
          }
          if (signup.cancelled && !signup.waba_id && !signup.phone_number_id) {
            toast.error('The WhatsApp connection was cancelled.');
            setConnecting(false);
            return;
          }
          await finishConnect(code, signup);
        } finally {
          window.removeEventListener('message', onMessage);
        }
      })();
    }, {
      config_id: META_CONFIG_ID,
      response_type: 'code',
      override_default_response_type: true,
      extras: {
        featureType: 'whatsapp_business_app_onboarding',
        sessionInfoVersion: '3',
      },
    });
  };

  if (!sessionCheckComplete || authLoading || !isAdmin || (loading && numbers.length === 0)) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center">
        <span className="loading loading-spinner loading-md" />
      </div>
    );
  }

  if (numbers.length === 0) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-3xl border border-base-200 bg-white px-8 py-8 text-center shadow-[0_20px_50px_-24px_rgba(15,23,42,0.35)]">
          <div className="mx-auto mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#25D366] text-white">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden="true">
              <path d="M12.04 2C6.58 2 2.15 6.4 2.15 11.83c0 1.74.46 3.44 1.34 4.94L2 22l5.39-1.41a10 10 0 0 0 4.65 1.12h.01c5.46 0 9.89-4.4 9.89-9.83C21.94 6.4 17.5 2 12.04 2zm5.76 14.05c-.24.68-1.4 1.25-1.94 1.33-.5.07-1.12.1-1.81-.11-.41-.13-.95-.31-1.64-.6-2.88-1.25-4.76-4.15-4.9-4.35-.14-.19-1.17-1.55-1.17-2.96s.74-2.1 1-2.39c.26-.28.57-.35.76-.35h.55c.17 0 .41-.07.64.49.24.58.82 2 .89 2.15.07.14.12.31.02.5-.1.19-.14.31-.28.48-.14.17-.3.37-.42.5-.14.14-.28.29-.12.56.16.26.7 1.15 1.5 1.86 1.03.92 1.9 1.2 2.17 1.34.26.14.42.12.57-.07.16-.19.66-.77.84-1.03.17-.26.35-.22.58-.13.24.1 1.5.71 1.76.84.26.12.43.19.49.29.07.1.07.61-.17 1.29z" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">My WhatsApp</h1>
          <p className="mt-1 text-sm text-base-content/60">
            {pendingFinish
              ? 'Meta already connected this number. Finish saving it in the CRM.'
              : 'Connect your WhatsApp number to see the chats.'}
          </p>
          {notice && <p className="mt-4 text-sm text-rose-600">{notice}</p>}
          {pendingFinish ? (
            <button type="button" className="btn btn-primary mt-6 w-full" onClick={() => void finishConnectSaved()} disabled={connecting}>
              {connecting ? 'Finishing…' : 'Finish connection'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary mt-6 w-full" onClick={() => void connect()} disabled={connecting}>
              {connecting ? 'Connecting…' : 'Connect your number'}
            </button>
          )}
        </div>
      </div>
    );
  }

  const selectedLine = whatsAppLines.find((item) => item.phoneNumberId === selected?.lineId);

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
            <h1 className="text-xl font-semibold tracking-tight text-gray-900">Contacts</h1>
            <div className="ml-auto flex items-center gap-1">
              {numbers.length > 1 && (
                <button
                  ref={numbersButtonRef}
                  type="button"
                  className="inline-flex h-8 max-w-[12.5rem] items-center gap-1 rounded-full border-0 bg-gray-100 px-3 text-xs font-medium text-gray-600 hover:bg-gray-200"
                  aria-expanded={numbersOpen}
                  aria-haspopup="menu"
                  aria-label="Switch WhatsApp number"
                  onClick={() => {
                    const rect = numbersButtonRef.current?.getBoundingClientRect();
                    if (rect) {
                      const width = 240;
                      const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
                      const top = rect.bottom + 8;
                      setNumbersMenuStyle({
                        position: 'fixed',
                        top,
                        left,
                        width,
                        maxHeight: Math.min(280, Math.max(120, window.innerHeight - top - 8)),
                        zIndex: 60,
                      });
                    }
                    setNumbersOpen((open) => !open);
                    setConnectionsOpen(false);
                  }}
                >
                  <span className="truncate">{formatEmployeeLineNumber(selectedNumber?.display_phone_number) || 'Number'}</span>
                  <ChevronDownIcon className="h-3.5 w-3.5 flex-shrink-0" />
                </button>
              )}
              <button
                type="button"
                className="btn btn-circle btn-ghost btn-sm"
                onClick={() => void (pendingFinish ? finishConnectSaved() : connect())}
                disabled={connecting}
                aria-label={pendingFinish ? 'Finish connection' : 'Add a number'}
                title={pendingFinish ? 'Finish connection' : 'Add a number'}
              >
                {connecting ? <span className="loading loading-spinner loading-xs" /> : <PlusIcon className="h-5 w-5" />}
              </button>
            </div>
          </div>
          {numbersOpen && numbers.length > 1 && createPortal(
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
                  const label = formatEmployeeLineNumber(item.display_phone_number) || item.phone_number_id;
                  return (
                    <button
                      key={item.phone_number_id}
                      type="button"
                      role="menuitem"
                      className={`flex w-full items-center px-3 py-2 text-left text-sm ${
                        active ? 'bg-green-50 font-medium text-gray-900' : 'text-gray-700 hover:bg-gray-50'
                      }`}
                      onClick={() => {
                        setSelectedLineId(item.phone_number_id);
                        setSelectedKey(null);
                        setNumbersOpen(false);
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </>,
            document.body
          )}
          {pendingFinish && (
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
            return (
              <div key={thread.key} className="border-b border-gray-200">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedKey(thread.key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedKey(thread.key);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 border-l-4 px-4 py-3 text-left transition-colors ${
                    active ? 'border-green-500 bg-green-50' : 'border-transparent hover:bg-gray-50'
                  }`}
                >
                  <WhatsAppAvatar
                    name={titleIsPhoneNumber(thread.title, thread.detail) ? '' : thread.title}
                    icon={titleIsPhoneNumber(thread.title, thread.detail) ? unnamedNumberIcon('md') : undefined}
                    colorSeed={thread.detail || thread.key}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-gray-900">{thread.title}</span>
                      <span className="ml-auto flex-none whitespace-nowrap rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-medium leading-none text-gray-600">
                        {formatWhen(thread.latest?.sent_at || null)}
                      </span>
                    </div>
                    {thread.detail && !titleIsPhoneNumber(thread.title, thread.detail) ? (
                      <div className="truncate text-[11px] leading-4 text-gray-500">{thread.detail}</div>
                    ) : null}
                    <div className="line-clamp-2 text-xs text-gray-500">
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
        <div className="wa-chat-sheet relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className={`absolute inset-x-0 top-0 z-40 flex items-center justify-between overflow-visible rounded-t-2xl px-3 py-1.5 ${WHATSAPP_CHAT_HEADER_GLASS_CLASS}`}>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FaWhatsapp className="h-5 w-5 flex-shrink-0 text-green-600" />
              {selected && (
                <div className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate text-sm font-semibold text-gray-900">{selected.title}</span>
                  <span className="truncate text-xs text-gray-500">
                    {[
                      titleIsPhoneNumber(selected.title, selected.detail) ? null : selected.detail,
                      selectedLine?.display,
                    ].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              {selected && (selected.connectedLeads.length > 0 || selected.connectedContacts.length > 0) && (
                <div className="relative ml-2 shrink-0">
                  <button
                    ref={connectionsButtonRef}
                    type="button"
                    className="inline-flex h-7 items-center gap-1 rounded-full border-0 bg-gray-100 px-3 text-xs font-medium text-gray-600 hover:bg-gray-200"
                    aria-expanded={connectionsOpen}
                    aria-haspopup="menu"
                    onClick={() => {
                      const rect = connectionsButtonRef.current?.getBoundingClientRect();
                      if (rect) {
                        const width = 360;
                        const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
                        const top = rect.bottom + 8;
                        setConnectionsMenuStyle({
                          position: 'fixed',
                          top,
                          left,
                          width,
                          maxHeight: Math.min(320, Math.max(120, window.innerHeight - top - 8)),
                          zIndex: 60,
                        });
                      }
                      setConnectionsOpen((open) => !open);
                    }}
                  >
                    Connected
                    <ChevronDownIcon className="h-3.5 w-3.5" />
                  </button>
                  {connectionsOpen && createPortal(
                    <>
                      <button
                        type="button"
                        className="fixed inset-0 z-50 cursor-default"
                        aria-label="Close connected leads"
                        onClick={() => setConnectionsOpen(false)}
                      />
                      <div
                        role="menu"
                        style={connectionsMenuStyle}
                        className="overflow-y-auto rounded-xl border border-gray-200 bg-white py-2 shadow-lg"
                        data-stages={stagesReady}
                      >
                        {selected.connectedLeads.length > 0 && (
                          <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                            Leads
                          </div>
                        )}
                        {selected.connectedLeads.map((lead) => {
                          const stageName = lead.stage ? getStageName(lead.stage) : '';
                          const stageStyle = lead.stage ? getSoftStageBadgeStyle(getStageColour(lead.stage), lead.stage) : null;
                          return (
                            <Link
                              key={lead.key}
                              to={lead.path}
                              role="menuitem"
                              className={`flex flex-col px-3 py-2 ${lead.inactive ? 'bg-gray-100 text-gray-500 hover:bg-gray-200' : 'hover:bg-gray-50'}`}
                              onClick={() => setConnectionsOpen(false)}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                {lead.inactive ? <NoSymbolIcon className="h-4 w-4 shrink-0 text-gray-400" aria-label="Unactivated" /> : null}
                                <span className={`min-w-0 truncate text-sm font-medium ${lead.inactive ? 'text-gray-500' : 'text-gray-900'}`}>{lead.name}</span>
                                {stageStyle && stageName ? (
                                  <span
                                    className="max-w-[9rem] shrink-0 truncate rounded-full px-2 py-0.5 text-[10px] font-medium leading-4"
                                    style={{ backgroundColor: stageStyle.backgroundColor, color: stageStyle.color }}
                                    title={stageName}
                                  >
                                    {stageName}
                                  </span>
                                ) : null}
                              </span>
                              <span className="truncate font-mono text-xs text-gray-500">{lead.number}</span>
                            </Link>
                          );
                        })}
                        {selected.connectedContacts.length > 0 && (
                          <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                            Contacts
                          </div>
                        )}
                        {selected.connectedContacts.map((contact) => (
                          <Link
                            key={contact.id}
                            to={contact.path}
                            role="menuitem"
                            className="block truncate px-3 py-2 text-sm text-gray-900 hover:bg-gray-50"
                            onClick={() => setConnectionsOpen(false)}
                          >
                            {contact.name}
                          </Link>
                        ))}
                      </div>
                    </>,
                    document.body
                  )}
                </div>
              )}
            </div>
            <WhatsAppThemeToggle
              isDark={whatsAppTheme.isDark}
              onToggle={whatsAppTheme.toggle}
              className="flex-shrink-0 scale-90"
            />
          </div>
          <div
            className="scrollbar-hide min-h-0 flex-1 space-y-6 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-4"
            style={{ paddingTop: 52 }}
          >
            {(selected?.messages || []).map((message, index, list) => {
              const mine = message.direction === 'out';
              const previous = list[index - 1];
              const showDate = index === 0 || (
                message.sent_at && previous?.sent_at
                && new Date(message.sent_at).toDateString() !== new Date(previous.sent_at).toDateString()
              );
              const line = whatsAppLines.find((item) => item.phoneNumberId === message.business_phone_number_id);
              const speaker = mine
                ? (line?.employeeName || message.sender_name || 'You')
                : (selected?.title || message.sender_name || 'Unknown');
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
                    <div className={`flex min-w-0 flex-col ${mine ? 'items-end' : 'items-start'}`}>
                      <WhatsAppBusinessLineBadge
                        direction={message.direction || 'in'}
                        businessPhoneNumberId={message.business_phone_number_id}
                        lines={whatsAppLines}
                      />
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
                        {message.message_type === 'document' && mediaSrc ? (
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
                            style={{ color: mine ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined }}
                          >
                            {message.message_type === 'image' && mediaSrc ? (message.caption || '') : preview}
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
                        <span className="max-w-[4.5rem] truncate text-center text-[11px] font-medium leading-none text-gray-500">
                          {speaker}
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
      </div>
      <DocumentViewerModal
        isOpen={mediaViewer != null}
        onClose={() => setMediaViewer(null)}
        documents={mediaViewer?.docs || []}
        initialIndex={mediaViewer?.index || 0}
      />
    </div>
  );
};

declare global {
  interface Window {
    FB: any;
    fbAsyncInit?: () => void;
  }
}

export default WhatsAppCoexistencePage;
