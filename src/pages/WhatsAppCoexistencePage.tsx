import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { FaWhatsapp } from 'react-icons/fa';
import toast from 'react-hot-toast';
import { useAuthContext } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { buildApiUrl } from '../lib/api';
import WhatsAppAvatar from '../components/whatsapp/WhatsAppAvatar';
import WhatsAppThemeStyles from '../components/WhatsAppThemeStyles';
import WhatsAppThemeToggle from '../components/WhatsAppThemeToggle';
import { useWhatsAppBusinessLines, WhatsAppBusinessLineBadge } from '../components/whatsapp/WhatsAppBusinessLineBadge';
import { buildContactBridgeRoute } from '../lib/contactBridgeApi';
import { useWhatsAppTheme } from '../lib/whatsappTheme';
import {
  WHATSAPP_BUBBLE_TEXT_CLASS,
  WHATSAPP_CHAT_BUBBLE_META_CLASS,
  WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS,
  WHATSAPP_CHAT_THREAD_BG_CLASS,
  WHATSAPP_INCOMING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_MESSAGE_GRADIENT,
  WHATSAPP_OUTGOING_TEXT_COLOR,
  WHATSAPP_PANEL_EDGE_CLASS,
  whatsAppBubbleShapeClass,
  whatsAppChatBubbleAlignClass,
  whatsAppComposerDir,
} from '../lib/whatsappOutgoingMessageStyle';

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
};

type PartyLabels = {
  contacts: Record<number, string>;
  leads: Record<string, { name: string; number: string }>;
  legacy: Record<number, { name: string; number: string }>;
  leadContactIds: Record<string, number>;
  legacyContactIds: Record<number, number>;
};

type SignupInfo = {
  phone_number_id?: string;
  waba_id?: string;
  cancelled?: boolean;
};

const META_APP_ID = import.meta.env.VITE_META_APP_ID || '';
const META_CONFIG_ID = import.meta.env.VITE_META_WHATSAPP_CONFIG_ID || '';

function formatWhen(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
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
  const person = row.contact_id != null
    ? `c:${row.contact_id}`
    : row.lead_id
      ? `l:${row.lead_id}`
      : row.legacy_id != null
        ? `g:${row.legacy_id}`
        : `p:${row.phone_number || ''}`;
  const home = row.lead_id
    ? `l:${row.lead_id}`
    : row.legacy_id != null
      ? `g:${row.legacy_id}`
      : '';
  return `${line}:${person}:${home}`;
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

function openFacebookOnHttp(appId: string, configId: string) {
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
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState('');
  const [backendReady, setBackendReady] = useState<boolean | null>(null);
  const [databaseReady, setDatabaseReady] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/mine'), { headers });
      const body = await response.json().catch(() => ({}));
      if (body.setup) {
        setBackendReady(Boolean(body.setup.backendEnv));
        setDatabaseReady(Boolean(body.setup.database));
      }
      if (!response.ok) {
        setNotice(body.error || 'Could not load your WhatsApp numbers.');
        setNumbers([]);
        setRows([]);
        return;
      }
      const list = (body.numbers || []) as ConnectedNumber[];
      setNumbers(list);
      setNotice(body.error || '');
      if (list.length === 0) {
        setRows([]);
        return;
      }
      const ids = list.map((item) => item.phone_number_id);
      const { data, error } = await supabase
        .from('whatsapp_messages')
        .select('id, phone_number, sender_name, direction, message, sent_at, message_type, business_phone_number_id, ingest_source, lead_id, legacy_id, contact_id, whatsapp_message_id')
        .in('business_phone_number_id', ids)
        .order('sent_at', { ascending: false })
        .limit(400);
      if (error) {
        if (error.message.includes('business_phone_number_id') || error.message.includes('ingest_source')) {
          setDatabaseReady(false);
        } else {
          setNotice('Could not load the chats.');
        }
        setRows([]);
        return;
      }
      const chatRows = (data || []) as ChatRow[];
      setRows(chatRows);
      const leadIds = [...new Set(chatRows.map((row) => row.lead_id).filter((id): id is string => Boolean(id)))];
      const legacyIds = [...new Set(chatRows.map((row) => row.legacy_id).filter((id): id is number => id != null))];
      const [leadRes, legacyRes, newLinks, legacyLinks] = await Promise.all([
        leadIds.length
          ? supabase.from('leads').select('id, name, lead_number').in('id', leadIds)
          : Promise.resolve({ data: [] as Array<{ id: string; name: string | null; lead_number: string | null }> }),
        legacyIds.length
          ? supabase.from('leads_lead').select('id, name, lead_number').in('id', legacyIds)
          : Promise.resolve({ data: [] as Array<{ id: number; name: string | null; lead_number: string | null }> }),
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
        };
      }
      for (const lead of legacyRes.data || []) {
        nextLabels.legacy[Number(lead.id)] = {
          name: lead.name || '',
          number: lead.lead_number || String(lead.id),
        };
      }
      setLabels(nextLabels);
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

  const threads = useMemo(() => {
    const map = new Map<string, ChatRow[]>();
    for (const row of rows) {
      const key = threadKey(row);
      const list = map.get(key) || [];
      list.push(row);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .map(([key, bundled]) => {
        const messages = dedupeThread(bundled);
        const sample = messages.find((row) => row.contact_id != null) || messages[0];
        const contactId = sample?.contact_id
          ?? (sample?.lead_id ? labels.leadContactIds[sample.lead_id] : null)
          ?? (sample?.legacy_id != null ? labels.legacyContactIds[sample.legacy_id] : null)
          ?? null;
        const lead = sample?.lead_id ? labels.leads[sample.lead_id] : undefined;
        const legacy = sample?.legacy_id != null ? labels.legacy[sample.legacy_id] : undefined;
        const contactName = contactId != null ? labels.contacts[contactId] : '';
        const title = contactName || lead?.name || legacy?.name || sample?.sender_name || sample?.phone_number || 'Unknown';
        const leadNumber = lead?.number || legacy?.number || '';
        const leadPath = sample?.lead_id && lead?.number
          ? `/clients/${encodeURIComponent(lead.number)}`
          : sample?.legacy_id != null
            ? `/clients/${encodeURIComponent(String(sample.legacy_id))}`
            : null;
        return {
          key,
          title,
          detail: sample?.phone_number || '',
          leadNumber,
          leadPath,
          contactId,
          lineId: sample?.business_phone_number_id || '',
          latest: messages[0],
          messages: [...messages].reverse(),
        };
      })
      .sort((a, b) => String(b.latest?.sent_at || '').localeCompare(String(a.latest?.sent_at || '')));
  }, [labels, rows]);

  const visibleThreads = useMemo(() => {
    const query = contactQuery.trim().toLowerCase();
    if (!query) return threads;
    const queryDigits = query.replace(/\D/g, '');
    return threads.filter((thread) => {
      const text = `${thread.title} ${thread.detail} ${thread.leadNumber}`.toLowerCase();
      if (text.includes(query)) return true;
      if (!queryDigits) return false;
      const digits = `${thread.detail} ${thread.leadNumber}`.replace(/\D/g, '');
      return digits.includes(queryDigits);
    });
  }, [contactQuery, threads]);

  const selected = threads.find((thread) => thread.key === selectedKey) || threads[0] || null;
  const returnHandled = useRef(false);

  const finishConnect = useCallback(async (code: string, signup: SignupInfo, redirectUri = '') => {
    setConnecting(true);
    try {
      const headers = await authHeader();
      const response = await fetch(buildApiUrl('/api/whatsapp/coexistence/connect'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          phoneNumberId: signup.phone_number_id || '',
          wabaId: signup.waba_id || '',
          redirectUri,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error || 'Could not connect this number.');
        return;
      }
      if (body.warning) toast(body.warning);
      else toast.success(body.displayPhone ? `Connected ${body.displayPhone}` : 'WhatsApp number connected');
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not connect this number.');
    } finally {
      setConnecting(false);
    }
  }, [load]);

  useEffect(() => {
    if (returnHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const facebookError = params.get('error_description') || params.get('error');
    if (!code && !facebookError) return;
    returnHandled.current = true;
    window.history.replaceState({}, '', window.location.pathname);
    if (facebookError) {
      toast.error(facebookError);
      return;
    }
    if (code) void finishConnect(code, {}, pageRedirectUri());
  }, [finishConnect]);

  const connect = async () => {
    if (!META_APP_ID || !META_CONFIG_ID) {
      toast.error('Set VITE_META_APP_ID and VITE_META_WHATSAPP_CONFIG_ID, then reload.');
      return;
    }
    if (window.location.protocol !== 'https:') {
      openFacebookOnHttp(META_APP_ID, META_CONFIG_ID);
      return;
    }
    setConnecting(true);
    const signup: SignupInfo = {};
    const onMessage = (event: MessageEvent) => {
      if (!String(event.origin || '').endsWith('facebook.com')) return;
      let payload: any = event.data;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch { return; }
      }
      if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (payload.event === 'CANCEL') signup.cancelled = true;
      const data = payload.data || {};
      if (data.phone_number_id) signup.phone_number_id = data.phone_number_id;
      if (data.waba_id) signup.waba_id = data.waba_id;
    };
    window.addEventListener('message', onMessage);
    try {
      await loadFacebookSdk(META_APP_ID);
      const code = await new Promise<string>((resolve, reject) => {
        window.FB.login((response: any) => {
          const next = response?.authResponse?.code;
          if (next) resolve(next);
          else reject(new Error('The WhatsApp connection window was closed.'));
        }, {
          config_id: META_CONFIG_ID,
          response_type: 'code',
          override_default_response_type: true,
          extras: {
            featureType: 'whatsapp_business_app_onboarding',
            sessionInfoVersion: '3',
          },
        });
      });
      for (let attempt = 0; attempt < 10 && !signup.phone_number_id && !signup.waba_id; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 200));
      }
      if (signup.cancelled && !signup.phone_number_id) {
        toast.error('The WhatsApp connection was cancelled.');
        setConnecting(false);
        return;
      }
      await finishConnect(code, signup);
    } catch (err: any) {
      toast.error(err?.message || 'Could not open the WhatsApp connection window.');
      setConnecting(false);
    } finally {
      window.removeEventListener('message', onMessage);
    }
  };

  const setup = [
    {
      label: 'VITE_META_APP_ID and VITE_META_WHATSAPP_CONFIG_ID',
      done: Boolean(META_APP_ID && META_CONFIG_ID),
      hide: false,
    },
    {
      label: 'META_APP_ID and META_APP_SECRET',
      done: backendReady === true,
      hide: false,
    },
    {
      label: 'sql/2026-12-16_whatsapp_coexistence.sql',
      done: databaseReady === true,
      hide: false,
    },
    {
      label: `${pageRedirectUri()} as a Meta redirect URI`,
      done: numbers.length > 0,
      hide: window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1',
    },
  ].filter((item) => !item.hide);
  const openSteps = setup.filter((item) => !item.done);
  const doneSteps = setup.filter((item) => item.done);

  if (!sessionCheckComplete || authLoading || !isAdmin) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center">
        <span className="loading loading-spinner loading-md" />
      </div>
    );
  }

  if (!threads.length) {
    return (
      <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-4">
        <div className="w-full max-w-md rounded-3xl border border-base-200 bg-white px-8 py-8 shadow-[0_20px_50px_-24px_rgba(15,23,42,0.35)]">
          <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#25D366] text-white">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden="true">
              <path d="M12.04 2C6.58 2 2.15 6.4 2.15 11.83c0 1.74.46 3.44 1.34 4.94L2 22l5.39-1.41a10 10 0 0 0 4.65 1.12h.01c5.46 0 9.89-4.4 9.89-9.83C21.94 6.4 17.5 2 12.04 2zm5.76 14.05c-.24.68-1.4 1.25-1.94 1.33-.5.07-1.12.1-1.81-.11-.41-.13-.95-.31-1.64-.6-2.88-1.25-4.76-4.15-4.9-4.35-.14-.19-1.17-1.55-1.17-2.96s.74-2.1 1-2.39c.26-.28.57-.35.76-.35h.55c.17 0 .41-.07.64.49.24.58.82 2 .89 2.15.07.14.12.31.02.5-.1.19-.14.31-.28.48-.14.17-.3.37-.42.5-.14.14-.28.29-.12.56.16.26.7 1.15 1.5 1.86 1.03.92 1.9 1.2 2.17 1.34.26.14.42.12.57-.07.16-.19.66-.77.84-1.03.17-.26.35-.22.58-.13.24.1 1.5.71 1.76.84.26.12.43.19.49.29.07.1.07.61-.17 1.29z" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">My WhatsApp</h1>
          <p className="mt-1 text-sm text-base-content/60">
            {openSteps.length ? `${openSteps.length} still to set up` : 'Ready to connect'}
          </p>
          <ul className="mt-6 space-y-2">
            {[...openSteps, ...doneSteps].map((item) => (
              <li key={item.label} className="flex items-start gap-3 text-sm">
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${item.done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-base-300 bg-white'}`}
                  aria-hidden="true"
                >
                  {item.done ? '✓' : ''}
                </span>
                <span className={item.done ? 'text-base-content/40 line-through' : 'text-base-content'}>{item.label}</span>
              </li>
            ))}
          </ul>
          {numbers.length > 0 && (
            <p className="mt-5 text-sm text-base-content/70">
              {numbers.map((number) => number.display_phone_number || number.phone_number_id).join(', ')}
              {' · '}
              {numbers[0]?.history_sync_status || 'pending'}
            </p>
          )}
          {notice && <p className="mt-4 text-sm text-rose-600">{notice}</p>}
          <button type="button" className="btn btn-primary mt-6 w-full" onClick={() => void connect()} disabled={connecting}>
            {connecting ? 'Connecting…' : 'Connect my WhatsApp'}
          </button>
        </div>
      </div>
    );
  }

  const selectedLine = whatsAppLines.find((item) => item.phoneNumberId === selected?.lineId);

  return (
    <div
      className={`flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col overflow-hidden md:flex-row ${WHATSAPP_CHAT_THREAD_BG_CLASS} ${whatsAppTheme.rootClass}`}
      data-theme={whatsAppTheme.isDark ? 'dark' : 'light'}
    >
      <WhatsAppThemeStyles />
      <style>{`
        .wa-chat-sheet .wa-bubble-in { background-color: #f3f4f6; }
        .wa-dark .wa-chat-sheet .wa-bubble-in { background-color: #202c33; color: #e9edef; }
      `}</style>
      <div className={`flex max-h-[38vh] w-full shrink-0 flex-col border-b border-gray-200 bg-gray-100 md:h-full md:max-h-none md:w-96 md:shrink-0 md:border-b-0 md:border-r 2xl:md:w-[28rem] ${WHATSAPP_PANEL_EDGE_CLASS}`}>
        <div className="flex-none px-4 pb-3 pt-4">
          <div className="flex items-center gap-3">
            <FaWhatsapp className="h-7 w-7 flex-shrink-0 text-green-600" />
            <h1 className="text-xl font-semibold tracking-tight text-gray-900">Contacts</h1>
            <button
              type="button"
              className="btn btn-ghost btn-xs ml-auto"
              onClick={() => void connect()}
              disabled={connecting}
            >
              {connecting ? 'Connecting…' : 'Connect'}
            </button>
          </div>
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
            <div className="px-4 py-8 text-center text-sm text-gray-500">No contacts match</div>
          ) : null}
          {visibleThreads.map((thread, index) => {
            const previous = visibleThreads[index - 1];
            const showLine = index === 0 || previous?.lineId !== thread.lineId;
            const line = whatsAppLines.find((item) => item.phoneNumberId === thread.lineId);
            const active = selected?.key === thread.key;
            return (
              <div key={thread.key} className="border-b border-gray-200">
                {showLine && (
                  <div className="sticky top-0 bg-gray-100 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    {line?.display || thread.lineId || 'WhatsApp'}
                  </div>
                )}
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
                  <WhatsAppAvatar name={thread.title} colorSeed={String(thread.contactId || thread.key)} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-gray-900">{thread.title}</span>
                      <span className="ml-auto flex-none text-xs text-gray-400">{formatWhen(thread.latest?.sent_at || null)}</span>
                    </div>
                    {thread.leadPath && thread.leadNumber ? (
                      <Link
                        to={thread.leadPath}
                        onClick={(event) => event.stopPropagation()}
                        className="block truncate font-mono text-[11px] leading-4 text-primary hover:underline"
                      >
                        {thread.leadNumber}
                      </Link>
                    ) : null}
                    <div className="line-clamp-2 text-xs text-gray-500">
                      {thread.latest?.message || thread.latest?.message_type || 'No messages yet'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className={`flex h-full min-w-0 flex-1 flex-col ${WHATSAPP_CHAT_THREAD_BG_CLASS} p-3 xl:p-4`}>
        <div className="wa-chat-sheet relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="absolute inset-x-0 top-0 z-40 flex items-center justify-between bg-white/70 px-3 py-1.5 backdrop-blur-xl supports-[backdrop-filter]:bg-white/55">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FaWhatsapp className="h-5 w-5 flex-shrink-0 text-green-600" />
              {selected && (
                <div className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate text-sm font-semibold text-gray-900">{selected.title}</span>
                  <span className="truncate text-xs text-gray-500">
                    {[selected.detail, selectedLine?.display].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              {selected?.leadPath && selected.leadNumber && (
                <Link to={selected.leadPath} className="btn btn-ghost btn-xs ml-2 shrink-0 font-mono">
                  {selected.leadNumber}
                </Link>
              )}
              {selected?.contactId != null && (
                <Link to={buildContactBridgeRoute(selected.contactId)} className="btn btn-ghost btn-xs shrink-0">
                  Contact board
                </Link>
              )}
            </div>
            <WhatsAppThemeToggle
              isDark={whatsAppTheme.isDark}
              onToggle={whatsAppTheme.toggle}
              className="flex-shrink-0 scale-90"
            />
          </div>
          <div
            className="scrollbar-hide min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pb-4"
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
                        name={speaker}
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
                        <p
                          className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-[17px] leading-snug`}
                          dir={whatsAppComposerDir(message.message || '')}
                          style={{ color: mine ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined }}
                        >
                          {message.message || message.message_type || ''}
                        </p>
                        <div className={WHATSAPP_CHAT_BUBBLE_META_CLASS}>
                          <span>{formatBubbleTime(message.sent_at)}</span>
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
