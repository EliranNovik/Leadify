import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { extractParenthesizedSourceCode } from '../lib/whatsappInboundSourceCode';
import { fetchAiMessageSuggestion } from '../lib/aiMessageSuggestion';
import { toast } from 'react-hot-toast';
import { buildOutgoingHtmlWithSignature } from '../lib/emailSignature';
import { convertBodyToHtml, formatPlainEmailParagraphs, htmlToEmailDraftText } from '../lib/emailBodyHtml';
import ContractAiReviewPanel, { type ContractAiReviewMessage } from '../components/ContractAiReviewPanel';
import { resolveLeadIdForComposeAi, runEmailComposeAiChat } from '../lib/emailComposeAiChat';
import { EMAIL_AI_QUICK_ACTIONS } from '../lib/aiProfessionalWriting';
import { useComposeAiTypewriter } from '../components/signature/ComposeAiEmptyPrompt';
import { scopeEmailAiRemarksToSelection } from '../lib/emailWritingQuality';
import { sendEmailViaBackend, downloadAttachmentFromBackend, fetchEmailBodyFromBackend } from '../lib/mailboxApi';
import EmailSentSuccessModal from '../components/EmailSentSuccessModal';
import { ComposeAttachmentPreviews } from '../components/signature/ComposeAttachmentPreviews';
import { fetchHeaderOfficeInboxUnreadEmails } from '../lib/headerEmailNotifications';
import { isUsableEmployeePhotoUrl, resolveEmployeePhotoUrl } from '../lib/employeePhotoUrl';
import {
  AI_AGENT_DISPLAY_NAME,
  AI_AGENT_EMAIL,
  AI_AGENT_EMPLOYEE_ID,
  isAiAgentEmail,
} from '../lib/aiAgentMailbox';
import { usePersistedState } from '../hooks/usePersistedState';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import {
  readEmailSidepanelCache,
  writeEmailSidepanelCache,
  invalidateEmailSidepanelCache,
} from '../lib/interactions/emailSidepanelCache';
import { applyCachedEmailBody, readCachedEmailBody, rememberEmailBody } from '../lib/emailBodyCache';
import WhatsAppDoubleCheckIcon from '../components/whatsapp/WhatsAppDoubleCheckIcon';
import EmailIntakeChrome from '../components/email/EmailIntakeChrome';
import {
  fetchEmailIntakeRuntime,
  postEmailIntakeAction,
  type EmailIntakeRuntime,
} from '../lib/emailIntakeApi';
import {
  MagnifyingGlassIcon,
  XMarkIcon,
  PhoneIcon,
  UserPlusIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  DocumentTextIcon,
  ChevronDownIcon,
  UserGroupIcon,
  LinkIcon,
  EnvelopeIcon,
  PaperAirplaneIcon,
  PaperClipIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  InboxIcon,
  ArchiveBoxIcon,
  ArchiveBoxArrowDownIcon,
  NoSymbolIcon,
  FolderIcon,
  FolderPlusIcon,
  ChevronLeftIcon,
  EllipsisHorizontalIcon,
  PencilSquareIcon,
} from '@heroicons/react/24/outline';
import {
  EmailContentWithErrorHandling,
  fileAttachmentsForUi,
  formatEmailHtmlForReadingPane,
  sanitizeEmailHtml,
} from '../components/client-tabs/interactionsEmailViewUtils';
import { dedupeEmailsForSidepanel } from '../lib/interactions/emailFilters';
import {
  ALWAYS_VISIBLE_TEST_EMAILS,
  isAlwaysVisibleEmailLeadsSender,
  keepAlwaysVisibleTestEmailRow,
  keepEmailLeadsThreadItem,
  startOfTodayOfficeIso,
} from '../lib/emailLeadsTestSenders';
import {
  archiveEmailLeadSender,
  fetchArchivedEmailLeadSenders,
  isMissingEmailLeadsRelation,
  unarchiveEmailLeadSender,
} from '../lib/emailLeadsArchive';
import {
  blockEmailLeadSender,
  fetchBlockedEmailSenders,
} from '../lib/blockedEmailSenders';
import {
  createEmailLeadFolder,
  fetchEmailLeadFolderItems,
  fetchEmailLeadFolders,
  moveEmailLeadToFolder,
  renameEmailLeadFolder,
  type EmailLeadFolder,
} from '../lib/emailLeadFolders';

type EmailReadFilter = 'all' | 'unread' | 'read';

const OFFICE_INBOX_EMAIL = 'office@lawoffice.org.il';
const OFFICE_INBOX_CACHE_KEY = 'office-inbox:leads';
const THREAD_CACHE_TTL_MS = 30 * 60 * 1000;
const officeThreadCacheKey = (senderEmail: string) =>
  `office-thread:${String(senderEmail || '').toLowerCase().trim()}`;

function readOfficeThreadCache(senderEmail: string): EmailMessage[] | null {
  return readEmailSidepanelCache<EmailMessage[]>(officeThreadCacheKey(senderEmail), THREAD_CACHE_TTL_MS);
}

function withCachedThreadBodies(messages: EmailMessage[]): EmailMessage[] {
  return messages.map((message) => applyCachedEmailBody(message));
}

function persistOfficeThreadCache(senderEmail: string, messages: EmailMessage[]): void {
  writeEmailSidepanelCache(officeThreadCacheKey(senderEmail), withCachedThreadBodies(messages));
}

function leadMatchesReadFilter(lead: { unread_count?: number }, filter: EmailReadFilter): boolean {
  if (filter === 'all') return true;
  const unread = lead.unread_count || 0;
  if (filter === 'unread') return unread > 0;
  return unread === 0;
}

function emailRowTouchesOfficeInbox(row: Record<string, unknown> | null | undefined): boolean {
  if (!row) return false;
  const recipients = String(row.recipient_list || '').toLowerCase();
  const sender = String(row.sender_email || '').toLowerCase();
  if (recipients.includes(OFFICE_INBOX_EMAIL)) return true;
  if (sender.endsWith('@lawoffice.org.il')) return true;
  return false;
}

function emailRowTouchesSender(
  row: Record<string, unknown> | null | undefined,
  senderEmail: string,
): boolean {
  const needle = String(senderEmail || '')
    .toLowerCase()
    .trim();
  if (!row || !needle) return false;
  const sender = String(row.sender_email || '')
    .toLowerCase()
    .trim();
  const recipients = String(row.recipient_list || '').toLowerCase();
  return sender === needle || recipients.includes(needle);
}

interface EmailLead {
  id: string;
  sender_name: string;
  sender_email: string;
  message_count: number;
  unread_count: number;
  last_message_at: string;
  last_subject: string;
  last_message_preview: string;
  /** Inbox rows for this sender from the sidepanel fetch (avoids re-querying emails). */
  recentEmails?: any[];
}

type OfficeInboxCache = {
  leads: EmailLead[];
  emails: any[];
};

interface EmailMessage {
  id: string;
  message_id: string;
  db_id?: string | number;
  subject: string;
  body_html: string | null;
  body_preview: string | null;
  sender_name: string;
  sender_email: string;
  recipient_list: string;
  sent_at: string;
  direction: 'incoming' | 'outgoing';
  attachments?: any[];
  fullBodyLoaded?: boolean;
  bodyLoadFailed?: boolean;
}

/** Hebrew + common Hebrew presentation forms in HTML email */
const HEBREW_CHAR_RE = /[\u0590-\u05FF\uFB1D-\uFB4F]/;

function stripTagsForRtl(text: string) {
  return (text || '').replace(/<[^>]*>/g, ' ');
}

/** True if any snippet contains Hebrew — used for RTL / logical end alignment of email boxes */
function emailContentLikelyHebrew(...parts: (string | null | undefined)[]) {
  const combined = parts.filter(Boolean).join('\n');
  const plain = stripTagsForRtl(combined);
  return plain.trim().length > 0 && HEBREW_CHAR_RE.test(plain);
}

/** Sidepanel subject line — keep list scannable */
function truncateSidepanelTitle(value: string | null | undefined, max = 20): string {
  const text = String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return 'No Subject';
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

const OFFICE_THREAD_LIST_SELECT =
  'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, attachments, client_id, legacy_id, contact_id';

/** Exact sender_email values for indexed lookups (never use ILIKE on this table). */
function senderEmailLookupValues(email: string | null | undefined): string[] {
  const raw = String(email || '').trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  return Array.from(new Set([raw, lower]));
}

function toNumericEmailIds(values: unknown[]): number[] {
  return Array.from(
    new Set(
      values
        .map((value) => {
          if (typeof value === 'number' && Number.isFinite(value)) return value;
          const text = String(value ?? '').trim();
          if (!text || text.startsWith('local-') || !/^\d+$/.test(text)) return null;
          const numeric = Number(text);
          return Number.isSafeInteger(numeric) ? numeric : null;
        })
        .filter((value): value is number => value != null),
    ),
  );
}

function threadEmailIds(lead: EmailLead | null | undefined, openMessages: Array<{ id?: string | number | null; db_id?: string | number | null }>): number[] {
  return toNumericEmailIds([
    ...((lead?.recentEmails || []).map((email: { id?: unknown }) => email?.id)),
    ...openMessages.map((message) => message.db_id ?? message.id),
  ]);
}

async function linkSenderEmailsToLead({
  senderEmail,
  knownIds,
  clientId = null,
  legacyId = null,
}: {
  senderEmail: string;
  knownIds: number[];
  clientId?: string | null;
  legacyId?: string | number | null;
}) {
  const patch = { client_id: clientId, legacy_id: legacyId };
  if (knownIds.length > 0) {
    const { error } = await supabase.from('emails').update(patch).in('id', knownIds);
    if (error) return error;
  }
  const lookupValues = senderEmailLookupValues(senderEmail);
  if (!lookupValues.length) return null;
  const { error } = await supabase
    .from('emails')
    .update(patch)
    .in('sender_email', lookupValues)
    .eq('direction', 'incoming')
    .is('client_id', null)
    .is('legacy_id', null);
  return error;
}

function normalizeSenderEmail(email: string | null | undefined): string {
  return String(email || '')
    .toLowerCase()
    .trim();
}

function emailRowLinkedToLead(row: {
  client_id?: unknown;
  legacy_id?: unknown;
  contact_id?: unknown;
} | null | undefined): boolean {
  if (!row) return false;
  if (row.client_id != null && String(row.client_id).trim() !== '') return true;
  if (row.legacy_id != null && String(row.legacy_id).trim() !== '') return true;
  if (row.contact_id != null && String(row.contact_id).trim() !== '') return true;
  return false;
}

function emailEnteredOfficeInbox(row: {
  recipient_list?: unknown;
  direction?: unknown;
} | null | undefined): boolean {
  if (!row) return false;
  if (String(row.direction || 'incoming').toLowerCase() === 'outgoing') return false;
  return String(row.recipient_list || '')
    .toLowerCase()
    .includes(OFFICE_INBOX_EMAIL);
}

async function findSenderEmailsAlreadyInCrm(senderEmails: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(senderEmails.map(normalizeSenderEmail).filter(Boolean)));
  const matched = new Set<string>();
  if (!unique.length) return matched;

  const absorb = (rows: Array<{ email?: string | null }> | null | undefined) => {
    (rows || []).forEach((row) => {
      const email = normalizeSenderEmail(row?.email);
      if (email) matched.add(email);
    });
  };

  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const { data: rpcData, error: rpcError } = await supabase.rpc('sync_lookup_addresses', {
      p_emails: chunk,
    });
    if (!rpcError && rpcData) {
      const parsed = typeof rpcData === 'string' ? JSON.parse(rpcData) : rpcData;
      absorb(parsed?.leads);
      absorb(parsed?.legacy);
      absorb(parsed?.contacts);
      continue;
    }

    const lookupValues = Array.from(new Set(chunk.flatMap((email) => senderEmailLookupValues(email))));
    const [newLeads, legacyLeads, contacts] = await Promise.all([
      supabase.from('leads').select('email').in('email', lookupValues),
      supabase.from('leads_lead').select('email').in('email', lookupValues),
      supabase.from('leads_contact').select('email').in('email', lookupValues),
    ]);
    absorb(newLeads.data);
    absorb(legacyLeads.data);
    absorb(contacts.data);
  }

  return matched;
}

async function filterPotentialNewClientOfficeEmails<T extends {
  sender_email?: string | null;
  recipient_list?: unknown;
  direction?: unknown;
  sent_at?: string | null;
  client_id?: unknown;
  legacy_id?: unknown;
  contact_id?: unknown;
}>(rows: T[]): Promise<T[]> {
  const officeRows = (rows || []).filter((row) => (
    emailEnteredOfficeInbox(row)
    && keepAlwaysVisibleTestEmailRow(row)
    && (isAlwaysVisibleEmailLeadsSender(row.sender_email) || !emailRowLinkedToLead(row))
  ));
  const linkedSenders = new Set(
    (rows || [])
      .filter((row) => emailRowLinkedToLead(row) && !isAlwaysVisibleEmailLeadsSender(row.sender_email))
      .map((row) => normalizeSenderEmail(row.sender_email))
      .filter(Boolean),
  );
  const crmSenders = await findSenderEmailsAlreadyInCrm(
    officeRows
      .map((row) => String(row.sender_email || ''))
      .filter((email) => !isAlwaysVisibleEmailLeadsSender(email)),
  );
  return officeRows.filter((row) => {
    const sender = normalizeSenderEmail(row.sender_email);
    if (isAlwaysVisibleEmailLeadsSender(sender)) {
      return Boolean(sender) && keepAlwaysVisibleTestEmailRow(row);
    }
    return sender && !linkedSenders.has(sender) && !crmSenders.has(sender);
  });
}

async function fetchAlwaysVisibleTestOfficeEmails(): Promise<any[]> {
  const sinceIso = startOfTodayOfficeIso();
  const rows: any[] = [];
  for (const sender of ALWAYS_VISIBLE_TEST_EMAILS) {
    const { data, error } = await supabase
      .from('emails')
      .select(
        'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, is_read, client_id, legacy_id, contact_id',
      )
      .eq('sender_email', sender)
      .eq('direction', 'incoming')
      .gte('sent_at', sinceIso)
      .order('sent_at', { ascending: false })
      .limit(40);
    if (error) {
      console.warn('Test email lead lookup failed:', error.message);
      continue;
    }
    rows.push(...(data || []).filter((row) => (
      keepAlwaysVisibleTestEmailRow(row)
      && (emailEnteredOfficeInbox(row) || isAlwaysVisibleEmailLeadsSender(row.sender_email))
    )));
  }
  return rows;
}

function groupOfficeEmailsIntoLeads(emailsData: any[], isEmailBlocked: (email: string) => boolean): EmailLead[] {
  const leadsMap = new Map<string, EmailLead>();
  (emailsData || []).forEach((email: any) => {
    const senderEmail = normalizeSenderEmail(email.sender_email);
    if (!senderEmail || isEmailBlocked(senderEmail)) return;
    if (!leadsMap.has(senderEmail)) {
      leadsMap.set(senderEmail, {
        id: senderEmail,
        sender_name: email.sender_name || senderEmail.split('@')[0],
        sender_email: email.sender_email || senderEmail,
        message_count: 0,
        unread_count: 0,
        last_message_at: email.sent_at,
        last_subject: email.subject || 'No Subject',
        last_message_preview: email.body_preview || '',
        recentEmails: [],
      });
    }
    const lead = leadsMap.get(senderEmail)!;
    lead.recentEmails = lead.recentEmails || [];
    lead.recentEmails.push(email);
    lead.message_count++;
    if (!email.is_read) lead.unread_count++;
    if (new Date(email.sent_at) > new Date(lead.last_message_at)) {
      lead.last_message_at = email.sent_at;
      lead.last_subject = email.subject || 'No Subject';
      lead.last_message_preview = email.body_preview || email.body_html || '';
    }
  });
  return Array.from(leadsMap.values()).sort(
    (a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime(),
  );
}

function plainEmailText(value: string | null | undefined): string {
  return String(value || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, digits) => {
      const code = Number(digits);
      return Number.isFinite(code) ? String.fromCharCode(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

type EntryEmailSnippet = {
  sent_at?: string | null;
  direction?: string | null;
  sender_email?: string | null;
  subject?: string | null;
  body_html?: string | null;
  body_preview?: string | null;
  id?: string | number | null;
  db_id?: string | number | null;
};

function localEntryEmailSourceText(lead: EmailLead, openMessages: EntryEmailSnippet[]): string {
  const sender = lead.sender_email.toLowerCase().trim();
  const rows: Array<{ sentAt: number; subject: string; body: string }> = [];
  const push = (row: EntryEmailSnippet) => {
    if (String(row.direction || 'incoming').toLowerCase() === 'outgoing') return;
    const who = String(row.sender_email || sender).toLowerCase().trim();
    if (who && who !== sender) return;
    const sentAt = new Date(String(row.sent_at || '')).getTime();
    rows.push({
      sentAt: Number.isFinite(sentAt) ? sentAt : Number.MAX_SAFE_INTEGER,
      subject: String(row.subject || ''),
      body: plainEmailText(row.body_html || row.body_preview),
    });
  };
  openMessages.forEach(push);
  (lead.recentEmails || []).forEach((email) => push(email));
  rows.sort((a, b) => a.sentAt - b.sentAt);
  const first = rows[0];
  if (!first) return '';
  return `${first.subject}\n${first.body}`;
}

/** The client's first email to the office inbox, subject plus body. */
async function entryEmailSourceText(lead: EmailLead, openMessages: EntryEmailSnippet[]): Promise<string> {
  const local = localEntryEmailSourceText(lead, openMessages);
  if (local.trim()) return local;

  const { data } = await supabase
    .from('emails')
    .select('id, subject, body_preview, sent_at, recipient_list, sender_email')
    .eq('direction', 'incoming')
    .in('sender_email', senderEmailLookupValues(lead.sender_email))
    .order('sent_at', { ascending: true })
    .limit(8);
  const stored =
    (data || []).find((row) =>
      String(row.recipient_list || '').toLowerCase().includes(OFFICE_INBOX_EMAIL),
    ) || (data || [])[0];
  if (!stored) return '';
  return `${stored.subject || ''}\n${plainEmailText(stored.body_preview)}`;
}

async function resolveActiveLeadSource(code: number): Promise<{ id: number; name: string } | null> {
  const { data, error } = await supabase
    .from('misc_leadsource')
    .select('id, name')
    .eq('code', code)
    .eq('active', true)
    .maybeSingle();
  if (error) {
    console.error('Email source-code lookup failed:', error);
    return null;
  }
  if (data?.id == null) return null;
  return { id: Number(data.id), name: data.name || 'Email' };
}

function asJsonArray<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function looksLikeEmailHtml(value: string | null | undefined): boolean {
  const s = String(value || '').trim();
  if (!s) return false;
  return /<\/?[a-z][\s\S]*>/i.test(s) || /&lt;\/?[a-z]/i.test(s);
}

const EMAIL_THREAD_PREVIEW_CHARS = 500;

function emailPlainLength(value: string | null | undefined): number {
  return plainEmailText(value).length;
}

function messageNeedsFullBody(message: {
  body_html?: string | null;
  body_preview?: string | null;
  fullBodyLoaded?: boolean;
  bodyLoadFailed?: boolean;
}): boolean {
  if (message.fullBodyLoaded || message.bodyLoadFailed) return false;
  if (readCachedEmailBody(message)?.fullBodyLoaded) return false;
  return !String(message.body_html || '').trim();
}

function storedBodyLooksComplete(html: string, _preview?: string | null): boolean {
  return Boolean(String(html || '').trim());
}

function preferHydratedMessage(current: EmailMessage, incoming: EmailMessage): EmailMessage {
  const currentHasBody = Boolean(String(current.body_html || '').trim());
  const incomingHasBody = Boolean(String(incoming.body_html || '').trim());
  if ((current.fullBodyLoaded || currentHasBody) && !incoming.fullBodyLoaded && !incomingHasBody) {
    return {
      ...incoming,
      body_html: current.body_html,
      body_preview: current.body_preview || incoming.body_preview,
      fullBodyLoaded: true,
      attachments: current.attachments?.length ? current.attachments : incoming.attachments,
    };
  }
  const currentLen = emailPlainLength(current.body_html || current.body_preview);
  const incomingLen = emailPlainLength(incoming.body_html || incoming.body_preview);
  if (currentLen > incomingLen + 20) {
    return {
      ...incoming,
      body_html: current.body_html || incoming.body_html,
      body_preview: current.body_preview || incoming.body_preview,
      fullBodyLoaded: current.fullBodyLoaded || incoming.fullBodyLoaded,
      attachments: current.attachments?.length ? current.attachments : incoming.attachments,
    };
  }
  return incoming;
}

function mergeMessagesPreservingBodies(incoming: EmailMessage[], current: EmailMessage[]): EmailMessage[] {
  if (!current.length) return incoming;
  const byKey = new Map<string, EmailMessage>();
  current.forEach((message) => {
    byKey.set(String(message.message_id || message.db_id || message.id), message);
  });
  return incoming.map((message) => {
    const existing = byKey.get(String(message.message_id || message.db_id || message.id));
    return existing ? preferHydratedMessage(existing, message) : message;
  });
}

function keepSelectedLead(prev: EmailLead | null, leadsList: EmailLead[]): EmailLead | null {
  if (!prev) return prev;
  const next = leadsList.find((lead) => lead.id === prev.id);
  if (!next) return null;
  if (
    prev.last_message_at === next.last_message_at &&
    prev.unread_count === next.unread_count &&
    prev.message_count === next.message_count &&
    prev.last_subject === next.last_subject &&
    prev.sender_name === next.sender_name
  ) {
    return prev;
  }
  return next;
}

function dedupeThreadMessages(rows: EmailMessage[]): EmailMessage[] {
  return dedupeEmailsForSidepanel(rows).sort(
    (a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime(),
  );
}

function decodeBasicHtmlEntities(text: string): string {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function htmlOrTextToPlainLines(content: string): string {
  let s = String(content || '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeBasicHtmlEntities(s);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Keep only the client's new text in a received email, without the quoted office reply. */
function stripQuotedEmailReply(content: string): string {
  let html = String(content || '');
  html = html.replace(/<blockquote\b[\s\S]*$/i, '');
  html = html.replace(
    /<div\b[^>]*(?:gmail_quote|gmail_extra|yahoo_quoted|moz-cite-prefix|OutlookMessageHeader|divRplyFwdMsg)[^>]*>[\s\S]*$/i,
    '',
  );

  const plain = htmlOrTextToPlainLines(html);
  const cutAt = plain.search(
    /(?:^|\n)\s*(?:On\s.+wrote:|בתאריך\s.+כתב|-----Original Message-----|-----Ursprüngliche Nachricht-----|From:\s.+\nSent:\s|De\s*:\s.+\nEnvoyé\s*:)/i,
  );
  const clientText = (cutAt >= 0 ? plain.slice(0, cutAt) : plain)
    .replace(/\n(?:&gt;|>).*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return clientText || plain;
}

/** Clean breaklines for sent/outgoing reading pane (collapse junk <br>, keep real paragraphs). */
function cleanOutgoingBreaklines(content: string): string {
  let s = String(content || '');
  s = s.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Normalize break tags to newlines first
  s = s.replace(/<br\s*\/?\s*>/gi, '\n');
  s = s.replace(/<\/(p|div)>/gi, '\n');
  s = s.replace(/<(p|div)[^>]*>/gi, '');
  // If still mostly plain / lightly tagged, strip remaining tags for clean line layout
  if (!/<(table|img|ul|ol|a)\b/i.test(s)) {
    s = s.replace(/<[^>]+>/g, '');
  }
  s = decodeBasicHtmlEntities(s);
  // Collapse spaces on each line, then collapse 3+ newlines to a single blank line
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

function linkifyPlainUrls(text: string): string {
  return String(text || '').replace(
    /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi,
    (raw) => {
      let url = raw;
      let trailing = '';
      while (/[.,);:!?]$/.test(url)) {
        trailing = `${url.slice(-1)}${trailing}`;
        url = url.slice(0, -1);
      }
      const href = url.startsWith('http') ? url : `https://${url}`;
      return `<a href="${href}" target="_blank" rel="noopener noreferrer">${url}</a>${trailing}`;
    },
  );
}

const SIGNATURE_HTML_MARKER_RE =
  /<(?:div|table)\b[^>]*(?:data-email-signature=["']?1["']?|class=["'][^"']*\bemail-signature-(?:split|block)\b)/i;

function isWhatsAppCtaLine(line: string): boolean {
  return /whatsapp/i.test(line) || /wa\.me\//i.test(line) || /55-278-0162/.test(line);
}

function isDisclaimerLine(line: string): boolean {
  return /confidential|attorney-client privilege|intended recipient|unauthorized|privileged and confidential/i.test(
    line,
  );
}

function isSignatureContactLine(line: string): boolean {
  const text = String(line || '').trim();
  if (!text) return false;
  return (
    /(?:www\.)?lawoffice\.org\.il(?:\/\S*)?/i.test(text) ||
    /[A-Z0-9._%+-]+@lawoffice\.org\.il/i.test(text) ||
    /\b(Paralegal|Attorney|Advocate|Lawyer|Partner|Legal Assistant|Case Manager|Intake Assistant)\b/i.test(
      text,
    ) ||
    /^Ai Agent$/i.test(text) ||
    /Rogovin Tidhar|Menachem Begin/i.test(text) ||
    isDisclaimerLine(text)
  );
}

function isShortSignatureHeaderLine(line: string): boolean {
  const text = String(line || '').trim();
  if (!text || text.length > 70) return false;
  if (/[.!?]$/.test(text)) return false;
  if (isWhatsAppCtaLine(text)) return false;
  return true;
}

/** Peel the trailing office/employee signature, including the disclaimer, from plain lines. */
function peelTrailingSignatureFromPlain(plain: string): { body: string; signature: string | null } {
  const lines = String(plain || '').split('\n');
  let end = lines.length - 1;
  while (end >= 0 && !lines[end].trim()) end -= 1;
  if (end < 0) return { body: String(plain || '').trim(), signature: null };

  let markerIdx = -1;
  for (let i = end; i >= 0; i -= 1) {
    if (isSignatureContactLine(lines[i])) {
      markerIdx = i;
      break;
    }
  }
  if (markerIdx < 0) return { body: String(plain || '').trim(), signature: null };

  let start = markerIdx;
  for (let i = markerIdx - 1; i >= 0; i -= 1) {
    const text = lines[i].trim();
    if (!text) {
      start = i;
      continue;
    }
    if (isWhatsAppCtaLine(text)) break;
    if (isSignatureContactLine(text) || isShortSignatureHeaderLine(text)) {
      start = i;
      continue;
    }
    break;
  }
  while (start < markerIdx && !lines[start].trim()) start += 1;

  const body = lines.slice(0, start).join('\n').trim();
  const signature = lines.slice(start, end + 1).join('\n').trim();
  if (!body || !signature) return { body: String(plain || '').trim(), signature: null };
  return { body, signature };
}

/** Split free-text body from employee signature for reading-pane layout. */
function splitMessageBodyAndSignature(content: string): { body: string; signature: string | null } {
  const raw = String(content || '').trim();
  if (!raw) return { body: '', signature: null };

  const markerIdx = raw.search(SIGNATURE_HTML_MARKER_RE);
  if (markerIdx >= 0) {
    const bodySource = raw
      .slice(0, markerIdx)
      .replace(/(?:<div>\s*<br\s*\/?>\s*<\/div>\s*)+$/i, '')
      .replace(/(?:<br\s*\/?>\s*)+$/i, '')
      .trim();
    const signatureSource = raw.slice(markerIdx).trim();
    const peeledBody = peelTrailingSignatureFromPlain(htmlOrTextToPlainLines(bodySource));
    const signature = [peeledBody.signature, htmlOrTextToPlainLines(signatureSource)]
      .filter(Boolean)
      .join('\n')
      .trim();
    if (signature) {
      return { body: peeledBody.body || htmlOrTextToPlainLines(bodySource) || bodySource, signature };
    }
  }

  const peeled = peelTrailingSignatureFromPlain(htmlOrTextToPlainLines(raw));
  if (peeled.signature) return peeled;
  return { body: raw, signature: null };
}

function plainTextToSafeHtml(text: string): string {
  const escaped = String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return linkifyPlainUrls(escaped).replace(/\n/g, '<br>');
}

function renderableEmailHtml(htmlOrText: string | null | undefined): string {
  if (!htmlOrText) return '';
  let raw = String(htmlOrText);
  // Unescape common double-encoded HTML previews
  if (/&lt;\/?[a-z]/i.test(raw) && !/<\/?[a-z][\s\S]*>/i.test(raw)) {
    raw = raw
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }
  // Decode leftover &nbsp; entities that sometimes remain as visible text
  raw = raw.replace(/&nbsp;/gi, ' ').replace(/&#160;/g, ' ');
  return sanitizeEmailHtml(formatEmailHtmlForReadingPane(raw));
}

function getAttachmentMime(attachment: any): string {
  return String(attachment?.contentType || attachment?.content_type || attachment?.mimeType || '').toLowerCase();
}

function getAttachmentMediaKind(attachment: any): 'image' | 'video' | 'audio' | null {
  const mime = getAttachmentMime(attachment);
  const name = String(attachment?.name || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|avi)$/i.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac)$/i.test(name)) return 'audio';
  return null;
}

function attachmentContentBytesToDataUrl(attachment: any): string | null {
  const bytes = attachment?.contentBytes || attachment?.content_bytes;
  if (!bytes) return null;
  if (String(bytes).startsWith('data:')) return String(bytes);
  const mime = getAttachmentMime(attachment) || 'application/octet-stream';
  return `data:${mime};base64,${bytes}`;
}

const EmailAttachmentMediaPreview: React.FC<{
  messageId: string;
  attachment: any;
  userId: string | null;
  isDownloading: boolean;
  onDownload: () => void;
}> = ({ messageId, attachment, userId, isDownloading, onDownload }) => {
  const kind = getAttachmentMediaKind(attachment);
  const attachmentId = attachment?.id ? String(attachment.id) : '';
  const contentBytesKey = String(attachment?.contentBytes || attachment?.content_bytes || '').slice(0, 32);
  const [previewUrl, setPreviewUrl] = useState<string | null>(() => attachmentContentBytesToDataUrl(attachment));
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fromBytes = attachmentContentBytesToDataUrl(attachment);
    if (fromBytes) {
      setPreviewUrl(fromBytes);
      setLoadFailed(false);
      setLoadingPreview(false);
      return;
    }
    if (!kind || !attachmentId || !userId || !messageId) return;

    setLoadingPreview(true);
    void (async () => {
      try {
        const { blob } = await downloadAttachmentFromBackend(userId, messageId, attachmentId);
        if (cancelled) return;
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setPreviewUrl(url);
        setLoadFailed(false);
      } catch (error) {
        console.warn('Failed to load attachment preview:', error);
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable keys only
  }, [attachmentId, contentBytesKey, kind, messageId, userId]);

  if (!kind) return null;

  const name = attachment.name || 'Media';

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      {loadingPreview && !previewUrl ? (
        <div className="flex h-36 items-center justify-center">
          <span className="loading loading-spinner loading-md text-blue-500" />
        </div>
      ) : loadFailed || !previewUrl ? (
        <button
          type="button"
          onClick={onDownload}
          disabled={isDownloading}
          className="flex h-28 w-full flex-col items-center justify-center gap-1 px-3 text-xs text-gray-500 hover:bg-slate-100 disabled:opacity-60"
        >
          <DocumentTextIcon className="h-6 w-6 text-gray-400" />
          <span className="max-w-full truncate">{name}</span>
          <span>Tap to download</span>
        </button>
      ) : kind === 'image' ? (
        <button
          type="button"
          onClick={onDownload}
          disabled={isDownloading}
          className="block w-full bg-white disabled:opacity-60"
          title={`Download ${name}`}
        >
          <img
            src={previewUrl}
            alt={name}
            className="max-h-64 w-full object-contain"
            loading="lazy"
            onError={() => setLoadFailed(true)}
          />
        </button>
      ) : kind === 'video' ? (
        <video
          src={previewUrl}
          controls
          preload="metadata"
          className="max-h-64 w-full bg-black"
        />
      ) : (
        <div className="px-3 py-3">
          <audio src={previewUrl} controls preload="metadata" className="w-full" />
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white/90 px-2.5 py-1.5 text-[11px] text-gray-600">
        <span className="truncate font-medium">{name}</span>
        <button
          type="button"
          onClick={onDownload}
          disabled={isDownloading}
          className="shrink-0 font-medium text-blue-600 hover:underline disabled:opacity-60"
        >
          {isDownloading ? <span className="loading loading-spinner loading-xs text-blue-500" /> : 'Download'}
        </button>
      </div>
    </div>
  );
};

const EmailThreadLeadPage: React.FC = () => {
  const [leads, setLeads] = useState<EmailLead[]>(() => {
    const cachedLeads = readEmailSidepanelCache<OfficeInboxCache>(OFFICE_INBOX_CACHE_KEY)?.leads || [];
    return cachedLeads.filter((lead) => keepEmailLeadsThreadItem(lead.sender_email, lead.last_message_at));
  });
  const [loading, setLoading] = useState(() => {
    const cached = readEmailSidepanelCache<OfficeInboxCache>(OFFICE_INBOX_CACHE_KEY);
    return !(cached?.leads && cached.leads.length > 0);
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [readFilter, setReadFilter] = usePersistedState<EmailReadFilter>('email_leads_readFilter', 'all');
  const [selectedLead, setSelectedLead] = useState<EmailLead | null>(null);
  const [emailIntakeRuntime, setEmailIntakeRuntime] = useState<EmailIntakeRuntime | null>(null);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [isMobile, setIsMobile] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  /** Recent office inbox rows from the sidepanel fetch — reuse so thread/open doesn't re-scan emails. */
  const inboxEmailsCacheRef = useRef<any[]>(
    (readEmailSidepanelCache<OfficeInboxCache>(OFFICE_INBOX_CACHE_KEY)?.emails || []).filter((row) =>
      keepAlwaysVisibleTestEmailRow(row),
    ),
  );
  const selectedLeadEmailRef = useRef<string | null>(null);
  const selectedLeadRef = useRef<EmailLead | null>(null);
  selectedLeadRef.current = selectedLead;
  const threadFetchGenRef = useRef(0);
  const hydrateInFlightRef = useRef<Set<string>>(new Set());
  const fetchEmailLeadsRef = useRef<
    ((options?: { quiet?: boolean; bypassCache?: boolean }) => Promise<void>) | null
  >(null);
  const fetchMessagesRef = useRef<
    ((options?: { quiet?: boolean; bypassCache?: boolean }) => Promise<void>) | null
  >(null);


  // Dropdown and lead selection state
  const [showActionDropdown, setShowActionDropdown] = useState(false);
  const [showConnectedLeadsDropdown, setShowConnectedLeadsDropdown] = useState(false);
  const [showLeadSearchModal, setShowLeadSearchModal] = useState(false);
  const [leadSearchQuery, setLeadSearchQuery] = useState('');
  const [leadSearchResults, setLeadSearchResults] = useState<any[]>([]);
  const [isSearchingLeads, setIsSearchingLeads] = useState(false);
  const [actionType, setActionType] = useState<'sublead' | 'contact' | null>(null);
  const [convertingLead, setConvertingLead] = useState(false);
  const convertingLeadRef = useRef(false);
  const [showArchivedView, setShowArchivedView] = usePersistedState('email_leads_showArchived', false);
  const [archivedSenders, setArchivedSenders] = useState<Set<string>>(new Set());
  const [blockedSenders, setBlockedSenders] = useState<Set<string>>(new Set());
  const blockedSendersRef = useRef<Set<string>>(new Set());
  blockedSendersRef.current = blockedSenders;
  const [folders, setFolders] = useState<EmailLeadFolder[]>([]);
  const [folderBySender, setFolderBySender] = useState<Map<string, string>>(new Map());
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [showAllFoldersMenu, setShowAllFoldersMenu] = useState(false);
  const [showCreateFolderModal, setShowCreateFolderModal] = useState(false);
  const [editingFolder, setEditingFolder] = useState<EmailLeadFolder | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [showMoveFolderModal, setShowMoveFolderModal] = useState(false);
  const [movingToFolder, setMovingToFolder] = useState(false);

  // Connected leads and contacts state
  const [connectedLeads, setConnectedLeads] = useState<Array<{ id: string; lead_number: string; name: string; isLegacy: boolean }>>([]);
  const [connectedContacts, setConnectedContacts] = useState<Array<{ id: number; name: string; lead_number: string; isLegacy: boolean }>>([]);
  const [isLoadingConnections, setIsLoadingConnections] = useState(false);
  // Map to track which leads have connections (email -> boolean)
  const [leadsWithConnections, setLeadsWithConnections] = useState<Map<string, boolean>>(new Map());

  // Composer state
  const [newMessage, setNewMessage] = useState('');
  const [subject, setSubject] = useState('');
  const [composeToRecipients, setComposeToRecipients] = useState<string[]>([]);
  const [composeCcRecipients, setComposeCcRecipients] = useState<string[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [showEmailSentModal, setShowEmailSentModal] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [threadLoadingMore, setThreadLoadingMore] = useState(false);
  const [attachments, setAttachments] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);
  const [isLoadingAI, setIsLoadingAI] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [showAISuggestions, setShowAISuggestions] = useState(false);
  const [composeAiTypewriting, setComposeAiTypewriting] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiChatMessages, setAiChatMessages] = useState<ContractAiReviewMessage[]>([]);
  const [aiChatRemarks, setAiChatRemarks] = useState('');
  const [aiChatApplying, setAiChatApplying] = useState(false);
  const [aiChatThinking, setAiChatThinking] = useState<string | null>(null);
  const [emailAiScopeSelection, setEmailAiScopeSelection] = useState<{
    text: string;
    from: number;
    to: number;
  } | null>(null);
  const [emailAiSelectionPinOffer, setEmailAiSelectionPinOffer] = useState<{
    text: string;
    from: number;
    to: number;
    top: number;
    left: number;
  } | null>(null);
  const [showSubjectInput, setShowSubjectInput] = useState(false);
  const [downloadingAttachments, setDownloadingAttachments] = useState<Record<string, boolean>>({});
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string>('');
  const [currentUserFullName, setCurrentUserFullName] = useState('');
  const [currentUserPhotoUrl, setCurrentUserPhotoUrl] = useState<string | null>(null);
  /** Lowercased staff email → display name + photo for outgoing message headers */
  const [employeeProfileByEmail, setEmployeeProfileByEmail] = useState<
    Record<string, { name: string; photoUrl: string | null }>
  >({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const subjectInputRef = useRef<HTMLInputElement>(null);
  const { typewrite: typewriteComposeAi, cancel: cancelComposeAiTypewrite } = useComposeAiTypewriter(
    setNewMessage,
  );
  const playComposeAiTypewrite = useCallback(
    (nextBody: string) => {
      const previous = htmlToEmailDraftText(newMessage) || String(newMessage || '');
      const nextDraft = formatPlainEmailParagraphs(
        /<a\s+[^>]*href=/i.test(nextBody) || /data-contract-preview/i.test(nextBody)
          ? htmlToEmailDraftText(nextBody)
          : nextBody,
      );
      typewriteComposeAi(nextDraft, {
        from: previous,
        onActiveChange: setComposeAiTypewriting,
      });
    },
    [newMessage, typewriteComposeAi],
  );

  const dispatchEmailUnreadCount = useCallback(async () => {
    try {
      // Never use recipient_list ILIKE on emails (57014). Prefer badge RPC, else local inbox cache.
      const rpc = await supabase.rpc('header_office_inbox_unread_emails', {
        p_days: 7,
        p_limit: 80,
        p_scan_limit: 400,
      });

      let count = 0;
      if (!rpc.error) {
        count = asJsonArray(rpc.data).length;
      } else {
        count = (inboxEmailsCacheRef.current || []).filter((email: any) => {
          const unread = email.is_read === false || email.is_read == null;
          return unread && email.direction !== 'outgoing';
        }).length;
      }

      window.dispatchEvent(
        new CustomEvent<{ count: number }>('email:unread-count', {
          detail: { count },
        }),
      );
    } catch (error) {
      console.error('Unexpected error dispatching unread email count:', error);
    }
  }, []);

  const markEmailsAsRead = useCallback(
    async (senderEmail?: string | null) => {
      if (!senderEmail?.trim()) return;

      // Optimistic UI first (RPC may be slow under load).
      const normalizedEmail = senderEmail.toLowerCase();
      let localUnread = 0;
      setLeads((prev) => {
        const next = prev.map((lead) =>
          (lead.sender_email || '').toLowerCase() === normalizedEmail
            ? {
                ...lead,
                unread_count: 0,
                recentEmails: (lead.recentEmails || []).map((email: any) => ({
                  ...email,
                  is_read: true,
                })),
              }
            : lead,
        );
        localUnread = next.reduce((sum, lead) => sum + (lead.unread_count || 0), 0);
        inboxEmailsCacheRef.current = (inboxEmailsCacheRef.current || []).map((email: any) => {
          const sender = String(email.sender_email || '')
            .toLowerCase()
            .trim();
          if (sender !== normalizedEmail) return email;
          return { ...email, is_read: true };
        });
        writeEmailSidepanelCache(OFFICE_INBOX_CACHE_KEY, {
          leads: next,
          emails: inboxEmailsCacheRef.current,
        });
        return next;
      });
      // Defer Header update — never dispatch during render/setState updater.
      queueMicrotask(() => {
        window.dispatchEvent(
          new CustomEvent<{ count: number }>('email:unread-count', {
            detail: { count: localUnread },
          }),
        );
      });

      try {
        await supabase.rpc('email_office_mark_sender_read', {
          p_sender_email: senderEmail,
          p_days: 180,
        });
      } catch (error) {
        console.warn('Mark-as-read RPC failed (UI already updated):', error);
      }
    },
    [],
  );

  const readFileAsBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const base64 = result.split(',')[1];
        if (!base64) {
          reject(new Error(`Failed to encode ${file.name}`));
          return;
        }
        resolve(base64);
      };
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });

  const mapAttachmentsForBackend = async (files: File[]) => {
    const encoded: { name: string; contentType?: string; contentBytes: string }[] = [];
    for (const file of files) {
      const contentBytes = await readFileAsBase64(file);
      encoded.push({
        name: file.name,
        contentType: file.type || 'application/octet-stream',
        contentBytes,
      });
    }
    return encoded;
  };

  // Mobile detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadRuntime = async () => {
      const runtime = await fetchEmailIntakeRuntime();
      if (!cancelled) setEmailIntakeRuntime(runtime);
    };
    void loadRuntime();
    const timer = window.setInterval(() => void loadRuntime(), 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const loadCurrentUser = async () => {
      try {
        const { data } = await supabase.auth.getUser();
        const authUser = data?.user;
        if (authUser) {
          setUserId(authUser.id);
          setUserEmail(authUser.email || '');
          const { data: userRow } = await supabase
            .from('users')
            .select('full_name, email, tenants_employee!users_employee_id_fkey(photo_url, photo, display_name)')
            .eq('auth_id', authUser.id)
            .maybeSingle();
          const empRaw = userRow?.tenants_employee as
            | { photo_url?: string | null; photo?: string | null; display_name?: string | null }
            | { photo_url?: string | null; photo?: string | null; display_name?: string | null }[]
            | null
            | undefined;
          const emp = Array.isArray(empRaw) ? empRaw[0] : empRaw;
          const photo = resolveEmployeePhotoUrl(emp?.photo_url, emp?.photo);
          setCurrentUserPhotoUrl(photo && isUsableEmployeePhotoUrl(photo) ? photo : null);
          if (emp?.display_name?.trim()) {
            setCurrentUserFullName(emp.display_name.trim());
          } else if (userRow?.full_name) {
            setCurrentUserFullName(userRow.full_name);
          } else if (authUser.user_metadata?.full_name) {
            setCurrentUserFullName(authUser.user_metadata.full_name);
          } else if (authUser.email) {
            setCurrentUserFullName(authUser.email);
          }
        }
      } catch (error) {
        console.error('Failed to load user info:', error);
      }
    };
    loadCurrentUser();
  }, []);

  // Staff profiles for outgoing message avatars (email → photo)
  useEffect(() => {
    const loadEmployeeProfiles = async () => {
      try {
        const { data, error } = await supabase
          .from('users')
          .select('full_name, email, tenants_employee!users_employee_id_fkey(photo_url, photo, display_name)')
          .not('email', 'is', null)
          .limit(500);
        if (error) {
          console.warn('Failed to load employee profiles:', error);
          return;
        }
        const next: Record<string, { name: string; photoUrl: string | null }> = {};
        (data || []).forEach((row: any) => {
          const email = String(row.email || '')
            .toLowerCase()
            .trim();
          if (!email) return;
          const empRaw = row.tenants_employee;
          const emp = Array.isArray(empRaw) ? empRaw[0] : empRaw;
          const photo = resolveEmployeePhotoUrl(emp?.photo_url, emp?.photo);
          next[email] = {
            name: isAiAgentEmail(email)
              ? AI_AGENT_DISPLAY_NAME
              : String(emp?.display_name || row.full_name || email).trim(),
            photoUrl: photo && isUsableEmployeePhotoUrl(photo) ? photo : null,
          };
        });
        try {
          const { data: agentEmp } = await supabase
            .from('tenants_employee')
            .select('photo_url, photo')
            .eq('id', AI_AGENT_EMPLOYEE_ID)
            .maybeSingle();
          const agentPhoto = agentEmp
            ? resolveEmployeePhotoUrl(agentEmp.photo_url, agentEmp.photo)
            : null;
          next[AI_AGENT_EMAIL] = {
            name: AI_AGENT_DISPLAY_NAME,
            photoUrl: agentPhoto && isUsableEmployeePhotoUrl(agentPhoto) ? agentPhoto : next[AI_AGENT_EMAIL]?.photoUrl || null,
          };
        } catch {
          next[AI_AGENT_EMAIL] = {
            name: AI_AGENT_DISPLAY_NAME,
            photoUrl: next[AI_AGENT_EMAIL]?.photoUrl || null,
          };
        }
        setEmployeeProfileByEmail(next);
      } catch (error) {
        console.warn('Failed to load employee profiles:', error);
      }
    };
    void loadEmployeeProfiles();
  }, []);

  // Blocked sender emails to ignore
  const BLOCKED_SENDER_EMAILS = new Set([
    'wordpress@german-and-austrian-citizenship.lawoffice.org.il',
    'wordpress@insolvency-law.com',
    'wordpress@citizenship-for-children.usa-immigration.lawyer',
    'lawoffic@israel160.jetserver.net',
    'list@wordfence.com',
    'wordpress@usa-immigration.lawyer',
    'wordpress@heritage-based-european-citizenship.lawoffice.org.il',
    'wordpress@heritage-based-european-citizenship-heb.lawoffice.org.il',
    'no-reply@lawzana.com',
    'support@lawfirms1.com',
    'no-reply@zoom.us',
    'info@israel-properties.com',
    'notifications@invoice4u.co.il',
    'isetbeforeyou@yahoo.com',
    'no-reply@support.microsoft.com',
    'ivy@pipe.hnssd.com',
    'no-reply@mail.instagram.com',
    'no_reply@email.apple.com',
    'noreplay@maskyoo.co.il',
    'email@german-and-austrian-citizenship.lawoffice.org.il',
    'noreply@mobilepunch.com',
    'notification@facebookmail.com',
    'news@events.imhbusiness.com',
    'khawaish@usareaimmigrationservices.com',
    'message@shidurit.com',
    'contact@legalimmigrationisrael.com',
    'sales@newfrontiersenergy.com',
    'marketing@unsplash.com',
    'info@citizensinternational.com',
    'ir@2961969.brevosend.com',
    'marketing@crocoblock.com',
    'info@crocoblock.com',
    'artalegal@googlegroups.com',
    'alljobs@alljob.co.il',
    'jay@tlvsalon.com',
  ]);

  // Blocked domains to ignore (add domain names here, e.g., 'example.com')
  const BLOCKED_DOMAINS: string[] = [
    'lawoffice.org.il',
  ];

  // Helper function to check if an email should be blocked
  const isEmailBlocked = (email: string): boolean => {
    const normalizedEmail = email.toLowerCase().trim();
    if (!normalizedEmail) return true;

    // Check if email is in blocked list
    if (BLOCKED_SENDER_EMAILS.has(normalizedEmail) || blockedSendersRef.current.has(normalizedEmail)) {
      return true;
    }

    // Check if email domain is blocked
    const emailDomain = normalizedEmail.split('@')[1];
    if (emailDomain && BLOCKED_DOMAINS.some(domain => emailDomain === domain || emailDomain.endsWith(`.${domain}`))) {
      return true;
    }

    return false;
  };

  // Derive connection badges from data we already have (no extra emails table scan).
  const checkConnectionsForAllLeads = useCallback(async (leadsList: EmailLead[], emailsSnapshot?: any[]) => {
    if (!leadsList || leadsList.length === 0) return;

    try {
      const connectionsMap = new Map<string, boolean>();

      if (Array.isArray(emailsSnapshot) && emailsSnapshot.length > 0) {
        const linkedSenders = new Set<string>();
        emailsSnapshot.forEach((email: any) => {
          const sender = String(email.sender_email || '').toLowerCase().trim();
          if (!sender) return;
          if (email.client_id || email.legacy_id || email.contact_id) {
            linkedSenders.add(sender);
          }
        });
        leadsList.forEach((lead) => {
          const key = lead.sender_email?.toLowerCase() || lead.id;
          connectionsMap.set(lead.id, linkedSenders.has(key));
        });
      } else {
        // Lightweight fallback: indexed sender_email only (no recipient_list ILIKE).
        const senderEmails = Array.from(
          new Set(leadsList.map((lead) => lead.sender_email).filter(Boolean)),
        ).slice(0, 40);
        if (senderEmails.length === 0) return;

        const sinceIso = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
        const { data: emailsData, error: emailsError } = await supabase
          .from('emails')
          .select('sender_email, client_id, legacy_id, contact_id')
          .in('sender_email', senderEmails)
          .gte('sent_at', sinceIso)
          .limit(800);

        if (emailsError) {
          console.error('Error checking connections for leads:', emailsError);
          return;
        }

        const linkedSenders = new Set<string>();
        (emailsData || []).forEach((email: any) => {
          if (!(email.client_id || email.legacy_id || email.contact_id)) return;
          const sender = String(email.sender_email || '').toLowerCase().trim();
          if (sender) linkedSenders.add(sender);
        });
        leadsList.forEach((lead) => {
          const key = lead.sender_email?.toLowerCase() || lead.id;
          connectionsMap.set(lead.id, linkedSenders.has(key));
        });
      }

      setLeadsWithConnections((prev) => {
        const merged = new Map(prev);
        connectionsMap.forEach((hasConnections, leadId) => {
          merged.set(leadId, hasConnections);
        });
        return merged;
      });
    } catch (error) {
      console.error('Error checking connections for all leads:', error);
    }
  }, []);

  // Fetch email leads (grouped by sender email) — cache-first, quiet refresh for live updates
  const fetchEmailLeads = useCallback(
    async (options?: { quiet?: boolean; bypassCache?: boolean }) => {
      const quiet = Boolean(options?.quiet);
      const bypassCache = Boolean(options?.bypassCache);

      try {
        const blocked = await fetchBlockedEmailSenders();
        blockedSendersRef.current = blocked;
        setBlockedSenders(blocked);
      } catch (error) {
        console.warn('Could not refresh blocked email senders:', error);
      }

      if (!bypassCache) {
        const cached = readEmailSidepanelCache<OfficeInboxCache>(OFFICE_INBOX_CACHE_KEY);
        if (cached?.leads?.length) {
          const cachedEmails = await filterPotentialNewClientOfficeEmails(cached.emails || []);
          const cachedLeads = groupOfficeEmailsIntoLeads(cachedEmails, isEmailBlocked);
          setLeads(cachedLeads);
          inboxEmailsCacheRef.current = cachedEmails;
          setLoading(false);
          setSelectedLead((prev) => keepSelectedLead(prev, cachedLeads));
        }
      }

      try {
        const hadCachedLeads = Boolean(
          !bypassCache && (readEmailSidepanelCache<OfficeInboxCache>(OFFICE_INBOX_CACHE_KEY)?.leads || []).length,
        );
        if (!quiet && !hadCachedLeads) setLoading(true);

        // Prefer sent_at-first RPC (no driving ILIKE). Also seed from Header unread office
        // RPC so senders visible in the bell are never missing from this page.
        const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        let emailsData: any[] | null = null;
        let emailsError: { message?: string; code?: string } | null = null;

        const [rpcResult, headerUnreadResult] = await Promise.all([
          supabase.rpc('email_office_inbox_recent', {
            p_days: 45,
            p_limit: 600,
          }),
          fetchHeaderOfficeInboxUnreadEmails({
            days: 7,
            limit: 80,
            scanLimit: 500,
          }),
        ]);

        const rpcTimedOut =
          String(rpcResult.error?.code || '') === '57014' ||
          String(rpcResult.error?.message || '').toLowerCase().includes('statement timeout');

        if (!rpcResult.error) {
          if (Array.isArray(rpcResult.data)) {
            emailsData = rpcResult.data;
          } else if (typeof rpcResult.data === 'string') {
            try {
              const parsed = JSON.parse(rpcResult.data);
              emailsData = Array.isArray(parsed) ? parsed : [];
            } catch {
              emailsData = [];
            }
          } else {
            emailsData = [];
          }
        } else if (rpcTimedOut) {
          emailsError = rpcResult.error;
        } else {
          const direct = await supabase
            .from('emails')
            .select(
              'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, is_read, client_id, legacy_id, contact_id'
            )
            .eq('direction', 'incoming')
            .gte('sent_at', sinceIso)
            .order('sent_at', { ascending: false })
            .limit(2500);
          if (direct.error) {
            emailsError = direct.error;
          } else {
            emailsData = (direct.data || []).filter((email: any) =>
              String(email.recipient_list || '')
                .toLowerCase()
                .includes(OFFICE_INBOX_EMAIL),
            );
          }
        }

        // Merge Header unread office rows (may include senders starved out of the recent scan)
        if (!headerUnreadResult.error && headerUnreadResult.data?.length) {
          const byId = new Map<string, any>();
          (emailsData || []).forEach((email: any) => {
            const key = String(email.id ?? email.message_id ?? '');
            if (key) byId.set(key, email);
          });
          headerUnreadResult.data.forEach((row) => {
            const key = String(row.id ?? '');
            if (!key || byId.has(key)) return;
            byId.set(key, {
              id: row.id,
              message_id: null,
              sender_name: row.sender_name,
              sender_email: row.sender_email,
              recipient_list: row.recipient_list,
              subject: row.subject,
              body_preview: row.body_preview,
              sent_at: row.sent_at,
              direction: 'incoming',
              is_read: false,
              client_id: null,
              legacy_id: null,
              contact_id: null,
            });
          });
          emailsData = Array.from(byId.values()).sort(
            (a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime(),
          );
          if (emailsError && emailsData.length > 0) {
            emailsError = null;
          }
        }

        if (emailsError) {
          console.error('Error fetching emails:', emailsError);
          if (!quiet) toast.error('Failed to load email leads');
          return;
        }

        const testOfficeEmails = await fetchAlwaysVisibleTestOfficeEmails();
        const mergedOfficeEmails = [...(emailsData || [])];
        const seenIds = new Set(mergedOfficeEmails.map((row) => String(row.id ?? row.message_id ?? '')));
        testOfficeEmails.forEach((row) => {
          const key = String(row.id ?? row.message_id ?? '');
          if (key && seenIds.has(key)) return;
          if (key) seenIds.add(key);
          mergedOfficeEmails.push(row);
        });
        const potentialNewClientEmails = await filterPotentialNewClientOfficeEmails(mergedOfficeEmails);
        const leadsList = groupOfficeEmailsIntoLeads(potentialNewClientEmails, isEmailBlocked);

        setLeads(leadsList);
        inboxEmailsCacheRef.current = potentialNewClientEmails;
        writeEmailSidepanelCache(OFFICE_INBOX_CACHE_KEY, {
          leads: leadsList,
          emails: potentialNewClientEmails,
        });
        setSelectedLead((prev) => keepSelectedLead(prev, leadsList));
      } catch (error) {
        console.error('Error fetching email leads:', error);
        if (!quiet) toast.error('Failed to load email leads');
      } finally {
        setLoading(false);
      }
    },
    [checkConnectionsForAllLeads],
  );

  fetchEmailLeadsRef.current = fetchEmailLeads;

  useEffect(() => {
    void fetchEmailLeads();
  }, [fetchEmailLeads]);

  useEffect(() => {
    let cancelled = false;
    const loadArchiveAndBlocks = async () => {
      try {
        const [archived, blocked, nextFolders, nextFolderItems] = await Promise.all([
          fetchArchivedEmailLeadSenders(),
          fetchBlockedEmailSenders(),
          fetchEmailLeadFolders(),
          fetchEmailLeadFolderItems(),
        ]);
        if (cancelled) return;
        setArchivedSenders(archived);
        setBlockedSenders(blocked);
        blockedSendersRef.current = blocked;
        setFolders(nextFolders);
        setFolderBySender(nextFolderItems);
        if (blocked.size > 0) {
          setLeads((prev) => prev.filter((lead) => !blocked.has(String(lead.sender_email || '').toLowerCase().trim())));
        }
      } catch (error) {
        console.error('Failed to load email archive or block list:', error);
      }
    };
    void loadArchiveAndBlocks();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedLead?.sender_email) return;
    const archived = archivedSenders.has(selectedLead.sender_email.toLowerCase().trim());
    const folderId = folderBySender.get(selectedLead.sender_email.toLowerCase().trim()) || null;
    const visibleInList = showArchivedView
      ? archived
      : !archived && (selectedFolderId ? folderId === selectedFolderId : !folderId);
    if (!visibleInList) {
      setSelectedLead(null);
      setShowChat(false);
      setMessages([]);
    }
  }, [showArchivedView, archivedSenders, selectedLead?.sender_email, folderBySender, selectedFolderId]);

  const leadIsArchived = (lead: EmailLead) =>
    archivedSenders.has(String(lead.sender_email || '').toLowerCase().trim());
  const leadFolderId = (lead: EmailLead) =>
    folderBySender.get(String(lead.sender_email || '').toLowerCase().trim()) || null;
  const selectedFolder = folders.find((folder) => folder.id === selectedFolderId) || null;
  const visibleFolders = folders.slice(0, 6);
  const folderStats = (folderId: string) => {
    const folderLeads = leads.filter((lead) => !leadIsArchived(lead) && leadFolderId(lead) === folderId);
    return {
      count: folderLeads.length,
      hasUnread: folderLeads.some((lead) => (lead.unread_count || 0) > 0),
    };
  };

  // Filter leads based on search + read/unread + archive + folder
  const filteredLeads = leads.filter((lead) => {
    const archived = leadIsArchived(lead);
    if (showArchivedView ? !archived : archived) return false;
    if (!showArchivedView) {
      const folderId = leadFolderId(lead);
      if (selectedFolderId) {
        if (folderId !== selectedFolderId) return false;
      } else if (folderId) {
        return false;
      }
    }
    if (!leadMatchesReadFilter(lead, readFilter)) return false;
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return (
      lead.sender_name?.toLowerCase().includes(q) ||
      lead.sender_email?.toLowerCase().includes(q) ||
      lead.last_subject?.toLowerCase().includes(q)
    );
  });
  const inboxLeadCount = leads.filter((lead) => !leadIsArchived(lead) && !leadFolderId(lead)).length;
  const archivedLeadCount = leads.filter((lead) => leadIsArchived(lead)).length;
  const folderLeadCount = selectedFolderId
    ? leads.filter((lead) => !leadIsArchived(lead) && leadFolderId(lead) === selectedFolderId).length
    : 0;

  const fetchMessages = useCallback(async (options?: { quiet?: boolean; bypassCache?: boolean }) => {
    const selectedLead = selectedLeadRef.current;
    if (!selectedLead) {
      setMessages([]);
      setChatLoading(false);
      setThreadLoadingMore(false);
      return;
    }

    const quiet = Boolean(options?.quiet);
    const bypassCache = Boolean(options?.bypassCache);
    const leadEmail = selectedLead.sender_email.toLowerCase().trim();
    const fetchGen = ++threadFetchGenRef.current;

    try {
      if (!bypassCache) {
        const cachedThread = readOfficeThreadCache(leadEmail);
        if (cachedThread && cachedThread.length > 0) {
          const uniqueCached = withCachedThreadBodies(
            dedupeThreadMessages(cachedThread).filter((message) =>
              keepEmailLeadsThreadItem(leadEmail, message.sent_at),
            ),
          );
          setMessages((prev) => mergeMessagesPreservingBodies(uniqueCached, prev));
          setChatLoading(false);
          stickToBottomRef.current = true;
          if (!quiet) void markEmailsAsRead(selectedLead.sender_email);
          if (userId) {
            queueMicrotask(() => {
              void hydrateEmailBodies(uniqueCached);
            });
          }
        }
      }

      const hadCachedThread = Boolean(
        !bypassCache && (readOfficeThreadCache(leadEmail) || []).length,
      );
      if (!quiet && !hadCachedThread) setChatLoading(true);

      const formatMessage = (email: any, dbId: string | number): EmailMessage & { _dbId: string | number } => {
        let parsedAttachments: any[] = [];
        if (email.attachments) {
          try {
            if (typeof email.attachments === 'string') {
              parsedAttachments = JSON.parse(email.attachments);
            } else if (Array.isArray(email.attachments)) {
              parsedAttachments = email.attachments;
            } else if (email.attachments.value && Array.isArray(email.attachments.value)) {
              parsedAttachments = email.attachments.value;
            } else if (typeof email.attachments === 'object') {
              parsedAttachments = [email.attachments];
            }
          } catch (e) {
            console.error('Error parsing attachments:', e, email.attachments);
            parsedAttachments = [];
          }
        }

        parsedAttachments = fileAttachmentsForUi(parsedAttachments);

        const built = {
          id: email.message_id || email.id,
          message_id: email.message_id || email.id,
          subject: email.subject || 'No Subject',
          body_html: email.body_html ? renderableEmailHtml(email.body_html) : null,
          body_preview: email.body_preview || email.body_html || '',
          fullBodyLoaded: storedBodyLooksComplete(email.body_html || '', email.body_preview),
          sender_name:
            email.sender_name ||
            (email.direction === 'outgoing' ? '' : selectedLead.sender_name),
          // Never fall back to the contact email for outgoing rows (breaks sent styling/filters)
          sender_email:
            email.sender_email ||
            (email.direction === 'outgoing' ? '' : selectedLead.sender_email),
          recipient_list: email.recipient_list || '',
          sent_at: email.sent_at,
          direction: String(email.direction || '').toLowerCase() === 'outgoing' ? 'outgoing' : 'incoming',
          attachments: parsedAttachments,
          db_id: dbId,
          _dbId: dbId,
        };
        return applyCachedEmailBody(built);
      };

      const dedupeMessages = (rows: any[], opts?: { trustInboxSource?: boolean }) => {
        const trustInboxSource = Boolean(opts?.trustInboxSource);
        const formattedMessages = (rows || []).map((email: any) => formatMessage(email, email.id));
        const messageMap = new Map<string, EmailMessage & { _dbId: string | number }>();

        formattedMessages.forEach((message) => {
          const sentAt = message.sent_at ? new Date(message.sent_at).toISOString() : '';
          const normalizedSender = (message.sender_email || '').toLowerCase().trim();
          const directionKey = message.direction || 'incoming';
          let timestampKey = sentAt;
          if (sentAt) {
            try {
              const date = new Date(sentAt);
              date.setMilliseconds(0);
              timestampKey = date.toISOString();
            } catch {
              timestampKey = sentAt;
            }
          }
          // Include direction so an outgoing reply cannot collapse into an incoming row
          const uniqueKey = `${directionKey}_${normalizedSender}_${timestampKey}_${message.message_id || message.id || ''}`;
          const existingMessage = messageMap.get(uniqueKey);
          if (!existingMessage) {
            messageMap.set(uniqueKey, message);
            return;
          }
          const existingHasMessageId = existingMessage.message_id && existingMessage.message_id.trim();
          const currentHasMessageId = message.message_id && message.message_id.trim();
          if (currentHasMessageId && !existingHasMessageId) {
            messageMap.set(uniqueKey, message);
            return;
          }
          if (existingHasMessageId && !currentHasMessageId) return;
          const existingBodyLength = (existingMessage.body_html || existingMessage.body_preview || '').length;
          const currentBodyLength = (message.body_html || message.body_preview || '').length;
          if (currentBodyLength > existingBodyLength) {
            messageMap.set(uniqueKey, message);
          } else if (currentBodyLength === existingBodyLength) {
            const existingDbId =
              typeof existingMessage._dbId === 'string' ? parseInt(existingMessage._dbId, 10) : existingMessage._dbId;
            const currentDbId = typeof message._dbId === 'string' ? parseInt(message._dbId, 10) : message._dbId;
            if (currentDbId > existingDbId) messageMap.set(uniqueKey, message);
          }
        });

        const userEmailLower = (userEmail || '').toLowerCase();
        return Array.from(messageMap.values())
          .map(({ _dbId, ...message }) => ({ ...message, db_id: message.db_id ?? _dbId }) as EmailMessage)
          .filter((message) => {
            if (message.direction === 'incoming') {
              if (trustInboxSource) return true;
              const sender = (message.sender_email || '').toLowerCase().trim();
              if (sender === leadEmail) return true;
              return String(message.recipient_list || '')
                .toLowerCase()
                .includes(OFFICE_INBOX_EMAIL);
            }
            if (message.direction === 'outgoing') {
              const recipients = String(message.recipient_list || '').toLowerCase();
              // Accept any outgoing addressed to this contact
              if (!recipients.includes(leadEmail)) return false;
              const senderEmail = (message.sender_email || '').toLowerCase();
              // Prefer staff/current-user senders; still keep if sender missing (local optimistic)
              return (
                !senderEmail ||
                senderEmail.endsWith('@lawoffice.org.il') ||
                (userEmailLower.length > 0 && senderEmail === userEmailLower)
              );
            }
            return false;
          })
          .filter((message) => keepEmailLeadsThreadItem(leadEmail, message.sent_at))
          .sort((a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime());
      };

      // Instant: emails already attached to this lead from the sidepanel inbox fetch.
      const attached = (Array.isArray(selectedLead.recentEmails) ? selectedLead.recentEmails : [])
        .filter((email: any) => keepEmailLeadsThreadItem(leadEmail, email.sent_at));
      const fromCache = (inboxEmailsCacheRef.current || []).filter((email: any) => {
        const sender = String(email.sender_email || '')
          .toLowerCase()
          .trim();
        return sender === leadEmail && keepEmailLeadsThreadItem(leadEmail, email.sent_at);
      });
      const sourceRows = attached.length > 0 ? attached : fromCache;

      // Keep any already-loaded outgoing replies for this contact while RPCs reload
      setMessages((prev) => {
        const prevOutgoingRows = prev
          .filter(
            (m) =>
              m.direction === 'outgoing' &&
              String(m.recipient_list || '')
                .toLowerCase()
                .includes(leadEmail),
          )
          .map((m) => ({
            id: m.db_id ?? m.id,
            message_id: m.message_id,
            sender_name: m.sender_name,
            sender_email: m.sender_email,
            recipient_list: m.recipient_list,
            subject: m.subject,
            body_preview: m.body_preview,
            body_html: m.body_html,
            sent_at: m.sent_at,
            direction: m.direction,
            attachments: m.attachments,
            fullBodyLoaded: m.fullBodyLoaded,
          }));
        const preview = dedupeThreadMessages(
          dedupeMessages([...sourceRows, ...prevOutgoingRows], { trustInboxSource: true }),
        );
        if (preview.length > 0) {
          persistOfficeThreadCache(leadEmail, preview);
        }
        return mergeMessagesPreservingBodies(withCachedThreadBodies(preview), prev);
      });
      setChatLoading(false);
      if (!quiet && !hadCachedThread) setThreadLoadingMore(true);
      stickToBottomRef.current = true;
      if (userId) {
        setMessages((curr) => {
          void hydrateEmailBodies(curr);
          return curr;
        });
      }
      console.log(
        `📬 Thread preview from inbox cache: ${sourceRows.length} incoming row(s) for ${selectedLead.sender_email}`,
      );

      if (!quiet) void markEmailsAsRead(selectedLead.sender_email);

      // Progressive full thread: incoming first (fast), then outgoing (sent replies).
      const openedFor = selectedLead.sender_email;
      const mergeIntoThread = (extraRows: any[], label: string) => {
        if (selectedLeadEmailRef.current !== openedFor) return;
        if (threadFetchGenRef.current !== fetchGen) return;
        if (!extraRows.length) return;
        stickToBottomRef.current = true;
        setMessages((prev) => {
          const prevAsRows = prev.map((m) => ({
            id: m.db_id ?? m.id,
            message_id: m.message_id,
            sender_name: m.sender_name,
            sender_email: m.sender_email,
            recipient_list: m.recipient_list,
            subject: m.subject,
            body_preview: m.body_preview,
            body_html: m.body_html,
            sent_at: m.sent_at,
            direction: m.direction,
            attachments: m.attachments,
            fullBodyLoaded: m.fullBodyLoaded,
          }));
          const merged = dedupeThreadMessages(
            dedupeMessages([...extraRows, ...prevAsRows, ...sourceRows], {
              trustInboxSource: true,
            }),
          );
          const withBodies = withCachedThreadBodies(merged);
          persistOfficeThreadCache(openedFor, withBodies);
          console.log(`📬 ${label}: now ${withBodies.length} message(s) for ${openedFor}`);
          const preserved = mergeMessagesPreservingBodies(withBodies, prev);
          if (userId) void hydrateEmailBodies(preserved);
          return preserved;
        });
      };

      const loadOutgoingFallback = async (): Promise<any[]> => {
        const sinceIso = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
        const linkedContactIds = Array.from(
          new Set(
            [...sourceRows, ...(inboxEmailsCacheRef.current || [])]
              .filter((e: any) => {
                const sender = String(e.sender_email || '')
                  .toLowerCase()
                  .trim();
                return sender === leadEmail && e.contact_id != null;
              })
              .map((e: any) => Number(e.contact_id))
              .filter((n) => Number.isFinite(n)),
          ),
        ).slice(0, 20);
        const linkedLegacyIds = Array.from(
          new Set(
            [...sourceRows, ...(inboxEmailsCacheRef.current || [])]
              .filter((e: any) => {
                const sender = String(e.sender_email || '')
                  .toLowerCase()
                  .trim();
                return sender === leadEmail && e.legacy_id != null;
              })
              .map((e: any) => Number(e.legacy_id))
              .filter((n) => Number.isFinite(n)),
          ),
        ).slice(0, 20);
        const linkedClientIds = Array.from(
          new Set(
            [...sourceRows, ...(inboxEmailsCacheRef.current || [])]
              .filter((e: any) => {
                const sender = String(e.sender_email || '')
                  .toLowerCase()
                  .trim();
                return sender === leadEmail && e.client_id;
              })
              .map((e: any) => String(e.client_id)),
          ),
        ).slice(0, 20);

        const byId = new Map<string, any>();
        const absorb = (rows: any[]) => {
          (rows || []).forEach((row) => {
            const key = String(row.id ?? row.message_id ?? '');
            if (key) byId.set(key, row);
          });
        };

        // Indexed FK lookups first (reliable when replies were linked to the lead/contact)
        const linkedQueries: Promise<void>[] = [];
        if (linkedContactIds.length > 0) {
          linkedQueries.push(
            (async () => {
              const { data } = await supabase
                .from('emails')
                .select(
                  'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, attachments, client_id, legacy_id, contact_id',
                )
                .eq('direction', 'outgoing')
                .in('contact_id', linkedContactIds)
                .gte('sent_at', sinceIso)
                .order('sent_at', { ascending: false })
                .limit(200);
              absorb(data || []);
            })(),
          );
        }
        if (linkedLegacyIds.length > 0) {
          linkedQueries.push(
            (async () => {
              const { data } = await supabase
                .from('emails')
                .select(
                  'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, attachments, client_id, legacy_id, contact_id',
                )
                .eq('direction', 'outgoing')
                .in('legacy_id', linkedLegacyIds)
                .gte('sent_at', sinceIso)
                .order('sent_at', { ascending: false })
                .limit(200);
              absorb(data || []);
            })(),
          );
        }
        if (linkedClientIds.length > 0) {
          linkedQueries.push(
            (async () => {
              const { data } = await supabase
                .from('emails')
                .select(
                  'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, attachments, client_id, legacy_id, contact_id',
                )
                .eq('direction', 'outgoing')
                .in('client_id', linkedClientIds)
                .gte('sent_at', sinceIso)
                .order('sent_at', { ascending: false })
                .limit(200);
              absorb(data || []);
            })(),
          );
        }
        await Promise.all(linkedQueries);

        // Bounded recent outgoing scan + recipient filter (best-effort for unlinked replies)
        try {
          const { data, error } = await supabase
            .from('emails')
            .select(
              'id, message_id, sender_name, sender_email, recipient_list, subject, body_preview, sent_at, direction, attachments, client_id, legacy_id, contact_id',
            )
            .eq('direction', 'outgoing')
            .gte('sent_at', sinceIso)
            .order('sent_at', { ascending: false })
            .limit(1200);
          if (!error) {
            const needle = leadEmail;
            absorb(
              (data || []).filter((row: any) =>
                String(row.recipient_list || '')
                  .toLowerCase()
                  .includes(needle),
              ),
            );
          } else {
            console.warn('Outgoing fallback scan failed:', error);
          }
        } catch (scanErr) {
          console.warn('Outgoing fallback scan failed:', scanErr);
        }

        return Array.from(byId.values()).sort(
          (a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime(),
        );
      };

      void (async () => {
        try {
          const incomingRes = await supabase.rpc('email_office_thread_incoming_for_sender', {
            p_sender_email: openedFor,
            p_days: 180,
            p_limit: 300,
          });
          const incomingTimedOut =
            String(incomingRes.error?.code || '') === '57014' ||
            /statement timeout/i.test(String(incomingRes.error?.message || ''));
          if (incomingRes.error && !incomingTimedOut) {
            console.warn('Incoming thread RPC error:', incomingRes.error);
          } else {
            const incomingRows =
              incomingRes.error && !incomingTimedOut ? [] : asJsonArray<any>(incomingRes.data);
            mergeIntoThread(incomingRows, `Incoming loaded (${incomingRows.length})`);
            if (userId && incomingRows.length > 0 && selectedLeadEmailRef.current === openedFor) {
              setTimeout(() => {
                if (selectedLeadEmailRef.current !== openedFor) return;
                setMessages((curr) => {
                  void hydrateEmailBodies(curr);
                  return curr;
                });
              }, 0);
            }
          }
        } catch (err) {
          console.warn('Incoming thread load failed:', err);
        }

        try {
          let outgoingRows: any[] = [];
          let outgoingTimedOut = false;
          for (let attempt = 0; attempt < 2; attempt++) {
            const outgoingRes = await supabase.rpc('email_office_thread_outgoing_to_sender', {
              p_sender_email: openedFor,
              p_days: attempt === 0 ? 90 : 45,
              p_limit: attempt === 0 ? 200 : 100,
            });
            outgoingTimedOut =
              String(outgoingRes.error?.code || '') === '57014' ||
              /statement timeout/i.test(String(outgoingRes.error?.message || ''));
            if (outgoingRes.error && !outgoingTimedOut) {
              console.warn('Outgoing thread RPC error:', outgoingRes.error);
              break;
            }
            if (!outgoingTimedOut) {
              outgoingRows = asJsonArray<any>(outgoingRes.data);
              break;
            }
          }
          if (outgoingTimedOut || outgoingRows.length === 0) {
            const fallbackRows = await loadOutgoingFallback();
            if (fallbackRows.length > 0) {
              console.log(`📬 Outgoing fallback loaded ${fallbackRows.length} row(s)`);
              outgoingRows = fallbackRows;
            }
          }
          mergeIntoThread(outgoingRows, `Outgoing loaded (${outgoingRows.length})`);
          if (userId && selectedLeadEmailRef.current === openedFor) {
            setMessages((curr) => {
              void hydrateEmailBodies(curr);
              return curr;
            });
          }
        } catch (err) {
          console.warn('Outgoing thread load failed:', err);
          try {
            const fallbackRows = await loadOutgoingFallback();
            mergeIntoThread(fallbackRows, `Outgoing fallback (${fallbackRows.length})`);
          } catch (fallbackErr) {
            console.warn('Outgoing fallback also failed:', fallbackErr);
          }
        } finally {
          if (threadFetchGenRef.current === fetchGen && selectedLeadEmailRef.current === openedFor) {
            setThreadLoadingMore(false);
          }
        }
      })();
    } catch (error) {
      console.error('Error fetching messages:', error);
      if (threadFetchGenRef.current === fetchGen) {
        setChatLoading(false);
        setThreadLoadingMore(false);
      }
    }
    // hydrateEmailBodies is defined below; omit from deps to avoid TDZ on first render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markEmailsAsRead, userEmail, userId]);

  fetchMessagesRef.current = fetchMessages;

  // Hydrate email bodies that are missing or truncated
  const hydrateEmailBodies = useCallback(async (messages: EmailMessage[]) => {
    if (!messages || messages.length === 0) return;
    if (!userId) return;

    const owner = selectedLeadEmailRef.current;
    const withCachedBodies = messages.map((message) => applyCachedEmailBody(message));
    if (withCachedBodies.some((message, index) => message !== messages[index])) {
      setMessages((prev) => {
        if (selectedLeadEmailRef.current !== owner) return prev;
        const next = prev.map((message) => applyCachedEmailBody(message));
        if (owner) persistOfficeThreadCache(owner, next);
        return next;
      });
    }

    const requiresHydration = withCachedBodies.filter((message) => messageNeedsFullBody(message));
    if (requiresHydration.length === 0) return;

    const updates: Record<string, { html: string; preview: string; attachments?: any[]; fullBodyLoaded?: boolean }> = {};
    const applyStoredBodies = async () => {
      const dbIds = requiresHydration
        .map((message) => message.db_id)
        .filter((id) => id != null && String(id).trim() !== '');
      for (let i = 0; i < dbIds.length; i += 25) {
        const chunk = dbIds.slice(i, i + 25);
        const { data } = await supabase
          .from('emails')
          .select('id, message_id, body_html, body_preview, attachments')
          .in('id', chunk);
        (data || []).forEach((row) => {
          const html = String(row.body_html || '').trim();
          if (!html || emailPlainLength(html) === 0) return;
          const key = String(row.message_id || row.id);
          const update = {
            html: renderableEmailHtml(html),
            preview: html,
            attachments: Array.isArray(row.attachments) ? fileAttachmentsForUi(row.attachments) : undefined,
            fullBodyLoaded: true,
          };
          updates[key] = update;
          updates[String(row.id)] = update;
          rememberEmailBody(
            { id: row.id, message_id: row.message_id, db_id: row.id },
            {
              html: update.html,
              preview: update.preview,
              attachments: update.attachments,
              fullBodyLoaded: true,
            },
          );
        });
      }
    };

    await applyStoredBodies();
    if (Object.keys(updates).length > 0) {
      setMessages((prev) => {
        if (selectedLeadEmailRef.current !== owner) return prev;
        const next = dedupeThreadMessages(
          prev.map((message) => {
            const messageId = String(message.message_id || message.id || '');
            const update = updates[messageId] || (message.db_id != null ? updates[String(message.db_id)] : undefined);
            if (!update) return message;
            return {
              ...message,
              body_html: update.html,
              body_preview: update.preview,
              fullBodyLoaded: true,
              bodyLoadFailed: false,
              ...(update.attachments && update.attachments.length > 0
                ? { attachments: fileAttachmentsForUi(update.attachments) }
                : {}),
            };
          }),
        );
        const openSender = selectedLeadEmailRef.current;
        if (openSender) persistOfficeThreadCache(openSender, next);
        return next;
      });
    }

    const stillMissing = requiresHydration.filter((message) => {
      const key = String(message.message_id || message.id || '');
      if (updates[key] || (message.db_id != null && updates[String(message.db_id)])) return false;
      if (hydrateInFlightRef.current.has(key)) return false;
      hydrateInFlightRef.current.add(key);
      return true;
    });

    await Promise.all(
      stillMissing.map(async (message) => {
        const messageId = String(message.message_id || message.id || '');
        const lookupIds = [message.db_id, message.message_id, message.id]
          .map((value) => String(value || '').trim())
          .filter(Boolean);
        if (!lookupIds.length) return;

        try {
          let rawContent = '';
          let attachments: any[] | undefined;
          for (const lookupId of lookupIds) {
            try {
              const result = await fetchEmailBodyFromBackend(userId, lookupId);
              if (result.body && typeof result.body === 'string') {
                rawContent = result.body;
                attachments = Array.isArray(result.attachments)
                  ? fileAttachmentsForUi(result.attachments)
                  : undefined;
                break;
              }
            } catch (err) {
              const status = Number((err as any)?.statusCode || 0);
              if (status !== 404) throw err;
            }
          }
          const complete = Boolean(rawContent && emailPlainLength(rawContent) > 0);
          if (!complete) {
            setMessages((prev) =>
              prev.map((row) =>
                String(row.message_id || row.id) === messageId ? { ...row, bodyLoadFailed: true } : row,
              ),
            );
            return;
          }

          const update = {
            html: renderableEmailHtml(rawContent),
            preview: rawContent,
            attachments,
            fullBodyLoaded: true,
          };
          updates[messageId] = update;
          if (message.db_id != null) updates[String(message.db_id)] = update;
          rememberEmailBody(message, {
            html: update.html,
            preview: update.preview,
            attachments: update.attachments,
            fullBodyLoaded: true,
          });
          setMessages((prev) => {
            if (selectedLeadEmailRef.current !== owner) return prev;
            const next = prev.map((row) => {
              const rowId = String(row.message_id || row.id || '');
              if (rowId !== messageId && String(row.db_id || '') !== String(message.db_id || '')) return row;
              return {
                ...row,
                body_html: update.html,
                body_preview: update.preview,
                fullBodyLoaded: true,
                bodyLoadFailed: false,
                ...(update.attachments && update.attachments.length > 0
                ? { attachments: fileAttachmentsForUi(update.attachments) }
                : {}),
              };
            });
            const openSender = selectedLeadEmailRef.current;
            if (openSender) persistOfficeThreadCache(openSender, next);
            return next;
          });
        } catch (err) {
          const status = Number((err as any)?.statusCode || 0);
          const msg = String((err as any)?.message || err || '');
          setMessages((prev) =>
            prev.map((row) =>
              String(row.message_id || row.id) === messageId ? { ...row, bodyLoadFailed: true } : row,
            ),
          );
          if (status === 404 || /ErrorItemNotFound|not found in the store|ItemNotFound/i.test(msg)) {
            return;
          }
          console.warn('⚠️ Failed to hydrate email body from backend:', msg.slice(0, 180));
        } finally {
          hydrateInFlightRef.current.delete(messageId);
        }
      }),
    );
  }, [userId]);

  useEffect(() => {
    selectedLeadRef.current = selectedLead;
    selectedLeadEmailRef.current = selectedLead?.sender_email ?? null;
  }, [selectedLead]);

  useEffect(() => {
    void fetchMessages();
  }, [selectedLead?.id, fetchMessages]);

  // Live updates: subscribe table-wide and match office inbox / open sender in JS
  useRealtimeRefresh({
    channelName: 'email-office-leads',
    tables: [
      {
        table: 'emails',
        event: '*',
        match: (payload) => {
          const row =
            (payload.new as Record<string, unknown> | null | undefined) ||
            (payload.old as Record<string, unknown> | null | undefined);
          if (!row) return true;
          if (emailRowTouchesOfficeInbox(row)) return true;
          const openSender = selectedLeadEmailRef.current;
          if (openSender && emailRowTouchesSender(row, openSender)) return true;
          return false;
        },
      },
    ],
    debounceMs: 500,
    onChange: () => {
      void fetchEmailLeadsRef.current?.({ quiet: true, bypassCache: true });
      if (selectedLeadEmailRef.current) {
        void fetchMessagesRef.current?.({ quiet: true });
      }
    },
  });

  // Fetch connected leads and contacts for the selected email
  const fetchConnectedLeadsAndContacts = useCallback(async () => {
    if (!selectedLead?.sender_email) {
      setConnectedLeads([]);
      setConnectedContacts([]);
      return;
    }

    setIsLoadingConnections(true);
    try {
      let clientIds = new Set<string>();
      let legacyIds = new Set<number>();
      let contactIds = new Set<number>();
      const leadEmail = selectedLead.sender_email.toLowerCase().trim();

      const sourceRows =
        (Array.isArray(selectedLead.recentEmails) && selectedLead.recentEmails.length > 0
          ? selectedLead.recentEmails
          : inboxEmailsCacheRef.current || []
        ).filter((email: any) => {
          if (Array.isArray(selectedLead.recentEmails) && selectedLead.recentEmails.length > 0) {
            return true;
          }
          const sender = String(email.sender_email || '')
            .toLowerCase()
            .trim();
          return sender === leadEmail;
        });

      sourceRows.forEach((email: any) => {
        if (email.client_id) clientIds.add(String(email.client_id));
        if (email.legacy_id != null) {
          const n = Number(email.legacy_id);
          if (Number.isFinite(n)) legacyIds.add(n);
        }
        if (email.contact_id != null) {
          const n = Number(email.contact_id);
          if (Number.isFinite(n)) contactIds.add(n);
        }
      });

      if (clientIds.size === 0 && legacyIds.size === 0 && contactIds.size === 0) {
        setConnectedLeads([]);
        setConnectedContacts([]);
        return;
      }

      // Fetch leads from new leads table
      const leadsPromises: Promise<any>[] = [];
      if (clientIds.size > 0) {
        leadsPromises.push(
          supabase
            .from('leads')
            .select('id, lead_number, name')
            .in('id', Array.from(clientIds))
        );
      }

      // Fetch leads from legacy leads table
      if (legacyIds.size > 0) {
        leadsPromises.push(
          supabase
            .from('leads_lead')
            .select('id, name, master_id')
            .in('id', Array.from(legacyIds))
        );
      }

      const [newLeadsResult, legacyLeadsResult] = await Promise.all(leadsPromises);

      const leadsList: Array<{ id: string; lead_number: string; name: string; isLegacy: boolean }> = [];

      // Process new leads
      if (newLeadsResult?.data) {
        newLeadsResult.data.forEach((lead: any) => {
          leadsList.push({
            id: lead.id,
            lead_number: lead.lead_number || lead.id,
            name: lead.name || 'Unknown',
            isLegacy: false,
          });
        });
      }

      // Process legacy leads
      if (legacyLeadsResult?.data) {
        for (const lead of legacyLeadsResult.data) {
          let leadNumber: string;
          if (lead.master_id) {
            // It's a sublead - calculate suffix
            const { data: subleads } = await supabase
              .from('leads_lead')
              .select('id')
              .eq('master_id', lead.master_id)
              .not('master_id', 'is', null)
              .order('id', { ascending: true });

            if (subleads) {
              const suffix = subleads.findIndex((sub: any) => sub.id === lead.id) + 2;
              leadNumber = `${lead.master_id}/${suffix}`;
            } else {
              leadNumber = `${lead.master_id}/?`;
            }
          } else {
            // Master lead - use id as lead_number
            leadNumber = String(lead.id);
          }

          leadsList.push({
            id: String(lead.id),
            lead_number: leadNumber,
            name: lead.name || 'Unknown',
            isLegacy: true,
          });
        }
      }

      // Fetch contacts and their associated leads
      const contactsList: Array<{ id: number; name: string; lead_number: string; isLegacy: boolean }> = [];
      if (contactIds.size > 0) {
        const { data: contactsData, error: contactsError } = await supabase
          .from('leads_contact')
          .select('id, name, newlead_id, lead_leadcontact(lead_id)')
          .in('id', Array.from(contactIds));

        if (!contactsError && contactsData) {
          for (const contact of contactsData) {
            let leadNumber: string | null = null;
            let isLegacy = false;
            // Legacy lead linkage lives on the junction table, not on leads_contact.
            const legacyContactLeadId =
              (contact.lead_leadcontact || []).map((link: any) => link?.lead_id).find(Boolean) ?? null;

            // Check if contact is linked to a new lead
            if (contact.newlead_id) {
              const { data: newLead } = await supabase
                .from('leads')
                .select('lead_number')
                .eq('id', contact.newlead_id)
                .maybeSingle();

              if (newLead) {
                leadNumber = newLead.lead_number || contact.newlead_id;
                isLegacy = false;
              }
            }

            // Check if contact is linked to a legacy lead
            if (!leadNumber && legacyContactLeadId) {
              const { data: legacyLead } = await supabase
                .from('leads_lead')
                .select('id, master_id')
                .eq('id', legacyContactLeadId)
                .maybeSingle();

              if (legacyLead) {
                if (legacyLead.master_id) {
                  // Sublead
                  const { data: subleads } = await supabase
                    .from('leads_lead')
                    .select('id')
                    .eq('master_id', legacyLead.master_id)
                    .not('master_id', 'is', null)
                    .order('id', { ascending: true });

                  if (subleads) {
                    const suffix = subleads.findIndex((sub: any) => sub.id === legacyLead.id) + 2;
                    leadNumber = `${legacyLead.master_id}/${suffix}`;
                  } else {
                    leadNumber = `${legacyLead.master_id}/?`;
                  }
                } else {
                  leadNumber = String(legacyLead.id);
                }
                isLegacy = true;
              }
            }

            if (leadNumber) {
              contactsList.push({
                id: contact.id,
                name: contact.name || 'Unknown Contact',
                lead_number: leadNumber,
                isLegacy,
              });
            }
          }
        }
      }

      // Deduplicate leads by lead_number
      const uniqueLeads = leadsList.filter((lead, index, self) =>
        index === self.findIndex((l) => l.lead_number === lead.lead_number)
      );

      setConnectedLeads(uniqueLeads);
      setConnectedContacts(contactsList);
    } catch (error) {
      console.error('Error fetching connected leads and contacts:', error);
      setConnectedLeads([]);
      setConnectedContacts([]);
    } finally {
      setIsLoadingConnections(false);
    }
  }, [selectedLead?.sender_email]);

  // Fetch connected leads/contacts when selectedLead changes
  useEffect(() => {
    fetchConnectedLeadsAndContacts();
  }, [fetchConnectedLeadsAndContacts]);

  useEffect(() => {
    if (selectedLead) {
      setSubject(selectedLead.last_subject ? `Re: ${selectedLead.last_subject}` : '');
      setNewMessage('');
      setAttachments([]);
      setShowAISuggestions(false);
      setAiSuggestions([]);
      cancelComposeAiTypewrite();
      setComposeAiTypewriting(false);
      setAiChatOpen(false);
      setAiChatMessages([]);
      setAiChatRemarks('');
      setAiChatThinking(null);
      setEmailAiScopeSelection(null);
      setEmailAiSelectionPinOffer(null);
      // Message loading is owned by fetchMessages — do NOT setChatLoading(true) here
      // (that races after fetchMessages and leaves the spinner stuck).
      setComposeToRecipients([selectedLead.sender_email].filter(Boolean));
      setComposeCcRecipients([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = '64px';
      }
      setShowSubjectInput(false);
    } else {
      setMessages([]);
      setChatLoading(false);
      setThreadLoadingMore(false);
      setComposeToRecipients([]);
      setComposeCcRecipients([]);
      cancelComposeAiTypewrite();
      setComposeAiTypewriting(false);
      setAiChatOpen(false);
      setAiChatMessages([]);
      setAiChatRemarks('');
      setAiChatThinking(null);
      setEmailAiScopeSelection(null);
      setEmailAiSelectionPinOffer(null);
    }
  }, [selectedLead, cancelComposeAiTypewrite]);

  const adjustTextareaHeight = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const minHeight = isMobile ? 56 : 64;
    const maxHeight = isMobile ? 240 : 320;
    textarea.style.height = `${minHeight}px`;
    const next = Math.min(Math.max(textarea.scrollHeight, minHeight), maxHeight);
    textarea.style.height = `${next}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [isMobile]);

  useEffect(() => {
    adjustTextareaHeight();
  }, [newMessage, isMobile, adjustTextareaHeight]);

  useEffect(() => {
    if (showSubjectInput) {
      subjectInputRef.current?.focus();
    }
  }, [showSubjectInput]);

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (files.length) {
      setAttachments((prev) => [...prev, ...files]);
    }
    event.target.value = '';
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAISuggestions = async () => {
    if (!selectedLead || isLoadingAI) return;

    setIsActionMenuOpen(false);
    setIsLoadingAI(true);
    setShowAISuggestions(true);
    try {
      const result = await fetchAiMessageSuggestion({
        currentMessage: newMessage.trim(),
        conversationHistory: messages.map((msg) => ({
          id: msg.id,
          direction: msg.direction === 'outgoing' ? 'out' : 'in',
          message: msg.body_preview || msg.body_html || '',
          sent_at: msg.sent_at,
          sender_name: msg.sender_name || msg.sender_email,
        })),
        clientName: selectedLead.sender_name,
        requestType: newMessage.trim() ? 'improve' : 'suggest',
      });
      if (result.success) {
        setAiSuggestions(result.suggestion ? [result.suggestion.trim()] : []);
      } else {
        throw new Error(result.error || 'Failed to get AI suggestions');
      }
    } catch (error) {
      console.error('Error getting AI suggestions:', error);
      toast.error('Failed to get AI suggestions');
      setAiSuggestions(['AI suggestions are temporarily unavailable.']);
    } finally {
      setIsLoadingAI(false);
    }
  };

  const applyAISuggestion = (suggestion: string) => {
    setNewMessage(suggestion);
    setShowAISuggestions(false);
    setAiSuggestions([]);
  };

  const handleSendEmail = async () => {
    if (!selectedLead || !userId || !newMessage.trim()) {
      toast.error('Please enter a message before sending');
      return;
    }

    const to =
      composeToRecipients.length > 0
        ? composeToRecipients
        : [selectedLead.sender_email].filter(Boolean);
    if (to.length === 0) {
      toast.error('Add at least one recipient');
      return;
    }

    try {
      setIsSending(true);
      const finalSubject =
        subject.trim() || (selectedLead.last_subject ? `Re: ${selectedLead.last_subject}` : 'Email Response');
      const baseHtml = convertBodyToHtml(newMessage);
      const { html: htmlWithSignature, inlineAttachments } =
        await buildOutgoingHtmlWithSignature(baseHtml);
      const backendAttachments = [
        ...(attachments.length ? await mapAttachmentsForBackend(attachments) : []),
        ...inlineAttachments,
      ];

      await sendEmailViaBackend({
        userId,
        subject: finalSubject,
        bodyHtml: htmlWithSignature,
        to,
        cc: composeCcRecipients.length > 0 ? composeCcRecipients : undefined,
        attachments: backendAttachments.length ? backendAttachments : undefined,
        sendAsMailbox: OFFICE_INBOX_EMAIL,
        sendAsName: currentUserFullName || 'Decker Pex & Co. Law Offices',
        context: {
          contactEmail: selectedLead.sender_email,
          contactName: selectedLead.sender_name,
          leadNumber: selectedLead.id,
          senderName: currentUserFullName || OFFICE_INBOX_EMAIL,
        },
      });

      const outgoingMessage: EmailMessage = {
        id: `local-${Date.now()}`,
        message_id: '',
        subject: finalSubject,
        body_html: baseHtml,
        body_preview: newMessage,
        fullBodyLoaded: true,
        sender_name: currentUserFullName || OFFICE_INBOX_EMAIL,
        sender_email: OFFICE_INBOX_EMAIL,
        recipient_list: [...to, ...composeCcRecipients].join(', '),
        sent_at: new Date().toISOString(),
        direction: 'outgoing',
        attachments: fileAttachmentsForUi(backendAttachments),
      };

      setMessages((prev) => {
        const next = dedupeThreadMessages([...prev, outgoingMessage]);
        persistOfficeThreadCache(selectedLead.sender_email, next);
        return next;
      });
      setNewMessage('');
      setAttachments([]);
      setIsActionMenuOpen(false);
      setShowAISuggestions(false);
      setAiSuggestions([]);
      setComposeToRecipients([selectedLead.sender_email].filter(Boolean));
      setComposeCcRecipients([]);
      stickToBottomRef.current = true;
      setShowEmailSentModal(true);
      if (selectedLead.sender_email) {
        void postEmailIntakeAction('/api/email-intake/staff-send', { email: selectedLead.sender_email }).catch(() => {});
      }
      // Refresh in background but keep the optimistic sent bubble visible
      void fetchMessages({ quiet: true, bypassCache: true });
    } catch (error) {
      console.error('Error sending email:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to send email');
    } finally {
      setIsSending(false);
    }
  };

  const handleMessageChange = (value: string) => {
    cancelComposeAiTypewrite();
    setNewMessage(value);
  };

  const composeAiLead = connectedLeads[0] || null;
  const composeAiLeadIds = composeAiLead
    ? resolveLeadIdForComposeAi({
        id: composeAiLead.id,
        lead_type: composeAiLead.isLegacy ? 'legacy' : null,
      })
    : null;

  const clearEmailAiSelectionScope = useCallback(() => {
    setEmailAiScopeSelection(null);
    setEmailAiSelectionPinOffer(null);
  }, []);

  const readTextareaSelectionForPin = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return null;
    const from = el.selectionStart ?? 0;
    const to = el.selectionEnd ?? 0;
    if (to - from < 12) return null;
    const text = String(el.value || '')
      .slice(from, to)
      .replace(/\u00a0/g, ' ')
      .trim();
    if (text.length < 12) return null;
    return { from, to, text };
  }, []);

  const placeEmailAiSelectionPinOffer = useCallback(
    (selected: { from: number; to: number; text: string }) => {
      if (
        emailAiScopeSelection &&
        emailAiScopeSelection.text === selected.text &&
        emailAiScopeSelection.from === selected.from &&
        emailAiScopeSelection.to === selected.to
      ) {
        setEmailAiSelectionPinOffer(null);
        return;
      }
      const el = textareaRef.current;
      const width = 148;
      if (el) {
        const rect = el.getBoundingClientRect();
        const left = Math.min(
          window.innerWidth - width - 12,
          Math.max(12, rect.left + Math.min(rect.width / 2, 160) - width / 2),
        );
        const top = Math.max(12, rect.top - 40);
        setEmailAiSelectionPinOffer({ ...selected, top, left });
        return;
      }
      setEmailAiSelectionPinOffer({ ...selected, top: 88, left: 24 });
    },
    [emailAiScopeSelection],
  );

  const pinComposeSelectionForAi = useCallback(
    (override?: { from: number; to: number; text: string } | null) => {
      const selected = override || readTextareaSelectionForPin();
      if (!selected?.text) return;
      setEmailAiSelectionPinOffer(null);
      setEmailAiScopeSelection(selected);
      setAiChatOpen(true);
    },
    [readTextareaSelectionForPin],
  );

  useEffect(() => {
    if (!selectedLead) return;
    const el = textareaRef.current;
    if (!el) return;

    const offerFromSelection = () => {
      const selected = readTextareaSelectionForPin();
      if (!selected) {
        setEmailAiSelectionPinOffer(null);
        return;
      }
      placeEmailAiSelectionPinOffer(selected);
    };

    const onPointerUp = () => {
      window.setTimeout(offerFromSelection, 0);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setEmailAiSelectionPinOffer(null);
        return;
      }
      if (event.key === 'Shift' || event.shiftKey || event.key.startsWith('Arrow')) {
        window.setTimeout(offerFromSelection, 0);
      }
    };

    el.addEventListener('mouseup', onPointerUp);
    el.addEventListener('keyup', onKeyUp);
    return () => {
      el.removeEventListener('mouseup', onPointerUp);
      el.removeEventListener('keyup', onKeyUp);
    };
  }, [selectedLead, newMessage, readTextareaSelectionForPin, placeEmailAiSelectionPinOffer]);

  const handleApplyEmailAiChat = async (remarksOverride?: string) => {
    const rawRemarks = (remarksOverride ?? aiChatRemarks).trim();
    if (!rawRemarks || aiChatApplying) return;
    const scopedText = emailAiScopeSelection?.text?.trim() || '';
    const remarks = scopedText
      ? scopeEmailAiRemarksToSelection(rawRemarks, scopedText)
      : rawRemarks;
    setAiChatApplying(true);
    setAiChatThinking('Reading the case and your request…');
    setAiChatMessages((prev) => [
      ...prev,
      {
        role: 'user',
        content: scopedText ? `${rawRemarks}\n\n(Scoped to highlighted section)` : rawRemarks,
      },
    ]);
    setAiChatRemarks('');
    try {
      const result = await runEmailComposeAiChat({
        remarks,
        subject,
        body: newMessage,
        clientName: selectedLead?.sender_name || selectedLead?.sender_email,
        leadNumber: composeAiLead?.lead_number ?? null,
        leadId: composeAiLeadIds?.leadId ?? null,
        isLegacy: composeAiLeadIds?.isLegacy,
        chatHistory: aiChatMessages,
        onThinking: setAiChatThinking,
      });
      if (result.intent === 'action') {
        if (result.subject) setSubject(result.subject);
        if (typeof result.body === 'string') {
          playComposeAiTypewrite(result.body);
        }
        clearEmailAiSelectionScope();
      }
      setAiChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          kind: result.intent === 'question' ? 'answer' : 'change',
          content: result.summary,
        },
      ]);
    } catch (err) {
      console.error(err);
      toast.error(err instanceof Error ? err.message : 'AI request failed');
    } finally {
      setAiChatApplying(false);
      setAiChatThinking(null);
    }
  };

  const handleAttachmentDownload = async (message: EmailMessage, attachment: any) => {
    if (!attachment) return;
    const messageId = message.message_id || message.id;
    const attachmentName = attachment.name || 'attachment';

    const triggerBrowserDownload = (blob: Blob, fileName: string) => {
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    };

    if (attachment.contentBytes) {
      try {
        const byteCharacters = atob(attachment.contentBytes);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: attachment.contentType || 'application/octet-stream' });
        triggerBrowserDownload(blob, attachmentName);
        toast.success(`Downloaded ${attachmentName}`);
      } catch (error) {
        console.error('Error downloading inline attachment:', error);
        toast.error('Failed to download attachment');
      }
      return;
    }

    if (!attachment.id) {
      toast.error('Attachment is not available yet. Please try again later.');
      return;
    }
    if (!userId) {
      toast.error('Please sign in to download attachments.');
      return;
    }
    if (downloadingAttachments[attachment.id]) {
      return;
    }

    setDownloadingAttachments((prev) => ({ ...prev, [attachment.id]: true }));
    toast.loading(`Downloading ${attachmentName}...`, { id: attachment.id });

    try {
      const { blob, fileName } = await downloadAttachmentFromBackend(userId, messageId, attachment.id);
      triggerBrowserDownload(blob, fileName || attachmentName);
      toast.success(`Downloaded ${attachmentName}`, { id: attachment.id });
    } catch (error) {
      console.error('Error downloading attachment via backend:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to download attachment', { id: attachment.id });
    } finally {
      setDownloadingAttachments((prev) => {
        const next = { ...prev };
        delete next[attachment.id];
        return next;
      });
    }
  };

  // Jump to newest message instantly (no smooth scroll animation)
  useEffect(() => {
    if (chatLoading) return;
    if (!stickToBottomRef.current) return;
    const container = messagesContainerRef.current;
    if (!container) return;
    // Double rAF so layout has the latest message heights before jumping
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!stickToBottomRef.current || !messagesContainerRef.current) return;
        messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
      });
    });
  }, [messages, chatLoading, threadLoadingMore]);

  useEffect(() => {
    stickToBottomRef.current = true;
  }, [selectedLead?.id]);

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

  // Format date separator
  const formatDateSeparator = (timestamp: string) => {
    const date = new Date(timestamp);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === today.toDateString()) {
      return 'Today';
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    const diffTime = today.getTime() - date.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 7) {
      return date.toLocaleDateString('en-US', { weekday: 'long' });
    }
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  };

  // Get message preview
  const getMessagePreview = (message: string) => {
    if (!message) return 'No preview';
    const text = message.replace(/<[^>]*>/g, '').trim();
    return text.length > 50 ? text.substring(0, 50) + '...' : text;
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

  const handleDeleteAllEmailsForSender = useCallback(async () => {
    if (!selectedLead?.sender_email) return;

    const senderEmail = selectedLead.sender_email.trim();
    const leadId = selectedLead.id;
    const confirmed = window.confirm(
      `Delete all emails from ${senderEmail} from the database?\n\nThis removes emails from this sender and cannot be undone.`,
    );
    if (!confirmed) return;

    const toNumericIds = (values: unknown[]): number[] =>
      Array.from(
        new Set(
          values
            .map((v) => {
              if (typeof v === 'number' && Number.isFinite(v)) return v;
              const s = String(v ?? '').trim();
              if (!s || s.startsWith('local-') || !/^\d+$/.test(s)) return null;
              const n = Number(s);
              return Number.isSafeInteger(n) ? n : null;
            })
            .filter((n): n is number => n != null),
        ),
      );

    const removeLeadFromUi = () => {
      setLeads((prev) => {
        const next = prev.filter((l) => l.id !== leadId);
        inboxEmailsCacheRef.current = (inboxEmailsCacheRef.current || []).filter((email: any) => {
          const sender = String(email.sender_email || '')
            .toLowerCase()
            .trim();
          return sender !== senderEmail.toLowerCase().trim();
        });
        writeEmailSidepanelCache(OFFICE_INBOX_CACHE_KEY, {
          leads: next,
          emails: inboxEmailsCacheRef.current,
        });
        return next;
      });
      invalidateEmailSidepanelCache(officeThreadCacheKey(senderEmail));
      setSelectedLead(null);
      setMessages([]);
      setShowChat(false);
      setShowActionDropdown(false);
    };

    try {
      setLoading(true);
      let totalDeleted = 0;

      // 1) Fast path: delete known row ids from this thread / inbox cache (PK only)
      const knownIds = toNumericIds([
        ...(selectedLead.recentEmails || []).map((e: any) => e?.id),
        ...messages.map((m) => m.db_id ?? m.id),
      ]);

      if (knownIds.length > 0) {
        // Chunk PK deletes so a single RPC stays small
        for (let i = 0; i < knownIds.length; i += 100) {
          const chunk = knownIds.slice(i, i + 100);
          const { data: deletedKnown, error: knownError } = await supabase.rpc('email_office_delete_ids', {
            p_ids: chunk,
          });
          if (knownError) throw knownError;
          totalDeleted += Number(deletedKnown) || 0;
        }
      }

      // Remove from UI as soon as known rows are gone (or even if none — residual may still run)
      removeLeadFromUi();

      // 2) Drain remaining by sender via indexed RPC (best-effort; don't fail UI on timeout)
      let residualDeleted = 0;
      try {
        for (let i = 0; i < 500; i++) {
          const { data: deletedBatch, error: batchError } = await supabase.rpc('email_office_delete_by_sender', {
            p_sender_email: senderEmail,
            p_limit: 50,
          });
          if (batchError) throw batchError;
          const n = Number(deletedBatch) || 0;
          residualDeleted += n;
          totalDeleted += n;
          if (n === 0) break;
        }
      } catch (residualError: any) {
        console.warn('Residual sender delete stopped:', residualError);
        const code = residualError?.code || residualError?.error_code;
        if (totalDeleted > 0) {
          toast.success(
            `Deleted ${totalDeleted}+ emails from ${senderEmail}. Some older rows may remain — run delete again if they reappear.`,
          );
          return;
        }
        if (code === '57014' || /statement timeout/i.test(String(residualError?.message || ''))) {
          toast.error('Delete timed out before any rows were removed. Try again in a moment.');
          return;
        }
        throw residualError;
      }

      toast.success(
        totalDeleted > 0
          ? `Deleted ${totalDeleted} email${totalDeleted === 1 ? '' : 's'} from ${senderEmail}`
          : `No emails found for ${senderEmail}`,
      );
    } catch (error: any) {
      console.error('Error deleting emails for sender:', error);
      const code = error?.code || error?.error_code;
      const msg =
        code === '57014' || /statement timeout/i.test(String(error?.message || ''))
          ? 'Delete timed out — try again (DB is busy). Partial deletes may have succeeded; refresh if the sender reappears.'
          : error instanceof Error
            ? error.message
            : error?.message || 'Failed to delete emails';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [selectedLead, messages]);

  const closeSelectedEmailThread = () => {
    setSelectedLead(null);
    setMessages([]);
    setShowChat(false);
    setShowActionDropdown(false);
  };

  const handleArchiveEmailThread = async () => {
    if (!selectedLead?.sender_email) {
      toast.error('Select a conversation first');
      return;
    }
    const senderEmail = selectedLead.sender_email.toLowerCase().trim();
    setShowActionDropdown(false);
    try {
      await archiveEmailLeadSender(senderEmail);
      setArchivedSenders((prev) => new Set(prev).add(senderEmail));
      closeSelectedEmailThread();
      toast.success('Conversation archived');
    } catch (error: any) {
      toast.error(
        isMissingEmailLeadsRelation(error)
          ? 'Run sql/2026-12-28_email_leads_archive_and_block.sql to enable archive'
          : 'Failed to archive conversation',
      );
    }
  };

  const handleUnarchiveEmailThread = async () => {
    if (!selectedLead?.sender_email) {
      toast.error('Select a conversation first');
      return;
    }
    const senderEmail = selectedLead.sender_email.toLowerCase().trim();
    setShowActionDropdown(false);
    try {
      await unarchiveEmailLeadSender(senderEmail);
      setArchivedSenders((prev) => {
        const next = new Set(prev);
        next.delete(senderEmail);
        return next;
      });
      closeSelectedEmailThread();
      toast.success('Conversation restored to inbox');
    } catch (error: any) {
      toast.error(
        isMissingEmailLeadsRelation(error)
          ? 'Run sql/2026-12-28_email_leads_archive_and_block.sql to enable archive'
          : 'Failed to restore conversation',
      );
    }
  };

  const openFolderView = (folderId: string) => {
    setShowArchivedView(false);
    setSelectedFolderId(folderId);
    setShowAllFoldersMenu(false);
    setSelectedLead(null);
    setShowChat(false);
    setMessages([]);
  };

  const closeFolderView = () => {
    setSelectedFolderId(null);
    setShowAllFoldersMenu(false);
    setSelectedLead(null);
    setShowChat(false);
    setMessages([]);
  };

  const openCreateFolderModal = () => {
    setEditingFolder(null);
    setNewFolderName('');
    setShowCreateFolderModal(true);
  };

  const openRenameFolderModal = (folder: EmailLeadFolder) => {
    setEditingFolder(folder);
    setNewFolderName(folder.name);
    setShowAllFoldersMenu(false);
    setShowCreateFolderModal(true);
  };

  const handleCreateFolder = async () => {
    const name = newFolderName.trim();
    if (!name) {
      toast.error('Enter a folder name');
      return;
    }
    setCreatingFolder(true);
    try {
      if (editingFolder) {
        const folder = await renameEmailLeadFolder(editingFolder.id, name);
        setFolders((prev) =>
          prev
            .map((item) => (item.id === folder.id ? folder : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        setNewFolderName('');
        setEditingFolder(null);
        setShowCreateFolderModal(false);
        toast.success(`Folder renamed to ${folder.name}`);
        return;
      }
      const folder = await createEmailLeadFolder(name);
      setFolders((prev) => [...prev, folder].sort((a, b) => a.name.localeCompare(b.name)));
      setNewFolderName('');
      setShowCreateFolderModal(false);
      toast.success(`Folder ${folder.name} created`);
    } catch (error: any) {
      toast.error(
        isMissingEmailLeadsRelation(error)
          ? 'Run sql/2026-12-28_email_lead_folders.sql to enable folders'
          : error?.code === '23505'
            ? 'A folder with that name already exists'
            : editingFolder
              ? 'Failed to rename folder'
              : 'Failed to create folder',
      );
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleMoveSelectedLeadToFolder = async (folderId: string | null) => {
    if (!selectedLead?.sender_email) {
      toast.error('Select a conversation first');
      return;
    }
    const senderEmail = selectedLead.sender_email.toLowerCase().trim();
    setMovingToFolder(true);
    try {
      await moveEmailLeadToFolder(senderEmail, folderId);
      setFolderBySender((prev) => {
        const next = new Map(prev);
        if (folderId) next.set(senderEmail, folderId);
        else next.delete(senderEmail);
        return next;
      });
      setShowMoveFolderModal(false);
      setShowActionDropdown(false);
      toast.success(folderId ? 'Moved to folder' : 'Moved back to inbox');
    } catch (error: any) {
      toast.error(
        isMissingEmailLeadsRelation(error)
          ? 'Run sql/2026-12-28_email_lead_folders.sql to enable folders'
          : 'Failed to move email',
      );
    } finally {
      setMovingToFolder(false);
    }
  };

  const handleBlockEmailSender = async () => {
    if (!selectedLead?.sender_email) {
      toast.error('Select a conversation first');
      return;
    }
    const senderEmail = selectedLead.sender_email.toLowerCase().trim();
    if (isAlwaysVisibleEmailLeadsSender(senderEmail)) {
      toast.error('This test sender cannot be blocked');
      return;
    }
    const confirmed = window.confirm(
      `Block ${senderEmail}?\n\nThis removes the thread from Email Leads and keeps future emails from this sender out of this page.`,
    );
    if (!confirmed) return;
    setShowActionDropdown(false);
    try {
      await blockEmailLeadSender(senderEmail);
      try {
        await unarchiveEmailLeadSender(senderEmail);
      } catch {
        /* archive table may be empty or missing */
      }
      setBlockedSenders((prev) => new Set(prev).add(senderEmail));
      blockedSendersRef.current = new Set(blockedSendersRef.current).add(senderEmail);
      setArchivedSenders((prev) => {
        const next = new Set(prev);
        next.delete(senderEmail);
        return next;
      });
      setLeads((prev) => {
        const next = prev.filter((lead) => lead.sender_email.toLowerCase().trim() !== senderEmail);
        inboxEmailsCacheRef.current = (inboxEmailsCacheRef.current || []).filter((email: any) => {
          const sender = String(email.sender_email || '').toLowerCase().trim();
          return sender !== senderEmail;
        });
        writeEmailSidepanelCache(OFFICE_INBOX_CACHE_KEY, {
          leads: next,
          emails: inboxEmailsCacheRef.current,
        });
        return next;
      });
      closeSelectedEmailThread();
      toast.success('Email blocked');
    } catch (error: any) {
      toast.error(
        isMissingEmailLeadsRelation(error)
          ? 'Run sql/2026-12-28_email_leads_archive_and_block.sql to enable blocking'
          : 'Failed to block email',
      );
    }
  };

  // Handle convert to lead
  const handleConvertToLead = async (lead: EmailLead) => {
    if (convertingLeadRef.current) return;
    convertingLeadRef.current = true;
    setConvertingLead(true);
    setShowActionDropdown(false);
    try {
      let createdBy = userEmail.trim();
      if (!createdBy) {
        const { data: sessionData } = await supabase.auth.getSession();
        createdBy = sessionData.session?.user?.email || '';
      }
      if (!createdBy) {
        toast.error('User not authenticated');
        return;
      }

      const leadName = lead.sender_name?.trim() || lead.sender_email.split('@')[0] || 'Email Lead';
      const entryText = await entryEmailSourceText(lead, messages);
      const sourceCode = extractParenthesizedSourceCode(entryText);
      const matchedSource = sourceCode == null ? null : await resolveActiveLeadSource(sourceCode);

      let data: any = null;
      let error: any = null;
      if (matchedSource && sourceCode != null) {
        const created = await supabase.rpc('create_lead_with_source_validation', {
          p_lead_name: leadName,
          p_lead_email: lead.sender_email,
          p_lead_phone: null,
          p_lead_topic: 'Email Inquiry',
          p_lead_language: 'English',
          p_lead_source: matchedSource.name,
          p_created_by: createdBy,
          p_source_code: sourceCode,
          p_balance_currency: 'NIS',
          p_proposal_currency: 'NIS',
        });
        data = created.data;
        error = created.error;
      } else {
        const created = await supabase.rpc('create_new_lead_v3', {
          p_lead_name: leadName,
          p_lead_email: lead.sender_email,
          p_lead_phone: null,
          p_lead_topic: 'Email Inquiry',
          p_lead_language: 'English',
          p_lead_source: 'Email',
          p_created_by: createdBy,
          p_balance_currency: 'NIS',
          p_proposal_currency: 'NIS'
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
      if (!newLead) {
        toast.error('Could not create lead');
        return;
      }

      const linkPromise = linkSenderEmailsToLead({
        senderEmail: lead.sender_email,
        knownIds: threadEmailIds(lead, messages),
        clientId: newLead.id,
        legacyId: null,
      });
      const sourceSavePromise = matchedSource && sourceCode != null
        ? supabase
            .from('leads')
            .update({
              utm_params: {
                arrived_via_email: true,
                email_source_code: sourceCode,
              },
            })
            .eq('id', newLead.id)
        : Promise.resolve({ error: null });

      const [updateError] = await Promise.all([linkPromise, sourceSavePromise]);
      if (updateError) {
        console.error('Error linking emails to lead:', updateError);
      }

      toast.success(`Lead ${newLead.lead_number} created successfully!`);

      setLeads(prevLeads => prevLeads.filter(l => l.id !== lead.id));
      setSelectedLead(null);
      window.location.href = `/clients/${newLead.lead_number}`;

    } catch (error) {
      console.error('Error converting lead:', error);
      toast.error('Failed to convert lead');
    } finally {
      convertingLeadRef.current = false;
      setConvertingLead(false);
    }
  };

  // Handle create sublead
  const handleCreateSublead = async (parentLead: any) => {
    if (!selectedLead) return;

    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) {
        toast.error('User not authenticated');
        return;
      }

      const leadName = selectedLead.sender_name?.trim() || selectedLead.sender_email.split('@')[0] || 'Email Lead';
      const entryText = await entryEmailSourceText(selectedLead, messages);
      const subLeadSourceCode = extractParenthesizedSourceCode(entryText);
      const matchedSource = subLeadSourceCode == null ? null : await resolveActiveLeadSource(subLeadSourceCode);
      const parentLeadNumber = parentLead.lead_number;

      // Generate sublead number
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
        const numericMatch = parentLead.lead_number.match(/\d+/);
        if (numericMatch) {
          masterId = parseInt(numericMatch[0], 10);
          manualId = parentLead.lead_number;
        }
      }

      const subLeadData: Record<string, any> = {
        lead_number: subLeadNumber,
        master_id: masterId,
        manual_id: manualId,
        name: leadName,
        email: selectedLead.sender_email,
        phone: null,
        mobile: null,
        topic: 'Email Inquiry',
        language: 'English',
        source: matchedSource?.name || 'Email',
        ...(matchedSource ? { source_id: matchedSource.id } : {}),
        ...(matchedSource && subLeadSourceCode != null
          ? {
              utm_params: {
                arrived_via_email: true,
                email_source_code: subLeadSourceCode,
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
            phone: null,
            email: selectedLead.sender_email,
            newlead_id: insertedSubLead.id,
            cdate: currentDate,
            udate: currentDate
          }]);

        if (contactError) {
          console.error('Error creating contact:', contactError);
        } else {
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

      const updateError = await linkSenderEmailsToLead({
        senderEmail: selectedLead.sender_email,
        knownIds: threadEmailIds(selectedLead, messages),
        clientId: insertedSubLead.id,
        legacyId: null,
      });

      if (updateError) {
        console.error('Error linking emails to sublead:', updateError);
      }

      toast.success(`Sublead ${subLeadNumber} created successfully!`);

      setLeads(prevLeads => prevLeads.filter(l => l.id !== selectedLead.id));
      setSelectedLead(null);
      setShowLeadSearchModal(false);
      setShowActionDropdown(false);

      window.location.href = `/clients/${subLeadNumber}`;

    } catch (error) {
      console.error('Error creating sublead:', error);
      toast.error('Failed to create sublead');
    } finally {
      setLoading(false);
    }
  };

  // Handle navigation to client page
  const handleNavigateToClient = (leadNumber: string, event: React.MouseEvent) => {
    const url = `/clients/${leadNumber}`;

    if (event.ctrlKey || event.metaKey) {
      // Open in new tab
      window.open(url, '_blank');
    } else {
      // Navigate in current tab
      window.location.href = url;
    }
  };

  // Handle add as contact to lead
  const handleAddAsContact = async (targetLead: any) => {
    if (!selectedLead) return;

    try {
      setLoading(true);
      const leadName = selectedLead.sender_name?.trim() || selectedLead.sender_email.split('@')[0] || 'Email Contact';
      const targetLeadId = targetLead.id;
      const isLegacyLead = targetLead.isLegacy;

      if (isLegacyLead) {
        const { data: maxContactId } = await supabase
          .from('leads_contact')
          .select('id')
          .order('id', { ascending: false })
          .limit(1)
          .single();

        const newContactId = maxContactId ? maxContactId.id + 1 : 1;
        const currentDate = new Date().toISOString().split('T')[0];

        let contactResult = await supabase
          .from('leads_contact')
          .insert([{
            id: newContactId,
            name: leadName,
            mobile: null,
            phone: null,
            email: selectedLead.sender_email,
            cdate: currentDate,
            udate: currentDate
          }])
          .select('id')
          .single();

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
              phone: null,
              email: selectedLead.sender_email,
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
            lead_id: targetLeadId,
            main: 'false'
          }]);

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
      } else {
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
            phone: null,
            email: selectedLead.sender_email,
            newlead_id: targetLeadId,
            cdate: currentDate,
            udate: currentDate
          }]);

        if (contactError) {
          console.error('Error creating contact:', contactError);
          toast.error('Failed to create contact');
          return;
        }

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
            newlead_id: targetLeadId,
            main: 'false'
          }]);

        if (relationshipError) {
          console.error('Error creating contact relationship:', relationshipError);
          toast.error('Failed to link contact to lead');
          return;
        }
      }

      const updateError = await linkSenderEmailsToLead({
        senderEmail: selectedLead.sender_email,
        knownIds: threadEmailIds(selectedLead, messages),
        clientId: isLegacyLead ? null : targetLeadId,
        legacyId: isLegacyLead ? targetLeadId : null,
      });

      if (updateError) {
        console.error('Error linking emails to lead:', updateError);
      }

      toast.success(`Contact added to lead ${targetLead.lead_number} successfully!`);

      setLeads(prevLeads => prevLeads.filter(l => l.id !== selectedLead.id));
      setSelectedLead(null);
      setShowLeadSearchModal(false);
      setShowActionDropdown(false);

      window.location.href = `/clients/${targetLead.lead_number}`;

    } catch (error) {
      console.error('Error adding contact:', error);
      toast.error('Failed to add contact');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-white z-[9999] overflow-hidden">
      <style>{`
        .email-content a,
        .email-content a:link,
        .email-content a:visited {
          color: #2563eb !important;
          text-decoration: underline !important;
          text-underline-offset: 2px;
        }
        .email-content a:hover {
          color: #1d4ed8 !important;
        }
        .email-content-outgoing,
        .email-content-outgoing * {
          color: #111827 !important;
          background: transparent !important;
          background-color: transparent !important;
        }
        .email-content-outgoing a,
        .email-content-outgoing a:link,
        .email-content-outgoing a:visited {
          color: #2563eb !important;
          text-decoration: underline !important;
          text-underline-offset: 2px;
        }
        .email-content-outgoing a:hover {
          color: #1d4ed8 !important;
        }
      `}</style>
      <div className={`flex h-full min-h-0 overflow-hidden ${aiChatOpen ? 'md:pr-[28rem]' : ''}`} style={{ height: 'calc(100vh - var(--win-taskbar, 0px))', maxHeight: 'calc(100vh - var(--win-taskbar, 0px))' }}>
          {/* Desktop: grey icon rail — All / Unread / Read (WhatsApp Leads style) */}
          {(!isMobile || !showChat) && (
            <div className={`relative flex h-full min-h-0 flex-shrink-0 flex-col border-r border-gray-200 bg-gray-50 ${isMobile ? 'w-40' : 'w-52'}`}>
              <div className="flex w-full flex-col items-stretch gap-2 px-2 pt-4">
                {(
                  [
                    { filter: 'all' as const, label: 'All', Icon: ChatBubbleLeftRightIcon },
                    { filter: 'unread' as const, label: 'Unread', Icon: InboxIcon },
                    { filter: 'read' as const, label: 'Read', Icon: WhatsAppDoubleCheckIcon },
                  ] as const
                ).map(({ filter, label, Icon }) => {
                  const isActive = readFilter === filter;
                  return (
                    <button
                      key={filter}
                      type="button"
                      title={`${label} conversations`}
                      aria-label={`${label} conversations`}
                      aria-pressed={isActive}
                      onClick={() => setReadFilter(filter)}
                      className={`flex w-full items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left outline-none ring-0 transition-colors ${
                        isActive ? 'bg-gray-300 text-gray-900' : 'text-gray-600 hover:bg-gray-300/70'
                      }`}
                    >
                      <Icon className="h-5 w-5 flex-shrink-0" />
                      <span className="text-xs font-medium">{label}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex min-h-0 flex-1 flex-col px-2">
                <button
                  type="button"
                  onClick={openCreateFolderModal}
                  className="btn btn-primary btn-sm h-9 min-h-9 w-full rounded-full"
                >
                  <FolderPlusIcon className="h-4 w-4" />
                  Create folder
                </button>
                <div className="mt-2 flex flex-col gap-1">
                  {visibleFolders.map((folder) => {
                    const isActive = selectedFolderId === folder.id && !showArchivedView;
                    const stats = folderStats(folder.id);
                    return (
                      <div
                        key={folder.id}
                        className={`flex min-w-0 items-center rounded-lg ${
                          isActive ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-gray-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openFolderView(folder.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-xs font-medium"
                          title={folder.name}
                        >
                          <span className="relative shrink-0">
                            <FolderIcon className="h-4 w-4" />
                            {stats.hasUnread && (
                              <span
                                className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ${
                                  isActive ? 'bg-white' : 'bg-blue-500'
                                }`}
                                aria-label="Unread emails"
                              />
                            )}
                          </span>
                          <span className="truncate">{folder.name}</span>
                          <span className={`ml-auto shrink-0 tabular-nums ${isActive ? 'text-white/90' : 'text-gray-500'}`}>
                            {stats.count}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openRenameFolderModal(folder)}
                          className={`mr-1 rounded-md p-1 ${isActive ? 'hover:bg-blue-500' : 'hover:bg-gray-300'}`}
                          aria-label={`Rename ${folder.name}`}
                          title="Rename folder"
                        >
                          <PencilSquareIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {folders.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllFoldersMenu((prev) => !prev)}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-gray-700 hover:bg-gray-200"
                    >
                      <EllipsisHorizontalIcon className="h-4 w-4" />
                      More
                    </button>
                  )}
                </div>
                {showAllFoldersMenu && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowAllFoldersMenu(false)} />
                    <ul className="absolute left-full top-40 z-50 ml-2 max-h-72 w-64 overflow-y-auto rounded-box border border-gray-200 bg-white p-2 shadow-lg">
                      {folders.map((folder) => {
                        const stats = folderStats(folder.id);
                        return (
                        <li key={folder.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openFolderView(folder.id)}
                            className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-gray-50 ${
                              selectedFolderId === folder.id ? 'bg-blue-50 text-blue-700' : 'text-gray-800'
                            }`}
                          >
                            <span className="relative shrink-0">
                              <FolderIcon className="h-4 w-4" />
                              {stats.hasUnread && (
                                <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-blue-500" aria-label="Unread emails" />
                              )}
                            </span>
                            <span className="truncate">{folder.name}</span>
                            <span className="ml-auto shrink-0 tabular-nums text-gray-500">{stats.count}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openRenameFolderModal(folder)}
                            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                            aria-label={`Rename ${folder.name}`}
                            title="Rename folder"
                          >
                            <PencilSquareIcon className="h-4 w-4" />
                          </button>
                        </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </div>
              <div className="w-full px-2 pb-4">
                <button
                  type="button"
                  title="Archived conversations"
                  aria-label="Archived conversations"
                  aria-pressed={showArchivedView}
                  onClick={() => {
                    setSelectedFolderId(null);
                    setShowArchivedView((prev) => !prev);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left outline-none ring-0 transition-colors ${
                    showArchivedView ? 'bg-gray-300 text-gray-900' : 'text-gray-600 hover:bg-gray-300/70'
                  }`}
                >
                  <ArchiveBoxIcon className="h-5 w-5 flex-shrink-0" />
                  <span className="text-xs font-medium">Archive</span>
                </button>
              </div>
            </div>
          )}

          {/* Left Panel - Leads List (full height to top of screen) */}
          <div className={`${isMobile ? 'min-w-0 flex-1' : 'w-96'} border-r border-gray-200 flex h-full min-h-0 shrink-0 flex-col ${isMobile && showChat ? 'hidden' : ''} overflow-hidden bg-white`}>
            {/* Mobile list header */}
            {isMobile && (
              <div className="flex shrink-0 items-center justify-between border-b border-gray-200 bg-white px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <EnvelopeIcon className="h-5 w-5 shrink-0 text-blue-600" />
                  <h2 className="truncate text-base font-bold text-gray-900">
                    {showArchivedView ? 'Archived' : selectedFolder ? selectedFolder.name : 'Email Leads'}
                  </h2>
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800">
                    {showArchivedView ? archivedLeadCount : selectedFolder ? folderLeadCount : inboxLeadCount}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => window.history.back()}
                  className="btn btn-ghost btn-circle btn-sm shrink-0"
                  aria-label="Close"
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
            {/* Search Bar */}
            <div className="p-3.5 border-b border-gray-200 flex-shrink-0 bg-white">
              {selectedFolder && !showArchivedView && (
                <div className="mb-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeFolderView}
                    className="btn btn-ghost btn-sm rounded-full px-2"
                    aria-label="Back to inbox"
                  >
                    <ChevronLeftIcon className="h-5 w-5" />
                    Back
                  </button>
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <FolderIcon className="h-5 w-5 shrink-0 text-blue-600" />
                    <span className="truncate text-sm font-semibold text-gray-900">{selectedFolder.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRenameFolderModal(selectedFolder)}
                    className="btn btn-ghost btn-sm rounded-full px-2"
                    aria-label="Rename folder"
                  >
                    <PencilSquareIcon className="h-4 w-4" />
                    Rename
                  </button>
                </div>
              )}
              <div className="relative">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search by email or name..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-3 py-2.5 text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>
              {isMobile && (
                <div className="mt-3 flex gap-2">
                  {(['all', 'unread', 'read'] as const).map((filter) => {
                    const label = filter === 'all' ? 'All' : filter === 'unread' ? 'Unread' : 'Read';
                    const isActive = readFilter === filter;
                    return (
                      <button
                        key={filter}
                        type="button"
                        onClick={() => setReadFilter(filter)}
                        className={`flex-1 rounded-lg border-0 px-2 py-1.5 text-xs font-medium outline-none ring-0 transition-all ${
                          isActive
                            ? 'bg-gray-200 font-semibold text-gray-800'
                            : 'bg-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
              {isMobile && (
                <button
                  type="button"
                  aria-pressed={showArchivedView}
                  onClick={() => {
                    setSelectedFolderId(null);
                    setShowArchivedView((prev) => !prev);
                  }}
                  className={`mt-2 flex w-full items-center justify-center gap-2 rounded-lg border-0 px-2 py-2 text-xs font-medium outline-none ring-0 transition-all ${
                    showArchivedView
                      ? 'bg-gray-200 font-semibold text-gray-800'
                      : 'bg-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-700'
                  }`}
                >
                  <ArchiveBoxIcon className="h-4 w-4 flex-shrink-0" />
                  {showArchivedView ? 'Showing archived' : 'Archive'}
                </button>
              )}
            </div>

            {/* Leads List */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden">
              {loading ? (
                <div className="flex items-center justify-center h-32">
                  <div className="loading loading-spinner loading-lg text-blue-600"></div>
                </div>
              ) : filteredLeads.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  {showArchivedView ? (
                    <ArchiveBoxIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  ) : (
                    <EnvelopeIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  )}
                  <p className="text-lg font-medium">
                    {showArchivedView
                      ? 'No archived conversations'
                      : selectedFolder
                        ? 'No emails in this folder'
                        : 'No email leads found'}
                  </p>
                  <p className="text-sm">
                    {showArchivedView
                      ? searchTerm
                        ? 'No archived conversations match your search'
                        : 'Archived conversations will appear here'
                      : selectedFolder
                        ? 'Move email threads here from Actions'
                        : searchTerm
                          ? 'No leads match your search criteria'
                          : 'New leads will appear here when emails are received at office@lawoffice.org.il'}
                  </p>
                </div>
              ) : (
                filteredLeads.map((lead) => {
                  const isSelected = selectedLead?.id === lead.id;
                  const leadPreviewRtl = emailContentLikelyHebrew(lead.last_subject, lead.last_message_preview);

                  return (
                    <div
                      key={lead.id}
                      onClick={() => {
                        setSelectedLead(lead);
                        if (isMobile) {
                          setShowChat(true);
                        }
                      }}
                      className={`p-3 md:p-3.5 border-b border-gray-100 cursor-pointer hover:bg-gray-50 transition-colors overflow-hidden ${isSelected ? 'bg-blue-50 border-l-4 border-l-blue-500' : ''
                        }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 w-full">
                        {/* Avatar */}
                        <div className="w-10 h-10 md:w-11 md:h-11 rounded-full flex items-center justify-center flex-shrink-0 relative border bg-blue-100 border-blue-200 text-blue-700">
                          {lead.sender_name && lead.sender_name !== lead.sender_email ? (
                            <span className="font-semibold text-sm md:text-base">
                              {lead.sender_name.charAt(0).toUpperCase()}
                            </span>
                          ) : (
                            <EnvelopeIcon className="w-5 h-5 text-blue-700" />
                          )}
                          {/* Connection indicator icon */}
                          {leadsWithConnections.get(lead.id) && (
                            <div className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full border-2 border-white flex items-center justify-center shadow-sm" style={{ backgroundColor: '#4218cc' }}>
                              <LinkIcon className="w-2.5 h-2.5 text-white" />
                            </div>
                          )}
                        </div>

                        {/* Lead Info */}
                        <div className="flex-1 min-w-0 overflow-hidden">
                          <div className="flex items-center justify-between gap-2 mb-0.5 min-w-0">
                            <div className="flex flex-col min-w-0 flex-1">
                              <h3 className="font-semibold text-base text-gray-900 truncate">
                                {lead.sender_name && lead.sender_name !== lead.sender_email
                                  ? lead.sender_name
                                  : lead.sender_email || 'Unknown Sender'}
                              </h3>
                              {lead.sender_name && lead.sender_name !== lead.sender_email && (
                                <p className="text-xs text-gray-500 truncate">
                                  {lead.sender_email}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <span className="text-xs text-gray-500 whitespace-nowrap">
                                {formatTime(lead.last_message_at)}
                              </span>
                              <span className={`text-xs rounded-full px-1.5 py-0.5 min-w-[1.25rem] h-5 flex items-center justify-center flex-shrink-0 ${lead.unread_count && lead.unread_count > 0 ? 'bg-blue-500 text-white' : 'invisible'}`}>
                                {lead.unread_count && lead.unread_count > 0 ? lead.unread_count : '0'}
                              </span>
                            </div>
                          </div>

                          <p
                            dir={leadPreviewRtl ? 'rtl' : 'ltr'}
                            className="text-sm text-gray-600 truncate mb-0.5 font-medium text-start"
                            title={lead.last_subject || undefined}
                          >
                            {truncateSidepanelTitle(lead.last_subject, 28)}
                          </p>
                          <p
                            dir={leadPreviewRtl ? 'rtl' : 'ltr'}
                            className="text-sm text-gray-500 truncate text-start"
                          >
                            {getMessagePreview(lead.last_message_preview)}
                          </p>

                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel - Chat (header only above main content) */}
          <div className={`${isMobile ? 'w-full' : 'flex-1'} relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-slate-100 ${isMobile && !showChat ? 'hidden' : ''}`} style={isMobile ? { height: 'calc(100vh - var(--win-taskbar, 0px))', overflow: 'hidden', position: 'fixed', top: 0, left: 0, right: 0, bottom: 'var(--win-taskbar, 0px)', zIndex: 40 } : {}}>
            {/* Page header — list title OR selected chat header (frosted) */}
            {!isMobile && (
              <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 border-b border-white/40 bg-white/55 px-4 py-3 shadow-sm backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40 md:px-6 md:py-3">
                {selectedLead ? (
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100">
                        {selectedLead.sender_name && selectedLead.sender_name !== selectedLead.sender_email ? (
                          <span className="text-lg font-semibold text-blue-600">
                            {selectedLead.sender_name.charAt(0).toUpperCase()}
                          </span>
                        ) : (
                          <EnvelopeIcon className="h-5 w-5 text-blue-600" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate font-semibold text-gray-900">
                          {selectedLead.sender_name && selectedLead.sender_name !== selectedLead.sender_email
                            ? selectedLead.sender_name
                            : selectedLead.sender_email || 'Unknown Sender'}
                        </h3>
                        {selectedLead.sender_name && selectedLead.sender_name !== selectedLead.sender_email && (
                          <p className="truncate text-sm text-gray-500">{selectedLead.sender_email}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        className="inline-flex items-center gap-2 bg-transparent text-black hover:opacity-70 disabled:opacity-50"
                        onClick={() => setAiChatOpen(true)}
                        disabled={aiChatApplying}
                        title="AI email assistant"
                      >
                        <SparklesIcon className="h-5 w-5" />
                        <span className="text-sm font-semibold">AI</span>
                      </button>
                      {(connectedLeads.length > 0 || connectedContacts.length > 0 || isLoadingConnections) && (
                        <div className="relative">
                          <button
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowConnectedLeadsDropdown(!showConnectedLeadsDropdown);
                              setShowActionDropdown(false);
                            }}
                          >
                            <LinkIcon className="mr-2 h-4 w-4" />
                            Connected Leads
                            <ChevronDownIcon className="ml-2 h-4 w-4" />
                          </button>
                          {showConnectedLeadsDropdown && (
                            <>
                              <div
                                className="fixed inset-0 z-40"
                                onClick={() => setShowConnectedLeadsDropdown(false)}
                              />
                              <ul
                                className="absolute right-0 top-full z-50 mt-2 menu max-h-[70vh] w-80 overflow-y-auto rounded-box border border-gray-200 bg-base-100 p-2 shadow-lg"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isLoadingConnections ? (
                                  <li>
                                    <div className="flex items-center gap-2 py-2 text-sm text-gray-500">
                                      <span className="loading loading-spinner loading-xs"></span>
                                      <span>Loading connections...</span>
                                    </div>
                                  </li>
                                ) : (
                                  <>
                                    {connectedLeads.map((lead) => (
                                      <li key={`lead-${lead.id}`}>
                                        <button
                                          onClick={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setShowConnectedLeadsDropdown(false);
                                            handleNavigateToClient(lead.lead_number, e);
                                          }}
                                          className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-gray-100"
                                        >
                                          <UserGroupIcon className="h-4 w-4 flex-shrink-0 text-blue-600" />
                                          <div className="min-w-0 flex-1">
                                            <div className="truncate text-sm font-medium text-gray-900">{lead.name}</div>
                                            <div className="truncate text-xs text-gray-500">{lead.lead_number}</div>
                                          </div>
                                        </button>
                                      </li>
                                    ))}
                                    {connectedContacts.map((contact) => (
                                      <li key={`contact-${contact.id}`}>
                                        <button
                                          onClick={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setShowConnectedLeadsDropdown(false);
                                            handleNavigateToClient(contact.lead_number, e);
                                          }}
                                          className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-gray-100"
                                        >
                                          <LinkIcon className="h-4 w-4 flex-shrink-0 text-purple-600" />
                                          <div className="min-w-0 flex-1">
                                            <div className="truncate text-sm font-medium text-gray-900">{contact.name}</div>
                                            <div className="truncate text-xs text-gray-500">Lead: {contact.lead_number}</div>
                                          </div>
                                        </button>
                                      </li>
                                    ))}
                                    {connectedLeads.length === 0 && connectedContacts.length === 0 && !isLoadingConnections && (
                                      <li>
                                        <div className="py-2 text-center text-sm text-gray-500">No connected leads or contacts</div>
                                      </li>
                                    )}
                                  </>
                                )}
                              </ul>
                            </>
                          )}
                        </div>
                      )}
                      <span
                        className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full bg-slate-200/90 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700"
                        title="Messages"
                      >
                        {selectedLead.message_count}
                      </span>
                      <div className="relative">
                        <button
                          className="btn btn-primary btn-sm h-9 min-h-9 rounded-full px-4"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowActionDropdown(!showActionDropdown);
                            setShowConnectedLeadsDropdown(false);
                          }}
                        >
                          <UserPlusIcon className="mr-1.5 h-4 w-4" />
                          Actions
                          <ChevronDownIcon className="ml-1.5 h-4 w-4" />
                        </button>
                        {showActionDropdown && (
                          <>
                            <div
                              className="fixed inset-0 z-40"
                              onClick={() => setShowActionDropdown(false)}
                            />
                            <ul
                              className="absolute right-0 top-full z-50 mt-2 menu w-64 rounded-box border border-gray-200 bg-base-100 p-2 shadow-lg"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    handleConvertToLead(selectedLead);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <UserPlusIcon className="h-4 w-4" />
                                  <span>Convert to Lead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setActionType('sublead');
                                    setShowLeadSearchModal(true);
                                    setLeadSearchQuery('');
                                    setLeadSearchResults([]);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <UserGroupIcon className="h-4 w-4" />
                                  <span>Create a Sublead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setActionType('contact');
                                    setShowLeadSearchModal(true);
                                    setLeadSearchQuery('');
                                    setLeadSearchResults([]);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <LinkIcon className="h-4 w-4" />
                                  <span>Add as Contact to Lead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setShowMoveFolderModal(true);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <FolderIcon className="h-4 w-4" />
                                  <span>Move to folder</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    if (showArchivedView) {
                                      void handleUnarchiveEmailThread();
                                    } else {
                                      void handleArchiveEmailThread();
                                    }
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  {showArchivedView ? (
                                    <ArchiveBoxArrowDownIcon className="h-4 w-4" />
                                  ) : (
                                    <ArchiveBoxIcon className="h-4 w-4" />
                                  )}
                                  <span>{showArchivedView ? 'Restore from archive' : 'Archive email'}</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    void handleBlockEmailSender();
                                  }}
                                  className="flex w-full items-center gap-2 text-left text-error hover:bg-error/10"
                                >
                                  <NoSymbolIcon className="h-4 w-4" />
                                  <span>Block email</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    void handleDeleteAllEmailsForSender();
                                  }}
                                  className="flex w-full items-center gap-2 text-left text-error hover:bg-error/10"
                                >
                                  <TrashIcon className="h-4 w-4" />
                                  <span>Delete all emails</span>
                                </button>
                              </li>
                            </ul>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-4">
                    <EnvelopeIcon className="h-6 w-6 shrink-0 text-blue-600 md:h-7 md:w-7" />
                    <h2 className="shrink-0 text-lg font-bold text-gray-900 md:text-2xl">
                      {showArchivedView ? 'Archived' : selectedFolder ? selectedFolder.name : 'Email Leads'}
                    </h2>
                    <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                      {showArchivedView
                        ? `${archivedLeadCount} Archived`
                        : selectedFolder
                          ? `${folderLeadCount} Leads`
                          : `${inboxLeadCount} Leads`}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => window.history.back()}
                  className="btn btn-ghost btn-circle shrink-0"
                  aria-label="Close"
                >
                  <svg className="h-5 w-5 md:h-6 md:w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            )}
            {selectedLead ? (
              <>
                {/* Mobile Chat Header (frosted) */}
                {isMobile && (
                  <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-2 border-b border-white/40 bg-white/55 p-4 shadow-sm backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40">
                    <button
                      onClick={() => setShowChat(false)}
                      className="btn btn-ghost btn-circle btn-sm flex-shrink-0"
                    >
                      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-blue-100">
                        {selectedLead.sender_name && selectedLead.sender_name !== selectedLead.sender_email ? (
                          <span className="text-sm font-semibold text-blue-600">
                            {selectedLead.sender_name.charAt(0).toUpperCase()}
                          </span>
                        ) : (
                          <EnvelopeIcon className="h-4 w-4 text-blue-600" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-semibold text-gray-900">
                          {selectedLead.sender_name && selectedLead.sender_name !== selectedLead.sender_email
                            ? selectedLead.sender_name
                            : selectedLead.sender_email || 'Unknown Sender'}
                        </h3>
                        <p className="truncate text-xs text-gray-500">{selectedLead.sender_email}</p>
                      </div>
                      <span
                        className="inline-flex min-w-[1.5rem] shrink-0 items-center justify-center rounded-full bg-slate-200/90 px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700"
                        title="Messages"
                      >
                        {selectedLead.message_count}
                      </span>
                      <button
                        type="button"
                        className="inline-flex shrink-0 items-center gap-1 bg-transparent text-black hover:opacity-70 disabled:opacity-50"
                        onClick={() => setAiChatOpen(true)}
                        disabled={aiChatApplying}
                        title="AI email assistant"
                      >
                        <SparklesIcon className="h-5 w-5" />
                        <span className="text-sm font-semibold">AI</span>
                      </button>
                      <div className="relative shrink-0">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm h-8 min-h-8 rounded-full px-3"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowActionDropdown(!showActionDropdown);
                            setShowConnectedLeadsDropdown(false);
                          }}
                        >
                          Actions
                          <ChevronDownIcon className="ml-1 h-4 w-4" />
                        </button>
                        {showActionDropdown && (
                          <>
                            <div
                              className="fixed inset-0 z-40"
                              onClick={() => setShowActionDropdown(false)}
                            />
                            <ul
                              className="absolute right-0 top-full z-50 mt-2 menu w-64 rounded-box border border-gray-200 bg-base-100 p-2 shadow-lg"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    handleConvertToLead(selectedLead);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <UserPlusIcon className="h-4 w-4" />
                                  <span>Convert to Lead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setActionType('sublead');
                                    setShowLeadSearchModal(true);
                                    setLeadSearchQuery('');
                                    setLeadSearchResults([]);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <UserGroupIcon className="h-4 w-4" />
                                  <span>Create a Sublead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setActionType('contact');
                                    setShowLeadSearchModal(true);
                                    setLeadSearchQuery('');
                                    setLeadSearchResults([]);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <LinkIcon className="h-4 w-4" />
                                  <span>Add as Contact to Lead</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    setShowMoveFolderModal(true);
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  <FolderIcon className="h-4 w-4" />
                                  <span>Move to folder</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    if (showArchivedView) {
                                      void handleUnarchiveEmailThread();
                                    } else {
                                      void handleArchiveEmailThread();
                                    }
                                  }}
                                  className="flex w-full items-center gap-2 text-left"
                                >
                                  {showArchivedView ? (
                                    <ArchiveBoxArrowDownIcon className="h-4 w-4" />
                                  ) : (
                                    <ArchiveBoxIcon className="h-4 w-4" />
                                  )}
                                  <span>{showArchivedView ? 'Restore from archive' : 'Archive email'}</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    void handleBlockEmailSender();
                                  }}
                                  className="flex w-full items-center gap-2 text-left text-error hover:bg-error/10"
                                >
                                  <NoSymbolIcon className="h-4 w-4" />
                                  <span>Block email</span>
                                </button>
                              </li>
                              <li>
                                <button
                                  onClick={() => {
                                    setShowActionDropdown(false);
                                    void handleDeleteAllEmailsForSender();
                                  }}
                                  className="flex w-full items-center gap-2 text-left text-error hover:bg-error/10"
                                >
                                  <TrashIcon className="h-4 w-4" />
                                  <span>Delete all emails</span>
                                </button>
                              </li>
                            </ul>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {selectedLead && (
                  <div className={`absolute inset-x-0 z-20 border-b border-white/40 bg-white/70 backdrop-blur-xl ${isMobile ? 'top-[72px]' : 'top-[68px]'}`}>
                    <EmailIntakeChrome
                      email={selectedLead.sender_email}
                      testConversation={Boolean(
                        isAlwaysVisibleEmailLeadsSender(selectedLead.sender_email)
                        || (
                          emailIntakeRuntime?.testModeEnabled
                          && (emailIntakeRuntime.testEmails || [emailIntakeRuntime.testEmail])
                            .map((item) => String(item || '').toLowerCase())
                            .includes(String(selectedLead.sender_email || '').toLowerCase())
                        ),
                      )}
                      productionAutomationDisabled={Boolean(emailIntakeRuntime?.productionAutomationDisabled)}
                    />
                  </div>
                )}

                {/* Messages — padded so content can scroll under frosted header/compose */}
                <div
                  ref={messagesContainerRef}
                  className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain bg-slate-100 p-4 pt-36 pb-28 md:pt-40 md:pb-32"
                  style={isMobile ? { flex: '1 1 auto', WebkitOverflowScrolling: 'touch' } : undefined}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                    stickToBottomRef.current = distanceFromBottom < 80;
                  }}
                >
                  {chatLoading ? (
                    <div className="flex items-center justify-center h-full text-gray-500">
                      <div className="flex flex-col items-center gap-3">
                        <span className="loading loading-spinner loading-lg text-blue-500" />
                        <p className="text-sm">Loading conversation…</p>
                      </div>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="text-center py-8 text-gray-500">
                      <EnvelopeIcon className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                      <p className="text-lg font-medium">No messages yet</p>
                      <p className="text-sm">Messages from this sender will appear here</p>
                      {threadLoadingMore && (
                        <div className="mt-4 flex items-center justify-center gap-2 text-sm text-blue-600">
                          <span className="loading loading-spinner loading-sm" />
                          Loading conversation…
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {(threadLoadingMore || messages.some((message) => messageNeedsFullBody(message))) && (
                        <div className="sticky top-0 z-10 flex justify-center py-1">
                          <div className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-white/90 px-3 py-1.5 text-xs font-medium text-blue-700 shadow-sm backdrop-blur">
                            <span className="loading loading-spinner loading-xs text-blue-500" />
                            {messages.some((message) => messageNeedsFullBody(message))
                              ? 'Loading full emails…'
                              : 'Loading more messages…'}
                          </div>
                        </div>
                      )}
                      {messages.map((message, index) => {
                      const showDateSeparator = index === 0 ||
                        new Date(message.sent_at).toDateString() !== new Date(messages[index - 1].sent_at).toDateString();
                      const senderEmailKey = (message.sender_email || '').toLowerCase().trim();
                      const staffProfile = senderEmailKey
                        ? employeeProfileByEmail[isAiAgentEmail(senderEmailKey) ? AI_AGENT_EMAIL : senderEmailKey]
                        : undefined;
                      const isOutgoing =
                        message.direction === 'outgoing' ||
                        Boolean(staffProfile) ||
                        senderEmailKey.endsWith('@lawoffice.org.il');
                      const messageRtl = emailContentLikelyHebrew(
                        message.subject,
                        message.body_preview,
                        message.body_html || undefined
                      );
                      const isCurrentUserOutgoing =
                        isOutgoing &&
                        !!userEmail &&
                        senderEmailKey === userEmail.toLowerCase().trim();
                      const outgoingDisplayName = isAiAgentEmail(message.sender_email)
                        ? AI_AGENT_DISPLAY_NAME
                        : isOutgoing
                        ? staffProfile?.name ||
                          message.sender_name ||
                          (isCurrentUserOutgoing ? currentUserFullName : null) ||
                          message.sender_email ||
                          'You'
                        : message.sender_name || selectedLead?.sender_name || 'Sender';
                      const outgoingPhotoUrl = isAiAgentEmail(message.sender_email)
                        ? employeeProfileByEmail[AI_AGENT_EMAIL]?.photoUrl || staffProfile?.photoUrl || null
                        : isOutgoing
                        ? staffProfile?.photoUrl ||
                          (isCurrentUserOutgoing ? currentUserPhotoUrl : null)
                        : null;
                      const outgoingInitials = String(outgoingDisplayName || '?')
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((p) => p.charAt(0).toUpperCase())
                        .join('') || '?';

                      // Create a unique key combining message_id, direction, and sent_at to ensure uniqueness
                      const uniqueKey = `${message.message_id || message.id || 'msg'}_${message.direction}_${message.sent_at}_${index}`;

                      return (
                        <React.Fragment key={uniqueKey}>
                          {showDateSeparator && (
                            <div className="flex justify-center my-4">
                              <div className="bg-white border border-gray-200 text-gray-600 text-sm font-medium px-3 py-1.5 rounded-full shadow-sm">
                                {formatDateSeparator(message.sent_at)}
                              </div>
                            </div>
                          )}

                          <div className={`flex flex-col ${isOutgoing ? 'items-end' : 'items-start'}`}>
                            <div
                              className={`mb-1 flex max-w-full items-center gap-2 text-xs md:max-w-[70%] ${
                                isOutgoing ? 'flex-row-reverse text-right' : 'text-left'
                              }`}
                            >
                              {isOutgoing && (
                                <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-blue-200 bg-blue-100 text-[10px] font-semibold text-blue-800">
                                  {outgoingPhotoUrl ? (
                                    <img
                                      src={outgoingPhotoUrl}
                                      alt={outgoingDisplayName}
                                      className="h-full w-full object-cover"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span>{outgoingInitials}</span>
                                  )}
                                </div>
                              )}
                              <span className={`font-semibold ${isOutgoing ? 'text-blue-800' : 'text-gray-600'}`}>
                                {outgoingDisplayName}
                              </span>
                              <span className="shrink-0 tabular-nums text-gray-400">
                                {new Date(message.sent_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <div
                              dir={messageRtl ? 'rtl' : 'ltr'}
                              className={`max-w-full md:max-w-[70%] rounded-2xl px-4 py-3 shadow-sm text-start border-0 outline-none ${
                                isOutgoing
                                  ? 'bg-blue-50 text-gray-900'
                                  : 'bg-white text-gray-900'
                              }`}
                              style={{ wordBreak: 'break-word', overflowWrap: 'anywhere', unicodeBidi: 'plaintext' }}
                            >
                              <div className="mb-2">
                                <div className="text-base font-semibold text-gray-900">
                                  {message.subject}
                                </div>
                              </div>

                              {messageNeedsFullBody(message) ? (
                                <div className="flex items-center gap-2 py-1 text-sm text-gray-500">
                                  <span className="loading loading-spinner loading-sm text-blue-500" />
                                  Loading full email…
                                </div>
                              ) : (() => {
                                const rawBody = message.body_html || message.body_preview || '';
                                const incomingBody = isOutgoing ? rawBody : stripQuotedEmailReply(rawBody);
                                const { body: rawBodyPart, signature: rawSigPart } =
                                  splitMessageBodyAndSignature(incomingBody);
                                const body = isOutgoing
                                  ? cleanOutgoingBreaklines(rawBodyPart)
                                  : htmlOrTextToPlainLines(rawBodyPart);
                                const signature = isOutgoing && rawSigPart
                                  ? cleanOutgoingBreaklines(rawSigPart)
                                  : null;
                                // Sent boxes: always render cleaned plain lines so original breaklines stay tidy
                                const bodyHtml = plainTextToSafeHtml(body);
                                const signatureHtml = signature
                                  ? plainTextToSafeHtml(htmlOrTextToPlainLines(signature))
                                  : '';

                                if (!bodyHtml && !signatureHtml) {
                                  return (
                                    <div className={`italic ${isOutgoing ? 'text-gray-500' : 'text-gray-500'}`}>
                                      No content available
                                    </div>
                                  );
                                }

                                return (
                                  <>
                                    {bodyHtml ? (
                                      <EmailContentWithErrorHandling
                                        html={bodyHtml}
                                        emailId={String(message.message_id || message.id || uniqueKey)}
                                        maxCharacters={EMAIL_THREAD_PREVIEW_CHARS}
                                      />
                                    ) : null}
                                    {signatureHtml ? (
                                      <div
                                        dangerouslySetInnerHTML={{ __html: signatureHtml }}
                                        className={`mt-3 max-w-none break-words rounded-xl border border-gray-200 bg-gray-100 px-3 py-2.5 text-xs leading-snug text-gray-500 [&_*]:max-w-full [&_*]:text-xs [&_*]:leading-snug email-content [&_a]:text-blue-600 [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:text-blue-800 ${
                                          isOutgoing ? 'email-content-outgoing' : ''
                                        }`}
                                        style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
                                      />
                                    ) : null}
                                  </>
                                );
                              })()}

                              {fileAttachmentsForUi(message.attachments || []).length > 0 && (
                                <div
                                  className={`mt-3 pt-3 text-start ${
                                    isOutgoing ? 'border-t border-blue-100/80' : 'border-t border-gray-100'
                                  }`}
                                >
                                  <div
                                    className={`mb-2 text-xs font-medium ${
                                      isOutgoing ? 'text-gray-600' : 'text-gray-600'
                                    }`}
                                  >
                                    Attachments ({fileAttachmentsForUi(message.attachments || []).length}):
                                  </div>
                                  <div className="space-y-2">
                                    {fileAttachmentsForUi(message.attachments || []).map((attachment: any, idx: number) => {
                                      if (!attachment || (!attachment.id && !attachment.name && !attachment.contentBytes)) {
                                        return null;
                                      }

                                      const attachmentKey = attachment.id || attachment.name || `${message.id}-${idx}`;
                                      const attachmentName = attachment.name || `Attachment ${idx + 1}`;
                                      const isDownloading =
                                        attachment.id && downloadingAttachments[attachment.id];
                                      const mediaKind = getAttachmentMediaKind(attachment);
                                      const messageId = String(message.message_id || message.id || '');

                                      if (mediaKind) {
                                        return (
                                          <EmailAttachmentMediaPreview
                                            key={attachmentKey}
                                            messageId={messageId}
                                            attachment={attachment}
                                            userId={userId}
                                            isDownloading={Boolean(isDownloading)}
                                            onDownload={() => handleAttachmentDownload(message, attachment)}
                                          />
                                        );
                                      }

                                      return (
                                        <button
                                          key={attachmentKey}
                                          type="button"
                                          className={`flex w-full items-center gap-2 text-xs font-medium text-blue-600 transition-colors hover:text-blue-800 ${messageRtl ? 'flex-row-reverse text-start' : 'text-start'}`}
                                          onClick={() => handleAttachmentDownload(message, attachment)}
                                          disabled={Boolean(isDownloading)}
                                        >
                                          {isDownloading ? (
                                            <span className="loading loading-spinner loading-xs" />
                                          ) : (
                                            <DocumentTextIcon className="h-4 w-4 flex-shrink-0" />
                                          )}
                                          <span className="flex-1 truncate">{attachmentName}</span>
                                          {attachment.size && (
                                            <span className="flex-shrink-0 text-xs text-gray-500">
                                              ({(attachment.size / 1024).toFixed(1)} KB)
                                            </span>
                                          )}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })}
                    </>
                  )}
                  {!chatLoading && <div ref={messagesEndRef} />}
                </div>

                <div className="absolute inset-x-0 bottom-0 z-20 border-t border-white/40 bg-white/55 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40">
                  <div className="space-y-2 px-3 py-2 md:px-4 md:py-2.5">

                    {showAISuggestions && (
                      <div className="bg-blue-50 border border-blue-100 rounded-xl p-3 space-y-2 relative">
                        <div className="flex items-center gap-2 text-sm font-semibold text-blue-700 pr-8">
                          <SparklesIcon className="w-4 h-4" />
                          <span>AI Suggestions</span>
                          <button
                            type="button"
                            className="ml-auto text-blue-500 hover:text-blue-700 transition-colors"
                            onClick={() => {
                              setShowAISuggestions(false);
                              setAiSuggestions([]);
                            }}
                          >
                            <XMarkIcon className="w-4 h-4" />
                          </button>
                        </div>
                        {isLoadingAI ? (
                          <p className="text-sm text-blue-600 animate-pulse">Generating suggestions...</p>
                        ) : aiSuggestions.length > 0 ? (
                          aiSuggestions.map((suggestion, idx) => (
                            <button
                              key={idx}
                              className="w-full text-left text-sm text-gray-800 bg-white border border-blue-100 rounded-lg p-2 hover:bg-blue-50 transition"
                              onClick={() => applyAISuggestion(suggestion)}
                            >
                              {suggestion}
                            </button>
                          ))
                        ) : (
                          <p className="text-sm text-blue-600">No suggestions available.</p>
                        )}
                      </div>
                    )}

                    <ComposeAttachmentPreviews files={attachments} onRemove={removeAttachment} />

                    <div className="flex items-end gap-2">
                      <div className="relative shrink-0 self-end pb-0.5">
                        <button
                          type="button"
                          className="btn btn-ghost btn-circle btn-sm h-9 w-9 min-h-0 border border-gray-200"
                          onClick={() => setIsActionMenuOpen((prev) => !prev)}
                        >
                          <PlusIcon className="h-5 w-5 text-gray-700" />
                        </button>
                        {isActionMenuOpen && (
                          <div className="absolute bottom-11 left-0 z-30 w-48 rounded-xl border border-gray-200 bg-white shadow-lg">
                            <button
                              className="flex w-full items-center gap-2 px-4 py-3 text-sm hover:bg-gray-50"
                              onClick={() => {
                                setIsActionMenuOpen(false);
                                fileInputRef.current?.click();
                              }}
                            >
                              <PaperClipIcon className="h-4 w-4 text-gray-600" />
                              Add Attachment
                            </button>
                            <button
                              className="flex w-full items-center gap-2 px-4 py-3 text-sm hover:bg-gray-50"
                              onClick={() => {
                                setIsActionMenuOpen(false);
                                setShowSubjectInput(true);
                              }}
                            >
                              <DocumentTextIcon className="h-4 w-4 text-gray-600" />
                              Subject
                            </button>
                            <button
                              className="flex w-full items-center gap-2 px-4 py-3 text-sm hover:bg-gray-50"
                              onClick={handleAISuggestions}
                            >
                              <SparklesIcon className="h-4 w-4 text-gray-600" />
                              AI Suggestion
                            </button>
                          </div>
                        )}
                        {showSubjectInput && (
                          <>
                            <div
                              className="fixed inset-0 z-40"
                              onClick={() => setShowSubjectInput(false)}
                            />
                            <div className="absolute bottom-12 left-0 z-50 w-72 space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xl">
                              <div className="flex items-center justify-between">
                                <h4 className="text-sm font-semibold text-gray-900">Edit Subject</h4>
                                <button
                                  type="button"
                                  className="text-gray-400 hover:text-gray-600"
                                  onClick={() => setShowSubjectInput(false)}
                                >
                                  <XMarkIcon className="h-4 w-4" />
                                </button>
                              </div>
                              <input
                                ref={subjectInputRef}
                                type="text"
                                dir={emailContentLikelyHebrew(subject) ? 'rtl' : 'ltr'}
                                value={subject}
                                onChange={(e) => setSubject(e.target.value)}
                                placeholder="Subject"
                                className="input input-bordered w-full"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => setShowSubjectInput(false)}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() => setShowSubjectInput(false)}
                                >
                                  Done
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>

                      <textarea
                        ref={textareaRef}
                        dir={emailContentLikelyHebrew(newMessage) ? 'rtl' : 'ltr'}
                        value={newMessage}
                        onChange={(e) => handleMessageChange(e.target.value)}
                        placeholder="Write your reply..."
                        rows={2}
                        disabled={composeAiTypewriting}
                        className="email-leads-reply-box min-h-[56px] max-h-[240px] flex-1 resize-none rounded-xl border border-gray-300 bg-slate-50 px-4 py-2.5 text-[15px] leading-5 text-gray-900 outline-none focus:border-[#4218CC] focus:bg-white focus:ring-1 focus:ring-[#4218CC] md:min-h-[64px] md:max-h-[320px]"
                        style={{ height: '64px', overflowY: 'hidden', borderRadius: '12px' }}
                      />

                      <button
                        className="btn btn-primary btn-circle mb-0.5 h-10 w-10 min-h-0 shrink-0"
                        onClick={handleSendEmail}
                        disabled={isSending || !newMessage.trim() || !selectedLead}
                      >
                        <PaperAirplaneIcon className="h-5 w-5" />
                        <span className="sr-only">Send</span>
                      </button>
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleFileInputChange}
                  />
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center pt-24 text-gray-500">
                <div className="text-center">
                  <EnvelopeIcon className="mx-auto mb-4 h-16 w-16 text-gray-300" />
                  <p className="text-lg font-medium">Select an email lead</p>
                  <p className="text-sm">Choose a lead from the list to view their email thread</p>
                </div>
              </div>
            )}
          </div>
      </div>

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
                  className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  autoFocus
                />
              </div>
            </div>

            {/* Search Results */}
            <div className="flex-1 overflow-y-auto p-4">
              {isSearchingLeads ? (
                <div className="flex items-center justify-center py-8">
                  <div className="loading loading-spinner loading-lg text-blue-600"></div>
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
                      className="w-full text-left p-4 border border-gray-200 rounded-lg hover:bg-gray-50 hover:border-blue-300 transition-colors"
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
                            <UserGroupIcon className="w-5 h-5 text-blue-600" />
                          ) : (
                            <LinkIcon className="w-5 h-5 text-blue-600" />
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
      <EmailSentSuccessModal
        open={showEmailSentModal}
        onClose={() => setShowEmailSentModal(false)}
        recipient={selectedLead?.sender_email}
      />
      {showCreateFolderModal && createPortal(
        <div className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-gray-900">
              {editingFolder ? 'Rename folder' : 'Create folder'}
            </h3>
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateFolder();
              }}
              placeholder="Folder name"
              className="input input-bordered mt-4 w-full"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setShowCreateFolderModal(false);
                  setEditingFolder(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={creatingFolder}
                onClick={() => void handleCreateFolder()}
              >
                {creatingFolder
                  ? editingFolder
                    ? 'Saving…'
                    : 'Creating…'
                  : editingFolder
                    ? 'Save'
                    : 'Create'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {showMoveFolderModal && createPortal(
        <div className="fixed inset-0 z-[10040] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-gray-900">Move to folder</h3>
            <div className="mt-4 max-h-72 space-y-1 overflow-y-auto">
              <button
                type="button"
                disabled={movingToFolder}
                onClick={() => void handleMoveSelectedLeadToFolder(null)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-gray-50"
              >
                <InboxIcon className="h-4 w-4 text-gray-500" />
                Inbox
              </button>
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  disabled={movingToFolder}
                  onClick={() => void handleMoveSelectedLeadToFolder(folder.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-gray-50"
                >
                  <FolderIcon className="h-4 w-4 text-blue-600" />
                  <span className="truncate">{folder.name}</span>
                </button>
              ))}
              {folders.length === 0 && (
                <p className="px-3 py-2 text-sm text-gray-500">Create a folder first.</p>
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowMoveFolderModal(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {convertingLead && createPortal(
        <div
          className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="email-convert-lead-title"
          aria-busy="true"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white px-6 py-8 shadow-2xl">
            <div className="flex flex-col items-center justify-center gap-6">
              <div className="relative flex h-28 w-28 items-center justify-center">
                <span className="absolute inset-0 animate-ping rounded-full bg-primary opacity-30" aria-hidden />
                <span
                  className="absolute inset-2 animate-spin rounded-full border-[3px] border-transparent border-r-primary/40 border-t-primary"
                  aria-hidden
                />
                <span
                  className="absolute inset-5 animate-spin rounded-full border-2 border-transparent border-b-primary/70 [animation-direction:reverse] [animation-duration:1.1s]"
                  aria-hidden
                />
                <UserPlusIcon className="relative h-9 w-9 text-primary" aria-hidden />
              </div>
              <div className="space-y-1.5 text-center">
                <p id="email-convert-lead-title" className="text-xl font-semibold tracking-tight text-gray-900">
                  Creating lead
                </p>
                <p className="text-sm text-gray-500">Saving this email thread…</p>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {emailAiSelectionPinOffer && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="pointer-events-auto fixed z-[10070]"
              style={{ top: emailAiSelectionPinOffer.top, left: emailAiSelectionPinOffer.left }}
            >
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-3 py-1.5 text-xs font-semibold text-violet-800 shadow-lg transition hover:bg-violet-50"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={() => {
                  pinComposeSelectionForAi(emailAiSelectionPinOffer);
                }}
                title="Highlight this section for AI chat"
              >
                <SparklesIcon className="h-4 w-4 text-violet-600" />
                Highlight for AI
              </button>
            </div>,
            document.body,
          )
        : null}
      <ContractAiReviewPanel
        isOpen={aiChatOpen}
        onClose={() => setAiChatOpen(false)}
        initialSummary={null}
        messages={aiChatMessages}
        remarks={aiChatRemarks}
        onRemarksChange={setAiChatRemarks}
        onApplyRemarks={() => void handleApplyEmailAiChat()}
        isApplying={aiChatApplying}
        thinkingText={aiChatThinking}
        zIndex={10050}
        title={
          <span className="flex items-center gap-2.5">
            <ChatBubbleLeftRightIcon className="h-7 w-7 shrink-0 text-violet-600" />
            <span>AI email assistant</span>
          </span>
        }
        subtitle=""
        placeholder="Ask to rewrite, shorten, or add a link…"
        conversationOnly
        flushPanel
        linkInsertTarget="email"
        leadId={composeAiLeadIds?.leadId ?? null}
        leadNumber={composeAiLead?.lead_number ?? null}
        isLegacy={composeAiLeadIds?.isLegacy}
        quickActions={EMAIL_AI_QUICK_ACTIONS}
        onQuickAction={(prompt) => void handleApplyEmailAiChat(prompt)}
        selectionScopeText={emailAiScopeSelection?.text || null}
        onClearSelectionScope={clearEmailAiSelectionScope}
      />
    </div>
  );
};

export default EmailThreadLeadPage;

