import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaWhatsapp } from 'react-icons/fa';
import toast from 'react-hot-toast';
import {
  ArrowPathIcon,
  ChatBubbleLeftRightIcon,
  CheckIcon,
  EnvelopeIcon,
  InboxIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  WrenchScrewdriverIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { useAuthContext } from '../contexts/AuthContext';
import { buildApiUrl } from '../lib/api';
import { isCompanyWhatsAppBusinessNumber } from '../lib/whatsappBusinessLine';
import { readWhatsAppSendJson, whatsAppDispatchSucceeded, whatsAppSendResultToast } from '../lib/pexWhatsAppChat';
import {
  WHATSAPP_BUBBLE_TEXT_CLASS,
  WHATSAPP_CHAT_BUBBLE_META_CLASS,
  WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS,
  WHATSAPP_CHAT_THREAD_BG_CLASS,
  WHATSAPP_COMPOSER_FIELD_CLASS,
  WHATSAPP_COMPOSER_SEND_BTN_CLASS,
  WHATSAPP_COMPOSER_TEXTAREA_CLASS,
  WHATSAPP_INCOMING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_BUBBLE_CLASS,
  WHATSAPP_OUTGOING_MESSAGE_GRADIENT,
  WHATSAPP_OUTGOING_TEXT_COLOR,
  growWhatsAppComposerTextarea,
  whatsAppBubbleShapeClass,
  whatsAppChatBubbleAlignClass,
  whatsAppComposerDir,
  whatsAppComposerMaxHeightPx,
} from '../lib/whatsappOutgoingMessageStyle';
import WhatsAppAvatar from '../components/whatsapp/WhatsAppAvatar';
import WhatsAppAiAssistant, { WhatsAppAiOpenButton } from '../components/whatsapp/WhatsAppAiAssistant';
import { mailboxPartyLabel } from '../lib/aiAgentMailbox';
import {
  EmailContentWithErrorHandling,
  emailBodyPlainTextLength,
  ensureFormattedEmailHtml,
  isOfficeEmail,
} from '../components/client-tabs/interactionsEmailViewUtils';
import {
  conversationInQueue,
  conversationMatchesChannel,
  conversationMatchesScope,
  conversationMatchesSearch,
  fetchConversationThread,
  fetchInboxConversations,
  INBOX_DATA_REVISION,
  inboxLoadErrorMessage,
  invalidateInboxCache,
  formatInboxWait,
  inboxCountsFromConversations,
  markConversationRead,
  type InboxChannel,
  type InboxContactScope,
  type InboxConversation,
  type InboxQueueTab,
  type InboxThreadItem,
} from '../lib/communicationsInbox';

const CONTACT_SCOPES: Array<{ id: InboxContactScope; label: string }> = [
  { id: 'all', label: 'All contacts' },
  { id: 'mine', label: 'My contacts' },
];

const QUEUE_TABS: Array<{ id: InboxQueueTab; label: string }> = [
  { id: 'all', label: 'Recent' },
  { id: 'inbox', label: 'Needs attention' },
  { id: 'needs_reply', label: 'Needs reply' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'unread', label: 'Unread' },
];

const CHANNELS: Array<{ id: InboxChannel | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'email', label: 'Email' },
];

function hasHebrew(text: string | null | undefined): boolean {
  return /[\u0590-\u05FF]/.test(String(text || ''));
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatEmailWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function emailSubjectLine(subject?: string | null): string {
  let text = String(subject || '').trim();
  if (!text) return '(no subject)';
  for (let i = 0; i < 8; i += 1) {
    const next = text.replace(/^(re|fw|fwd|aw|sv|vs|antw)\s*:\s*/i, '').trim();
    if (next === text) break;
    text = next;
  }
  return text || '(no subject)';
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function EmailThreadPane({ items, clientName }: { items: InboxThreadItem[]; clientName: string }) {
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center text-sm text-slate-500">
        No emails in this conversation.
      </div>
    );
  }
  const newestFirst = [...items].sort((a, b) => new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime());
  const latest = newestFirst[0];
  const participants = Array.from(
    new Set(
      items
        .map((item) => (item.direction === 'out' ? item.sender : clientName || item.sender))
        .map((name) => String(name || '').trim())
        .filter(Boolean),
    ),
  );
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
      <div className="px-0.5">
        <h2 className="text-base font-bold leading-snug text-slate-900 md:text-lg" dir="auto">
          {emailSubjectLine(latest?.subject)}
        </h2>
        <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
          <span className="shrink-0 font-semibold text-slate-600">Participants:</span>
          <span className="min-w-0 font-medium text-slate-700" dir="auto">
            {participants.join(', ') || '—'}
          </span>
        </div>
      </div>
      {newestFirst.map((item) => (
        <InboxEmailCard key={item.id} item={item} clientName={clientName} />
      ))}
    </div>
  );
}

function InboxEmailCard({ item, clientName }: { item: InboxThreadItem; clientName: string }) {
  const outgoing = item.direction === 'out' || isOfficeEmail(item.fromEmail);
  const senderLabel = String(item.sender || '').trim();
  const personName = outgoing
    ? (senderLabel && senderLabel.toLowerCase() !== clientName.trim().toLowerCase()
        ? senderLabel
        : mailboxPartyLabel(item.fromEmail, senderLabel || 'Team'))
    : clientName || senderLabel || 'Client';
  const from = item.fromEmail || '';
  const recipients = String(item.toEmail || '')
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const raw = item.html || item.content;
  const html = emailBodyPlainTextLength(raw) > 0 ? ensureFormattedEmailHtml(raw) : '';

  return (
    <article className="rounded-xl border border-slate-200/80 bg-white px-3 py-4 shadow-sm md:px-5 md:py-5">
      <div className="mb-3">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-bold uppercase tracking-wide text-white shadow-sm ring-2 ring-white/90 ${
              outgoing ? 'bg-[#4218CC]' : 'bg-emerald-500'
            }`}
            aria-hidden
          >
            {initialsFromName(personName)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="min-w-0 truncate text-sm font-semibold text-gray-900" dir="auto">
                {personName}
              </span>
              <div className="ml-auto flex shrink-0 items-center gap-1.5">
                <span
                  className={`inline-flex shrink-0 items-center justify-center ${
                    outgoing ? 'text-blue-600' : 'text-emerald-600'
                  }`}
                  title={outgoing ? 'Sent' : 'Inbox'}
                  aria-label={outgoing ? 'Sent' : 'Inbox'}
                >
                  {outgoing ? <PaperAirplaneIcon className="h-5 w-5" /> : <InboxIcon className="h-5 w-5" />}
                </span>
                <span className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-600">
                  {formatEmailWhen(item.sentAt)}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-2 flex w-full min-w-0 flex-wrap items-center gap-1.5">
          {from ? (
            <span
              className="inline-flex min-w-0 items-center gap-1 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600"
              dir="ltr"
              title={from}
            >
              <span className="shrink-0 font-semibold text-slate-500">From</span>
              <a href={`mailto:${from}`} className="min-w-0 truncate text-blue-600 underline underline-offset-2 hover:text-blue-800">
                {mailboxPartyLabel(from, from)}
              </a>
            </span>
          ) : null}
          {recipients.length > 0 ? (
            <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600" dir="ltr">
              <span className="shrink-0 font-semibold text-slate-500">To</span>
              <span className="min-w-0 truncate">
                {recipients.map((recipient, idx) => (
                  <span key={`${recipient}-${idx}`}>
                    <a href={`mailto:${recipient}`} className="text-blue-600 underline underline-offset-2 hover:text-blue-800">
                      {mailboxPartyLabel(recipient, recipient)}
                    </a>
                    {idx < recipients.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </span>
            </span>
          ) : null}
        </div>
      </div>
      {html ? (
        <div className="mt-4">
          <EmailContentWithErrorHandling html={html} emailId={item.id} />
        </div>
      ) : (
        <p className="mt-4 whitespace-pre-wrap break-words text-sm text-gray-700" dir="auto">
          {item.content}
        </p>
      )}
    </article>
  );
}

const CommunicationsInboxPage: React.FC = () => {
  const navigate = useNavigate();
  const { userFullName } = useAuthContext();
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const threadScrollRef = useRef<HTMLDivElement>(null);
  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contactScope, setContactScope] = useState<InboxContactScope>('all');
  const [tab, setTab] = useState<InboxQueueTab>('all');
  const [channel, setChannel] = useState<InboxChannel | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [thread, setThread] = useState<InboxThreadItem[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [showReworkModal, setShowReworkModal] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    if (!showReworkModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowReworkModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showReworkModal]);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    invalidateInboxCache();
    try {
      const rows = await fetchInboxConversations();
      setConversations(rows);
      setSelectedKey((prev) => {
        if (prev && rows.some((row) => row.key === prev)) return prev;
        return rows[0]?.key ?? null;
      });
    } catch (err: any) {
      setError(inboxLoadErrorMessage(err));
      setConversations([]);
    } finally {
      setLoading(false);
    }
  }, [INBOX_DATA_REVISION]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const scopedConversations = useMemo(
    () => conversations.filter((row) => conversationMatchesScope(row, contactScope)),
    [conversations, contactScope],
  );

  const counts = useMemo(
    () => inboxCountsFromConversations(scopedConversations),
    [scopedConversations],
  );

  const mineCount = useMemo(
    () => conversations.filter((row) => row.isMine).length,
    [conversations],
  );

  const visible = useMemo(() => {
    return scopedConversations.filter(
      (row) =>
        conversationInQueue(row, tab) &&
        conversationMatchesChannel(row, channel) &&
        conversationMatchesSearch(row, search),
    );
  }, [scopedConversations, tab, channel, search]);

  useEffect(() => {
    if (selectedKey && visible.some((row) => row.key === selectedKey)) return;
    setSelectedKey(visible[0]?.key ?? null);
  }, [visible, selectedKey]);

  const selected = useMemo(
    () => visible.find((row) => row.key === selectedKey) || visible[0] || null,
    [visible, selectedKey],
  );

  useEffect(() => {
    if (!selected) {
      setThread([]);
      return;
    }
    let cancelled = false;
    setThreadLoading(true);
    void fetchConversationThread(selected)
      .then((items) => {
        if (!cancelled) setThread(items);
      })
      .catch(() => {
        if (!cancelled) setThread([]);
      })
      .finally(() => {
        if (!cancelled) setThreadLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.key, INBOX_DATA_REVISION]);

  useEffect(() => {
    setDraft('');
    setAiOpen(false);
  }, [selected?.key]);

  useLayoutEffect(() => {
    if (threadLoading) return;
    const pane = threadScrollRef.current;
    if (!pane) return;
    const pinToLatest = () => {
      pane.scrollTop = selected?.lastChannel === 'email' ? 0 : pane.scrollHeight;
    };
    pinToLatest();
    const frame = requestAnimationFrame(pinToLatest);
    return () => cancelAnimationFrame(frame);
  }, [threadLoading, thread, selected?.key, selected?.lastChannel]);

  const whatsAppWindowClosed = useMemo(() => {
    const lastInbound = [...thread].reverse().find((item) =>
      item.channel === 'whatsapp'
      && item.direction === 'in'
      && isCompanyWhatsAppBusinessNumber(item.businessPhoneNumberId),
    );
    if (!lastInbound) return true;
    return Date.now() - new Date(lastInbound.sentAt).getTime() > 24 * 60 * 60 * 1000;
  }, [thread]);

  const canSendWhatsApp = Boolean(selected?.phone);

  const handleSendWhatsApp = async () => {
    if (!selected || !draft.trim() || sending) return;
    if (!selected.phone) {
      toast.error('This contact has no phone number.');
      return;
    }
    if (whatsAppWindowClosed) {
      toast.error('The 24-hour window is closed on the company number. Use a template from the lead.');
      return;
    }
    const leadId = selected.leadType === 'legacy'
      ? `legacy_${selected.legacyLeadId}`
      : selected.newLeadId;
    if (!leadId) {
      toast.error('This conversation is not linked to a lead.');
      return;
    }
    const text = draft.trim();
    setSending(true);
    try {
      const response = await fetch(buildApiUrl('/api/whatsapp/send-message'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId,
          phoneNumber: selected.phone,
          message: text,
          sender_name: userFullName || 'You',
        }),
      });
      const result = await readWhatsAppSendJson(response);
      if (!whatsAppDispatchSucceeded(response.ok, result)) {
        throw new Error(result.error || 'Failed to send message');
      }
      setDraft('');
      setThread((prev) => [
        ...prev,
        {
          id: `whatsapp-local-${Date.now()}`,
          channel: 'whatsapp',
          direction: 'out',
          sentAt: new Date().toISOString(),
          sender: userFullName || 'You',
          content: text,
          isRead: true,
        },
      ]);
      setConversations((prev) =>
        prev.map((row) =>
          row.key === selected.key
            ? { ...row, lastSnippet: text, lastChannel: 'whatsapp', lastAt: new Date().toISOString(), lastDirection: 'out', needsReply: false, state: 'waiting' }
            : row,
        ),
      );
      toast.success(whatsAppSendResultToast(result));
      if (composerRef.current) {
        growWhatsAppComposerTextarea(composerRef.current, { minPx: 40, maxPx: whatsAppComposerMaxHeightPx(null) });
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleMarkRead = async () => {
    if (!selected) return;
    setMarkingRead(true);
    try {
      await markConversationRead(selected);
      setConversations((prev) =>
        prev.map((row) =>
          row.key === selected.key ? { ...row, unreadCount: 0 } : row,
        ),
      );
      setThread((prev) => prev.map((item) => ({ ...item, isRead: true })));
    } catch (err: any) {
      setError(err?.message || 'Failed to mark as read');
    } finally {
      setMarkingRead(false);
    }
  };

  const openLead = () => {
    if (!selected?.leadIdentifier) return;
    navigate(`/clients/${encodeURIComponent(selected.leadIdentifier)}?tab=interactions`);
  };

  const openWhatsApp = () => {
    if (!selected) return;
    const params = new URLSearchParams({ tab: contactScope === 'mine' ? 'my' : 'all' });
    if (selected.newLeadId) params.set('leadId', selected.newLeadId);
    if (selected.legacyLeadId != null) params.set('legacyId', String(selected.legacyLeadId));
    navigate(`/whatsapp?${params.toString()}`);
  };

  const openEmail = () => {
    if (!selected?.leadIdentifier) return;
    navigate(`/clients/${encodeURIComponent(selected.leadIdentifier)}?tab=interactions`);
  };

  return (
    <div className={`flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden bg-gray-100 p-4 md:p-6 ${aiOpen ? 'md:pr-[28rem]' : ''}`}>
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3 text-gray-900">
            <div className="flex flex-wrap items-center gap-2">
              <InboxIcon className="h-7 w-7" />
              <h1 className="text-2xl font-bold">Communication Inbox</h1>
              <button
                type="button"
                onClick={() => setShowReworkModal(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-amber-800 shadow-sm transition hover:border-amber-300 hover:bg-amber-100"
              >
                <WrenchScrewdriverIcon className="h-3.5 w-3.5" />
                Under construction
              </button>
            </div>
            <div className="flex rounded-full bg-gray-200 p-0.5">
              {CONTACT_SCOPES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                    contactScope === item.id
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                  onClick={() => setContactScope(item.id)}
                >
                  {item.label}
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      contactScope === item.id ? 'bg-gray-100 text-gray-700' : 'text-gray-500'
                    }`}
                  >
                    {item.id === 'all' ? conversations.length : mineCount}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <p className="mt-1 text-sm text-gray-500">
            {contactScope === 'mine'
              ? 'Leads where you have a saved role'
              : 'Recent WhatsApp and email across all contacts'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-4 rounded-2xl bg-white px-4 py-2 text-sm shadow-sm">
            <div>
              <div className="text-lg font-bold text-gray-900">{counts.needsReply}</div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500">Needs reply</div>
            </div>
            <div>
              <div className="text-lg font-bold text-gray-900">{counts.unread}</div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500">Unread</div>
            </div>
            <div>
              <div className="text-lg font-bold text-gray-900">{counts.waiting}</div>
              <div className="text-[11px] uppercase tracking-wide text-gray-500">Waiting</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              invalidateInboxCache();
              void loadInbox();
            }}
            disabled={loading}
          >
            <ArrowPathIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {QUEUE_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                tab === item.id ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
              }`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="relative w-full max-w-md">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, lead #, phone, email, message"
            className="input input-bordered h-11 w-full rounded-full bg-white pl-10"
          />
        </label>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {CHANNELS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rounded-full px-3 py-1 text-sm font-medium ${
              channel === item.id ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
            }`}
            onClick={() => setChannel(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error ? (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        <div className="flex max-h-[38vh] w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm lg:max-h-none lg:w-96 lg:max-w-none">
          <div className="border-b border-gray-100 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Conversations
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-16">
                <span className="loading loading-spinner loading-md text-primary" />
              </div>
            ) : visible.length === 0 ? (
              <div className="px-6 py-16 text-center text-sm text-gray-500">
                No conversations in this view. Switch to All, or choose another channel.
              </div>
            ) : (
              visible.map((row) => {
                const active = selected?.key === row.key;
                return (
                  <button
                    key={row.key}
                    type="button"
                    onClick={() => setSelectedKey(row.key)}
                    className={`block w-full border-b border-gray-50 px-4 py-3 text-left transition ${
                      active ? 'bg-indigo-50' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-gray-900">{row.leadName}</div>
                        <div className="mt-0.5 truncate text-xs text-gray-500">
                          {row.lastChannel === 'email' ? 'Email' : 'WhatsApp'}
                          {row.leadNumber ? ` • #${row.leadNumber}` : ''}
                        </div>
                      </div>
                      <div className="shrink-0 text-xs text-gray-400">{formatWhen(row.lastAt)}</div>
                    </div>
                    <p
                      className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-gray-600"
                      dir={hasHebrew(row.lastSnippet) ? 'rtl' : 'ltr'}
                      style={{ textAlign: hasHebrew(row.lastSnippet) ? 'right' : 'left' }}
                    >
                      {row.lastSnippet}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                      {row.unreadCount > 0 ? (
                        <span className="rounded-full bg-blue-100 px-2 py-0.5 text-blue-700">
                          {row.unreadCount} new
                        </span>
                      ) : null}
                      {row.needsReply ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">Needs reply</span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">Waiting</span>
                      )}
                      {row.needsReply && formatInboxWait(row.waitingMs) ? (
                        <span className="text-gray-500">{formatInboxWait(row.waitingMs)}</span>
                      ) : null}
                      {contactScope === 'all' && row.isMine ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">Mine</span>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className={`flex min-h-0 min-w-0 flex-1 justify-center rounded-2xl ${selected?.lastChannel === 'email' ? 'bg-slate-100' : WHATSAPP_CHAT_THREAD_BG_CLASS}`}>
          {!selected ? (
            <div className="flex flex-1 items-center justify-center text-sm text-gray-500">
              Select a conversation
            </div>
          ) : selected.lastChannel === 'email' ? (
            <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-sm">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
                <div className="flex min-w-0 items-center gap-2">
                  <EnvelopeIcon className="h-5 w-5 shrink-0 text-slate-500" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-sm font-semibold text-gray-900">{selected.leadName}</div>
                    <div className="truncate text-xs text-gray-500">
                      {[selected.leadNumber ? `#${selected.leadNumber}` : '', selected.email || ''].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => void handleMarkRead()}
                    disabled={markingRead || selected.unreadCount === 0}
                  >
                    <CheckIcon className="h-4 w-4" />
                    Read
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={openLead}>
                    Open lead
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={openEmail}>
                    <EnvelopeIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div ref={threadScrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-100 px-3 py-4 md:px-5">
                {threadLoading ? (
                  <div className="flex justify-center py-16">
                    <span className="loading loading-spinner loading-md text-primary" />
                  </div>
                ) : (
                  <EmailThreadPane items={thread.filter((item) => item.channel === 'email')} clientName={selected.leadName} />
                )}
              </div>
            </div>
          ) : (
            <div className="wa-chat-sheet flex h-full w-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-100 bg-white/80 px-3 py-2 backdrop-blur">
                <div className="flex min-w-0 items-center gap-2">
                  <FaWhatsapp className="h-5 w-5 shrink-0 text-green-600" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-sm font-semibold text-gray-900">{selected.leadName}</div>
                    <div className="truncate text-xs text-gray-500">
                      {[selected.leadNumber ? `#${selected.leadNumber}` : '', selected.phone || ''].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => void handleMarkRead()}
                    disabled={markingRead || selected.unreadCount === 0}
                  >
                    <CheckIcon className="h-4 w-4" />
                    Read
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={openLead}>
                    Open lead
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={openWhatsApp}>
                    <ChatBubbleLeftRightIcon className="h-4 w-4" />
                  </button>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={openEmail}>
                    <EnvelopeIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div ref={threadScrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-white px-4 py-4">
                {threadLoading ? (
                  <div className="flex justify-center py-16">
                    <span className="loading loading-spinner loading-md text-primary" />
                  </div>
                ) : thread.length === 0 ? (
                  <div className="py-16 text-center text-sm text-gray-500">No messages in this conversation.</div>
                ) : (
                  thread.filter((item) => item.channel === 'whatsapp').map((item) => {
                    const mine = item.direction === 'out';
                    return (
                      <div key={item.id} className={`flex w-full items-end gap-3 ${mine ? 'justify-end' : 'justify-start'}`}>
                        {!mine && (
                          <WhatsAppAvatar name={selected.leadName} colorSeed={selected.key} size="sm" />
                        )}
                        <div
                          className={`${WHATSAPP_CHAT_BUBBLE_WIDTH_CLASS} ${whatsAppChatBubbleAlignClass(mine ? 'out' : 'in')} ${whatsAppBubbleShapeClass(mine ? 'out' : 'in')} ${
                            mine ? WHATSAPP_OUTGOING_BUBBLE_CLASS : WHATSAPP_INCOMING_BUBBLE_CLASS
                          }`}
                          style={mine ? { background: WHATSAPP_OUTGOING_MESSAGE_GRADIENT } : undefined}
                        >
                          <p
                            className={`${WHATSAPP_BUBBLE_TEXT_CLASS} text-[17px] leading-snug`}
                            dir={whatsAppComposerDir(item.content)}
                            style={{ color: mine ? WHATSAPP_OUTGOING_TEXT_COLOR : undefined }}
                          >
                            {item.content}
                          </p>
                          <div className={WHATSAPP_CHAT_BUBBLE_META_CLASS}>
                            <span>{formatWhen(item.sentAt)}</span>
                          </div>
                        </div>
                        {mine && (
                          <WhatsAppAvatar name={item.sender || userFullName || 'You'} colorSeed={item.sender || 'staff'} size="sm" />
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              {canSendWhatsApp ? (
                <form
                  className="wa-composer-dock shrink-0 bg-white px-4 pb-4 pt-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleSendWhatsApp();
                  }}
                >
                  {whatsAppWindowClosed ? (
                    <p className="mb-2 text-xs text-amber-800">
                      The company number’s 24-hour window is closed. AI can still answer, and a free-text WhatsApp message cannot be sent.
                    </p>
                  ) : null}
                  <div className="flex items-end gap-2">
                    <div className={WHATSAPP_COMPOSER_FIELD_CLASS}>
                      <textarea
                        ref={composerRef}
                        value={draft}
                        rows={1}
                        disabled={sending || whatsAppWindowClosed}
                        placeholder={whatsAppWindowClosed ? 'Window closed' : 'Type a message...'}
                        dir={whatsAppComposerDir(draft)}
                        onChange={(event) => {
                          setDraft(event.target.value);
                          growWhatsAppComposerTextarea(event.target, { minPx: 40, maxPx: whatsAppComposerMaxHeightPx(null) });
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.shiftKey) {
                            event.preventDefault();
                            void handleSendWhatsApp();
                          }
                        }}
                        className={WHATSAPP_COMPOSER_TEXTAREA_CLASS}
                        style={{ minHeight: 40, maxHeight: whatsAppComposerMaxHeightPx(null) }}
                      />
                      <WhatsAppAiOpenButton compact onClick={() => setAiOpen(true)} disabled={!selected} />
                    </div>
                    <button
                      type="submit"
                      disabled={!draft.trim() || sending || whatsAppWindowClosed}
                      className={`${WHATSAPP_COMPOSER_SEND_BTN_CLASS} h-10 w-10 min-h-10 min-w-10`}
                      style={{ background: '#000000', borderColor: 'transparent' }}
                      title="Send WhatsApp message"
                    >
                      {sending ? <span className="loading loading-spinner loading-sm" /> : <PaperAirplaneIcon className="h-5 w-5" />}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="shrink-0 border-t border-gray-100 px-4 py-3 text-xs text-gray-500">
                  This conversation has no phone number, so a WhatsApp reply cannot be sent from here.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <WhatsAppAiAssistant
        isOpen={aiOpen}
        onClose={() => setAiOpen(false)}
        draft={draft}
        onDraftChange={setDraft}
        windowClosed={whatsAppWindowClosed}
        clientName={selected?.leadName}
        leadNumber={selected?.leadNumber}
        leadId={selected?.leadType === 'legacy' ? String(selected.legacyLeadId || '') : selected?.newLeadId}
        isLegacy={selected?.leadType === 'legacy'}
        category={selected?.category}
        messages={thread.filter((item) => item.channel === 'whatsapp').map((item) => ({
          direction: item.direction,
          message: item.content,
        }))}
      />

      {showReworkModal ? (
        <dialog className="modal modal-open" aria-labelledby="inbox-rework-title">
          <div className="modal-box max-w-lg overflow-hidden p-0">
            <button
              type="button"
              className="btn btn-circle btn-ghost btn-sm absolute right-3 top-3 z-10 bg-white/80"
              onClick={() => setShowReworkModal(false)}
              aria-label="Close"
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
            <img
              src="/communications-inbox-under-construction.png"
              alt=""
              className="h-56 w-full object-cover object-center"
            />
            <div className="space-y-3 px-6 py-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Under construction</p>
              <h3 id="inbox-rework-title" className="text-xl font-bold text-gray-900">
                This inbox is being reworked
              </h3>
              <p className="text-sm leading-relaxed text-gray-600">
                Communication Inbox is getting a new layout and faster queues for WhatsApp and email.
                You can still use it, but some views may change while we rebuild it.
              </p>
              <div className="pt-1">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowReworkModal(false)}>
                  Got it
                </button>
              </div>
            </div>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button type="button" onClick={() => setShowReworkModal(false)}>
              close
            </button>
          </form>
        </dialog>
      ) : null}
    </div>
  );
};

export default CommunicationsInboxPage;
