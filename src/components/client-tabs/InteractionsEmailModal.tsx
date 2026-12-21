import React from 'react';
import {
  Bars3Icon,
  DocumentTextIcon,
  InboxIcon,
  MagnifyingGlassIcon,
  PaperAirplaneIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { ContactInfo } from '../../lib/contactHelpers';
import {
  applyEmailSidepanelListMode,
  dedupeEmailsForSidepanel,
  emailsInSubjectThread,
  groupEmailsIntoSubjectConversations,
  normalizeEmailSubjectKey,
  type EmailSidepanelListMode,
} from '../../lib/interactions/emailFilters';
import {
  EmailContentWithErrorHandling,
  ensureFormattedEmailHtml,
  emailBodyPlainTextLength,
  fileAttachmentsForUi,
  isOfficeEmail,
  parseEmailAttachmentsFromDb,
  processEmailHtmlWithInlineImages,
} from './interactionsEmailViewUtils';
import { EmailMessageActionsDropdown } from './EmailMessageActionsDropdown';
import { EmailMessageComments } from './EmailMessageComments';
import { EmailSidepanelListMenu } from './EmailSidepanelListMenu';
import type { EmailComment } from '../../lib/interactions/emailComments';
import { fetchEmailCommentsByEmailIds } from '../../lib/interactions/emailComments';
import { lookupEmployeePhotoFromMap } from '../../lib/employeePhotoUrl';
import {
  AI_AGENT_DISPLAY_NAME,
  isAiAgentEmail,
  mailboxPartyLabel,
} from '../../lib/aiAgentMailbox';

/** Stable palette — looks varied but does not flicker on re-render */
const CLIENT_AVATAR_BACKGROUNDS = [
  'bg-emerald-500',
  'bg-teal-500',
  'bg-sky-500',
  'bg-indigo-500',
  'bg-violet-600',
  'bg-fuchsia-600',
  'bg-rose-500',
  'bg-orange-500',
  'bg-amber-600',
  'bg-cyan-600',
  'bg-blue-600',
  'bg-lime-600',
] as const;

function hashString(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getClientAvatarBgClass(stableKey: string): string {
  const idx = hashString(stableKey) % CLIENT_AVATAR_BACKGROUNDS.length;
  return `${CLIENT_AVATAR_BACKGROUNDS[idx]} shadow-sm ring-2 ring-white/90`;
}

function initialsFromName(name: string): string {
  const t = name.trim();
  if (!t) return '?';
  const parts = t.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const a = parts[0][0] || '';
    const b = parts[parts.length - 1][0] || '';
    return (a + b).toUpperCase();
  }
  return t.slice(0, 2).toUpperCase();
}

/**
 * Label for an outgoing/office email sender.
 * Never attribute another employee's mail to the logged-in user just because
 * sender_display_name is missing — that caused every "Sent by" to flip to "me".
 */
export function resolveOutgoingSenderLabel(
  message: {
    sender_display_name?: string | null;
    sender_name?: string | null;
    from?: string | null;
    sender_email?: string | null;
  },
  opts?: { currentUserFullName?: string | null; currentUserEmail?: string | null },
): string {
  const email = String(message.from || message.sender_email || '').trim();
  if (isAiAgentEmail(email)) return AI_AGENT_DISPLAY_NAME;

  const display = String(message.sender_display_name || '').trim();
  if (display) return isAiAgentEmail(display) ? AI_AGENT_DISPLAY_NAME : display;
  const senderName = String(message.sender_name || '').trim();
  if (senderName) return isAiAgentEmail(senderName) ? AI_AGENT_DISPLAY_NAME : senderName;

  const myEmail = String(opts?.currentUserEmail || '').trim().toLowerCase();
  if (email && myEmail && email.toLowerCase() === myEmail) {
    const me = String(opts?.currentUserFullName || '').trim();
    if (me) return me;
  }
  if (email) return email;
  return 'Team';
}

export function TeamAvatar({
  photoUrl,
  initials,
  name,
  size = 'sm',
}: {
  photoUrl: string | null;
  initials: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [imgError, setImgError] = React.useState(false);
  React.useEffect(() => {
    setImgError(false);
  }, [photoUrl]);
  const sizeClass =
    size === 'lg'
      ? 'h-10 w-10 text-[0.7rem]'
      : size === 'md'
        ? 'h-9 w-9 text-[0.6rem]'
        : 'h-7 w-7 text-[0.55rem]';
  if (photoUrl && !imgError) {
    return (
      <img
        src={photoUrl}
        alt={name}
        className={`${sizeClass} shrink-0 rounded-full object-cover shadow-sm ring-1 ring-white/90`}
        onError={() => setImgError(true)}
      />
    );
  }
  return (
    <div
      className={`flex ${sizeClass} shrink-0 items-center justify-center rounded-full bg-[#4218CC] font-bold uppercase tracking-wide text-white shadow-sm ring-1 ring-white/90`}
      title={name}
      aria-hidden
    >
      {initials}
    </div>
  );
}

function displayConversationSubject(subject?: string | null): string {
  let s = String(subject || '').trim();
  if (!s) return '(no subject)';
  for (let i = 0; i < 8; i++) {
    const next = s.replace(/^(re|fw|fwd|aw|sv|vs|antw)\s*:\s*/i, '').trim();
    if (next === s) break;
    s = next;
  }
  return s || '(no subject)';
}

function collectConversationParticipants(
  messages: any[],
  opts: {
    currentUserFullName: string | null;
    currentUserEmail?: string | null;
    clientName: string;
    contactName?: string | null;
  },
): Array<{ key: string; name: string; email: string; isOutgoing: boolean }> {
  const byKey = new Map<string, { key: string; name: string; email: string; isOutgoing: boolean }>();
  for (const message of messages) {
    const email = String(message.from || '')
      .trim()
      .toLowerCase();
    if (!email) continue;
    const isOutgoing = isOfficeEmail(email) || message.direction === 'outgoing';
    const name = isOutgoing
      ? resolveOutgoingSenderLabel(message, {
          currentUserFullName: opts.currentUserFullName,
          currentUserEmail: opts.currentUserEmail,
        })
      : isAiAgentEmail(email)
        ? AI_AGENT_DISPLAY_NAME
        : String(opts.contactName || opts.clientName || message.sender_name || email).trim();
    if (!byKey.has(email)) {
      byKey.set(email, { key: email, name: name || email, email, isOutgoing });
    }
  }
  return Array.from(byKey.values());
}

export type SelectedContactForEmail = {
  contact: ContactInfo;
  leadId: string | number;
  leadType: 'legacy' | 'new';
} | null;

export type InteractionsEmailModalClientSlice = {
  name: string;
  lead_number: string;
};

export type InteractionsEmailModalProps = {
  client: InteractionsEmailModalClientSlice;
  selectedContactForEmail: SelectedContactForEmail;
  isMobile: boolean;
  showEmailDetail: boolean;
  setShowEmailDetail: (v: boolean) => void;
  setSelectedEmailForView: (v: any | null) => void;
  setIsEmailModalOpen: (v: boolean) => void;
  setEmailSearchQuery: (v: string) => void;
  emailSearchQuery: string;
  mailboxStatus: { connected: boolean };
  formattedLastSync: string | null;
  mailboxError: string | null;
  handleMailboxConnect: () => void;
  isMailboxLoading: boolean;
  userId: string | null;
  emailsLoading: boolean;
  emails: any[];
  selectedEmailForView: any | null;
  hydrateEmailBodies: (messages: any[]) => void;
  ensureAttachmentsIfNeeded: (message: any) => void;
  currentUserFullName: string | null;
  /** Used only to label messages that were actually sent by the logged-in user */
  currentUserEmail?: string | null;
  formatTime: (date: string) => string;
  downloadingAttachments: Record<string, boolean>;
  handleDownloadAttachment: (emailId: string, attachment: any) => void;
  /** display_name and work email (lowercase) → photo_url; used for team/outgoing rows */
  employeePhotoMap?: Map<string, string>;
  onReplyMessage?: (message: any) => void;
  onForwardMessage?: (message: any) => void;
  onDeleteMessage?: (message: any) => void;
  /** Hovering reply/forward/delete actions over the reading pane (no bottom bar). */
  floatingActions?: React.ReactNode;
  /** New email and Reply, shown in the search bar on phones. */
  mobileSearchActions?: React.ReactNode;
  /** Optional portals / overlays (compose UI) — not shown in the floating pill. */
  children?: React.ReactNode;
};

export function InteractionsEmailModal({
  client,
  selectedContactForEmail,
  isMobile,
  showEmailDetail,
  setShowEmailDetail,
  setSelectedEmailForView,
  setIsEmailModalOpen,
  setEmailSearchQuery,
  emailSearchQuery,
  mailboxStatus,
  formattedLastSync,
  mailboxError,
  handleMailboxConnect,
  isMailboxLoading,
  userId,
  emailsLoading,
  emails,
  selectedEmailForView,
  hydrateEmailBodies,
  ensureAttachmentsIfNeeded,
  currentUserFullName,
  currentUserEmail = null,
  formatTime,
  downloadingAttachments,
  handleDownloadAttachment,
  employeePhotoMap,
  onReplyMessage,
  onForwardMessage,
  onDeleteMessage,
  floatingActions,
  mobileSearchActions,
  children,
}: InteractionsEmailModalProps) {
  const [listFilter, setListFilter] = React.useState<'all' | 'incoming' | 'outgoing'>('incoming');
  const [folderMenuOpen, setFolderMenuOpen] = React.useState(false);
  const folderMenuRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!folderMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!folderMenuRef.current?.contains(event.target as Node)) setFolderMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [folderMenuOpen]);
  const [listMode, setListMode] = React.useState<EmailSidepanelListMode>('newest');
  const [conversationDirectionFilter, setConversationDirectionFilter] = React.useState<
    'all' | 'incoming' | 'outgoing'
  >('all');
  const [commentsByEmailId, setCommentsByEmailId] = React.useState<Record<string, EmailComment[]>>(
    {},
  );
  const [commentComposerEmailId, setCommentComposerEmailId] = React.useState<string | null>(null);

  const conversationEmails = React.useMemo(() => {
    if (!selectedEmailForView) return [];
    return emailsInSubjectThread(dedupeEmailsForSidepanel(emails), selectedEmailForView, {
      getSubject: (e) => e.subject,
      getDate: (e) => e.date,
    });
  }, [emails, selectedEmailForView]);

  const visibleConversationEmails = React.useMemo(() => {
    if (conversationDirectionFilter === 'all') return conversationEmails;
    return conversationEmails.filter((m) => {
      const outgoing = isOfficeEmail(m.from) || m.direction === 'outgoing';
      return conversationDirectionFilter === 'outgoing' ? outgoing : !outgoing;
    });
  }, [conversationEmails, conversationDirectionFilter]);

  React.useEffect(() => {
    setConversationDirectionFilter('all');
    setCommentComposerEmailId(null);
  }, [selectedEmailForView?.id, selectedEmailForView?.subject]);

  React.useEffect(() => {
    if (conversationEmails.length === 0) return;
    hydrateEmailBodies(conversationEmails);
    conversationEmails.forEach((message) => {
      void ensureAttachmentsIfNeeded(message);
    });
  }, [conversationEmails, hydrateEmailBodies, ensureAttachmentsIfNeeded]);

  React.useEffect(() => {
    const ids = conversationEmails.map((m) => String(m.id)).filter(Boolean);
    if (ids.length === 0) {
      setCommentsByEmailId({});
      return;
    }
    let cancelled = false;
    void fetchEmailCommentsByEmailIds(ids)
      .then((map) => {
        if (!cancelled) setCommentsByEmailId(map);
      })
      .catch((err) => {
        console.error('Failed to load email comments', err);
        if (!cancelled) setCommentsByEmailId({});
      });
    return () => {
      cancelled = true;
    };
  }, [conversationEmails]);

  const handleCommentsChange = React.useCallback((emailId: string, next: EmailComment[]) => {
    setCommentsByEmailId((prev) => ({ ...prev, [emailId]: next }));
  }, []);

  return (
    <div className="fixed inset-0 bg-white z-[9999]">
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
            .email-content {
              max-width: none !important;
              overflow: visible !important;
              word-wrap: break-word !important;
            }
            .email-content * {
              max-width: none !important;
              overflow: visible !important;
            }
            .email-content img {
              max-width: 100% !important;
              height: auto !important;
              display: inline-block !important;
              object-fit: contain !important;
            }
            .email-content img[src^="data:"] {
              max-width: 100% !important;
              height: auto !important;
              display: inline-block !important;
            }
            .email-content img[data-load-error="true"] {
              display: none !important;
            }
            .email-content table {
              width: 100% !important;
              border-collapse: collapse !important;
            }
            .email-content .email-signature-block {
              overflow-x: auto;
              max-width: 100%;
            }
            .email-content .email-signature-block table {
              width: auto !important;
              max-width: none !important;
              table-layout: auto !important;
              border-collapse: collapse !important;
            }
            .email-content .email-signature-block img {
              max-width: none !important;
              height: auto;
            }
            .email-content p, 
            .email-content div, 
            .email-content span {
              word-wrap: break-word !important;
            }
            .email-content .timeline-prewrap {
              white-space: normal !important;
              line-height: 1.55 !important;
            }
            .email-content .timeline-prewrap br {
              display: inline !important;
            }
            .email-content [dir] {
            }
            .email-content [dir="auto"] {
              unicode-bidi: plaintext;
            }
            .email-content [dir="rtl"] {
              text-align: right;
            }
            .email-content [dir="ltr"] {
              text-align: left;
            }
          `}</style>
      <div className="flex h-full min-h-0 overflow-hidden">
          <nav
            className="hidden h-full w-36 shrink-0 flex-col gap-1 border-r border-slate-200 bg-slate-100 px-2 py-3 md:flex"
            aria-label="Mail folders"
          >
            <button
              type="button"
              onClick={() => setListFilter('incoming')}
              className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${
                listFilter !== 'outgoing'
                  ? 'bg-[#4218CC] text-white'
                  : 'text-slate-600 hover:bg-slate-200'
              }`}
              aria-pressed={listFilter !== 'outgoing'}
            >
              <InboxIcon className="h-4 w-4 shrink-0" />
              Inbox
            </button>
            <button
              type="button"
              onClick={() => setListFilter('outgoing')}
              className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${
                listFilter === 'outgoing'
                  ? 'bg-[#4218CC] text-white'
                  : 'text-slate-600 hover:bg-slate-200'
              }`}
              aria-pressed={listFilter === 'outgoing'}
            >
              <PaperAirplaneIcon className="h-4 w-4 shrink-0" />
              Sent
            </button>
          </nav>
          <aside
            className={`${isMobile && showEmailDetail ? 'hidden' : isMobile ? 'w-full' : 'w-[22rem] md:w-96'} relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-slate-100`}
          >
            <div className="shrink-0 px-2 pt-3 pb-2 md:px-3">
              <div className="flex items-center gap-1.5 rounded-xl bg-white p-1.5 shadow-sm">
                {isMobile ? (
                  <div className="relative shrink-0" ref={folderMenuRef}>
                    <button
                      type="button"
                      onClick={() => setFolderMenuOpen((open) => !open)}
                      className="inline-flex h-9 w-9 items-center justify-center text-slate-800"
                      aria-label={listFilter === 'outgoing' ? 'Sent' : 'Inbox'}
                      aria-haspopup="menu"
                      aria-expanded={folderMenuOpen}
                      title={listFilter === 'outgoing' ? 'Sent' : 'Inbox'}
                    >
                      <Bars3Icon className="h-5 w-5" />
                    </button>
                    {folderMenuOpen ? (
                      <div
                        role="menu"
                        className="absolute left-0 top-full z-40 mt-1.5 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                      >
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={listFilter !== 'outgoing'}
                          onClick={() => {
                            setListFilter('incoming');
                            setFolderMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold ${
                            listFilter !== 'outgoing'
                              ? 'bg-[#4218CC] text-white'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <InboxIcon className="h-4 w-4 shrink-0" />
                          Inbox
                        </button>
                        <div className="mx-2 my-1 border-t border-slate-200" />
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={listFilter === 'outgoing'}
                          onClick={() => {
                            setListFilter('outgoing');
                            setFolderMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold ${
                            listFilter === 'outgoing'
                              ? 'bg-[#4218CC] text-white'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <PaperAirplaneIcon className="h-4 w-4 shrink-0" />
                          Sent
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <EmailSidepanelListMenu value={listMode} onChange={setListMode} />
                <div className="relative min-w-0 flex-1">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5">
                    <MagnifyingGlassIcon className="h-4 w-4 text-gray-400" />
                  </div>
                  <input
                    type="text"
                    className={`block w-full rounded-lg border-0 bg-transparent py-1.5 pl-9 text-left text-sm leading-5 placeholder-gray-400 focus:outline-none focus:ring-0 ${
                      emailSearchQuery ? 'pr-16' : 'pr-10'
                    }`}
                    placeholder="Search emails…"
                    value={emailSearchQuery}
                    onChange={(e) => setEmailSearchQuery(e.target.value)}
                  />
                  {emailSearchQuery ? (
                    <button
                      type="button"
                      onClick={() => setEmailSearchQuery('')}
                      className="absolute inset-y-0 right-8 flex items-center px-1"
                      aria-label="Clear search"
                    >
                      <XMarkIcon className="h-4 w-4 text-gray-400 hover:text-gray-600" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setIsEmailModalOpen(false);
                      setSelectedEmailForView(null);
                      setEmailSearchQuery('');
                      setShowEmailDetail(false);
                    }}
                    className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-slate-700"
                    aria-label="Close"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
            <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 pb-24 md:px-3 md:pb-2">
              {emailsLoading && emails.length === 0 ? (
                <div className="flex items-center justify-center h-full">
                  <div className="loading loading-spinner loading-lg text-purple-500"></div>
                </div>
              ) : emails.length === 0 ? (
                <div className="flex items-center justify-center h-full text-gray-500 p-4">
                  <div className="text-center">
                    <div className="w-12 h-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
                      <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M3 8l7.89 4.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                        />
                      </svg>
                    </div>
                    <p className="text-sm font-medium">No emails</p>
                    <p className="text-xs text-gray-400 mt-1">Try syncing emails</p>
                  </div>
                </div>
              ) : (
                (() => {
                  const filteredEmails = dedupeEmailsForSidepanel([...emails]).filter((message) => {
                    const senderEmail = message.from || '';
                    const isFromOffice = isOfficeEmail(senderEmail);
                    const isOutgoing = isFromOffice ? true : message.direction === 'outgoing';
                    if (listFilter === 'incoming' && isOutgoing) return false;
                    if (listFilter === 'outgoing' && !isOutgoing) return false;

                    if (!emailSearchQuery.trim()) return true;

                    const searchTerm = emailSearchQuery.toLowerCase();

                    if (message.subject && message.subject.toLowerCase().includes(searchTerm)) return true;
                    if (message.bodyPreview && message.bodyPreview.toLowerCase().includes(searchTerm)) return true;
                    if (message.from && message.from.toLowerCase().includes(searchTerm)) return true;
                    if (message.to && message.to.toLowerCase().includes(searchTerm)) return true;

                    const isTeamEmail = isFromOffice || message.direction === 'outgoing';
                    const senderName = isTeamEmail
                      ? resolveOutgoingSenderLabel(message, {
                          currentUserFullName,
                          currentUserEmail,
                        })
                      : selectedContactForEmail?.contact.name || client.name || 'Client';
                    if (senderName.toLowerCase().includes(searchTerm)) return true;

                    return false;
                  });

                  if (
                    filteredEmails.length === 0 &&
                    (emailSearchQuery.trim() || listFilter !== 'all' || listMode !== 'newest')
                  ) {
                    return (
                      <div className="flex items-center justify-center h-full text-gray-500 p-4">
                        <div className="text-center">
                          <MagnifyingGlassIcon className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                          <p className="text-sm font-medium">No emails found</p>
                          <p className="text-xs text-gray-400 mt-1">
                            {emailSearchQuery.trim()
                              ? `No emails match "${emailSearchQuery}"`
                              : listMode === 'unreplied'
                                ? 'No unreplied inbox emails'
                                : 'No emails in this folder'}
                          </p>
                          <button
                            onClick={() => {
                              setEmailSearchQuery('');
                              setListFilter('incoming');
                              setListMode('newest');
                            }}
                            className="mt-3 text-xs text-purple-600 hover:text-purple-800 underline"
                          >
                            Clear filters
                          </button>
                        </div>
                      </div>
                    );
                  }

                  const conversationGroups = applyEmailSidepanelListMode(
                    groupEmailsIntoSubjectConversations(filteredEmails, {
                      getSubject: (e) => e.subject,
                      getDate: (e) => e.date,
                    }),
                    listMode,
                    {
                      isOutgoing: (message) => {
                        const senderEmail = message.from || '';
                        return isOfficeEmail(senderEmail)
                          ? true
                          : message.direction === 'outgoing';
                      },
                      getDate: (e) => e.date,
                    },
                  );

                  if (conversationGroups.length === 0) {
                    return (
                      <div className="flex items-center justify-center h-full text-gray-500 p-4">
                        <div className="text-center">
                          <MagnifyingGlassIcon className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                          <p className="text-sm font-medium">No emails found</p>
                          <p className="text-xs text-gray-400 mt-1">
                            {listMode === 'unreplied'
                              ? 'No unreplied inbox emails'
                              : 'No emails match this filter'}
                          </p>
                          <button
                            onClick={() => setListMode('newest')}
                            className="mt-3 text-xs text-purple-600 hover:text-purple-800 underline"
                          >
                            Clear filters
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-hidden rounded-xl bg-white shadow-sm md:overflow-visible md:rounded-none md:bg-transparent md:shadow-none">
                    <h2 className="border-b border-slate-200 px-3 py-2.5 text-base font-bold text-slate-900 md:hidden">
                      {listFilter === 'outgoing' ? 'Sent' : 'Inbox'}
                    </h2>
                    <ul className="flex flex-col divide-y divide-slate-200 md:gap-2 md:divide-y-0 md:overflow-visible">
                      {conversationGroups.map((group) => {
                          const message = group.latest;
                          const senderEmail = message.from || '';
                          const isFromOffice = isOfficeEmail(senderEmail);
                          const isOutgoing = isFromOffice ? true : message.direction === 'outgoing';
                          const senderDisplayName = isOutgoing
                            ? resolveOutgoingSenderLabel(message, {
                                currentUserFullName,
                                currentUserEmail,
                              })
                            : selectedContactForEmail?.contact.name || client.name || 'Client';
                          const selectedKey = selectedEmailForView
                            ? normalizeEmailSubjectKey(selectedEmailForView.subject) ||
                              `__id:${selectedEmailForView.id}`
                            : null;
                          const groupKey =
                            normalizeEmailSubjectKey(message.subject) || `__id:${message.id}`;
                          const isSelected = Boolean(
                            selectedEmailForView &&
                              (selectedKey === group.key ||
                                group.messages.some(
                                  (m) => String(m.id) === String(selectedEmailForView.id),
                                )),
                          );

                          const contentForPreview =
                            (message as any).body_html || message.bodyPreview || (message as any).body_preview || '';
                          const previewText = contentForPreview
                            ? contentForPreview
                                .replace(/<[^>]*>/g, '')
                                .replace(/&nbsp;/g, ' ')
                                .replace(/\s+/g, ' ')
                                .trim()
                            : '';

                          const subjectLine = displayConversationSubject(message.subject);
                          const subjectUnread = group.messages.some((item) => {
                            const outgoing =
                              isOfficeEmail(item.from || '') || item.direction === 'outgoing';
                            return !outgoing && item.is_read !== true;
                          });
                          const previewOneLine = previewText || '—';

                          const initials = initialsFromName(senderDisplayName);
                          const avatarColorKey = `${senderDisplayName}|${senderEmail}|${message.contact_id ?? ''}`;
                          const avatarBg = getClientAvatarBgClass(avatarColorKey);
                          const teamPhotoUrl = isOutgoing
                            ? lookupEmployeePhotoFromMap(employeePhotoMap, senderDisplayName, senderEmail)
                            : null;

                          return (
                            <li key={group.key || groupKey}>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedEmailForView(message);
                                  hydrateEmailBodies(group.messages);
                                  group.messages.forEach((m) => {
                                    void ensureAttachmentsIfNeeded(m);
                                  });
                                  if (isMobile) {
                                    setShowEmailDetail(true);
                                  }
                                }}
                                className={`group relative flex w-full gap-2 px-3 py-2 text-left transition-colors md:rounded-xl md:bg-white md:px-3.5 md:py-2.5 md:shadow-sm ${
                                  isSelected
                                    ? 'bg-[#4218CC]/8 md:bg-white md:ring-2 md:ring-[#4218CC]/35'
                                    : 'active:bg-slate-50 md:hover:shadow-md'
                                }`}
                              >
                                {isOutgoing ? (
                                  <TeamAvatar
                                    photoUrl={teamPhotoUrl}
                                    initials={initials}
                                    name={senderDisplayName}
                                    size="md"
                                  />
                                ) : (
                                  <div
                                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[0.6rem] font-bold uppercase tracking-wide text-white ${avatarBg}`}
                                    aria-hidden
                                  >
                                    {initials}
                                  </div>
                                )}
                                <div className="min-w-0 flex-1 md:py-0.5">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="min-w-0 flex-1 truncate text-sm font-normal text-slate-900 group-hover:text-slate-950"
                                      dir="auto"
                                    >
                                      {senderDisplayName}
                                    </span>
                                    <time
                                      className="shrink-0 text-[11px] tabular-nums text-black"
                                      dateTime={message.date}
                                    >
                                      {formatTime(message.date)}
                                    </time>
                                    <span
                                      className={`h-2 w-2 shrink-0 rounded-full bg-[#4218CC] ${
                                        group.count > 1 ? '' : 'invisible'
                                      }`}
                                      title={
                                        group.count > 1
                                          ? `${group.count} messages in this conversation`
                                          : undefined
                                      }
                                      aria-hidden
                                    />
                                  </div>
                                  <p
                                    className={`mt-0.5 min-w-0 truncate text-sm text-slate-800 ${
                                      subjectUnread ? 'font-bold' : 'font-normal'
                                    }`}
                                    dir="auto"
                                  >
                                    {subjectLine}
                                  </p>
                                  <p className="mt-0.5 line-clamp-1 text-sm font-normal leading-tight text-slate-500 md:leading-snug" dir="auto">
                                    {previewOneLine}
                                  </p>
                                </div>
                              </button>
                            </li>
                          );
                        })}
                    </ul>
                    </div>
                  );
                })()
              )}
            </div>
            {isMobile && mobileSearchActions ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-end px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <div className="pointer-events-auto">{mobileSearchActions}</div>
              </div>
            ) : null}
          </aside>

          <section
            className={`${isMobile && !showEmailDetail ? 'hidden' : 'flex-1'} relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-slate-100`}
          >
            <header className="relative z-20 shrink-0 bg-slate-100 px-3 py-2.5 md:absolute md:inset-x-0 md:top-0 md:border-b md:border-white/40 md:bg-white/55 md:px-4 md:py-3 md:shadow-sm md:backdrop-blur-xl md:backdrop-saturate-150 md:supports-[backdrop-filter]:bg-white/40">
              <div className="flex items-center gap-2 md:gap-3">
                {isMobile && showEmailDetail && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowEmailDetail(false);
                      setSelectedEmailForView(null);
                    }}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center text-slate-900"
                    aria-label="Back to list"
                  >
                    <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                )}
                <div className="ml-auto flex shrink-0 flex-row items-center gap-1.5 md:gap-2">
                  {selectedEmailForView &&
                    (() => {
                      const sentCount = conversationEmails.filter(
                        (m) => isOfficeEmail(m.from) || m.direction === 'outgoing',
                      ).length;
                      const inboxCount = conversationEmails.length - sentCount;
                      const inboxActive = conversationDirectionFilter === 'incoming';
                      const sentActive = conversationDirectionFilter === 'outgoing';
                      return (
                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setConversationDirectionFilter((prev) =>
                                prev === 'incoming' ? 'all' : 'incoming',
                              )
                            }
                            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums transition ${
                              inboxActive
                                ? 'bg-emerald-600 text-white ring-2 ring-emerald-600/30 ring-offset-1'
                                : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            }`}
                            title={inboxActive ? 'Show all messages' : 'Show inbox only'}
                            aria-pressed={inboxActive}
                          >
                            <InboxIcon className="h-5 w-5" />
                            {inboxCount}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConversationDirectionFilter((prev) =>
                                prev === 'outgoing' ? 'all' : 'outgoing',
                              )
                            }
                            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold tabular-nums transition ${
                              sentActive
                                ? 'bg-blue-600 text-white ring-2 ring-blue-600/30 ring-offset-1'
                                : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                            }`}
                            title={sentActive ? 'Show all messages' : 'Show sent only'}
                            aria-pressed={sentActive}
                          >
                            <PaperAirplaneIcon className="h-5 w-5" />
                            {sentCount}
                          </button>
                        </div>
                      );
                    })()}
                  <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
                    {!isMobile && (
                      <>
                        <span
                          className={`hidden max-w-[10rem] truncate sm:inline-flex md:max-w-none items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            mailboxStatus.connected
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                          title={formattedLastSync ? `Last sync: ${formattedLastSync}` : undefined}
                        >
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80" />
                          {mailboxStatus.connected ? 'Connected' : 'Disconnected'}
                        </span>
                        <button
                          type="button"
                          className={`btn btn-xs shrink-0 px-2 ${mailboxStatus.connected ? 'btn-ghost' : 'btn-primary'}`}
                          onClick={handleMailboxConnect}
                          disabled={isMailboxLoading || !userId}
                        >
                          {mailboxStatus.connected ? 'Reconnect' : 'Connect'}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsEmailModalOpen(false);
                        setSelectedEmailForView(null);
                        setEmailSearchQuery('');
                        setShowEmailDetail(false);
                      }}
                      className="btn btn-ghost btn-circle btn-sm shrink-0 md:btn-md"
                      aria-label="Close"
                    >
                      <XMarkIcon className="h-5 w-5 md:h-6 md:w-6" />
                    </button>
                  </div>
                </div>
              </div>
            </header>

            <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-100 px-1.5 pb-20 pt-1 sm:px-4 md:px-5 md:pb-24 md:pt-[4.75rem]">
              {selectedEmailForView ? (
                <div className="mx-auto flex w-full max-w-4xl flex-col gap-3">
                  <div className="px-0.5">
                    <h2
                      className="text-base font-bold leading-snug text-slate-900 md:text-lg"
                      dir="auto"
                    >
                      {displayConversationSubject(selectedEmailForView.subject)}
                    </h2>
                    <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                      <span className="shrink-0 font-semibold text-slate-600">Participants:</span>
                      <span className="min-w-0 font-medium text-slate-700" dir="auto">
                        {collectConversationParticipants(conversationEmails, {
                          currentUserFullName,
                          currentUserEmail,
                          clientName: client.name,
                          contactName: selectedContactForEmail?.contact.name,
                        })
                          .map((participant) => participant.name)
                          .join(', ') || '—'}
                      </span>
                    </div>
                  </div>
                  {visibleConversationEmails.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center text-sm text-slate-500">
                      No {conversationDirectionFilter === 'outgoing' ? 'sent' : 'inbox'} messages
                      in this conversation.
                    </div>
                  ) : null}
                  {visibleConversationEmails.map((message, index) => {
                      const isOutgoing =
                        isOfficeEmail(message.from) || message.direction === 'outgoing';
                      const personName = isOutgoing
                        ? resolveOutgoingSenderLabel(message, {
                            currentUserFullName,
                            currentUserEmail,
                          })
                        : selectedContactForEmail?.contact.name || client.name || 'Client';
                      const personEmail = isOutgoing
                        ? message.from
                        : selectedContactForEmail?.contact.email || message.from;
                      const initials = initialsFromName(personName);
                      const teamPhotoUrl = isOutgoing
                        ? lookupEmployeePhotoFromMap(
                            employeePhotoMap,
                            personName,
                            message.from,
                          )
                        : null;
                      const clientAvatarBg = getClientAvatarBgClass(
                        `${personName}|${personEmail || ''}|${message.contact_id ?? ''}`,
                      );

                      let emailContent =
                        message.body_html || message.bodyPreview || message.body_preview || '';
                      if (emailBodyPlainTextLength(emailContent) > 0) {
                        const attachments = parseEmailAttachmentsFromDb(message.attachments);
                        emailContent = processEmailHtmlWithInlineImages(emailContent, attachments);
                        emailContent = ensureFormattedEmailHtml(emailContent);
                      } else {
                        emailContent = '';
                      }
                      const fileAtt = fileAttachmentsForUi(
                        parseEmailAttachmentsFromDb(message.attachments),
                      );

                      return (
                        <article
                          key={message.id || index}
                          id={`email-msg-${message.id}`}
                          className="rounded-xl border border-slate-200/80 bg-white px-3 py-4 shadow-sm md:px-5 md:py-5"
                        >
                          <div className="mb-3">
                            <div className="flex items-center gap-2.5">
                              {isOutgoing ? (
                                <TeamAvatar
                                  photoUrl={teamPhotoUrl}
                                  initials={initials}
                                  name={personName}
                                  size="lg"
                                />
                              ) : (
                                <div
                                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-bold uppercase tracking-wide text-white ${clientAvatarBg}`}
                                  aria-hidden
                                >
                                  {initials}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="min-w-0 truncate text-sm font-semibold text-gray-900" dir="auto">
                                    {personName}
                                  </span>
                                  <div className="ml-auto flex shrink-0 items-center gap-1.5">
                                    <span
                                      className={`inline-flex shrink-0 items-center justify-center ${
                                        isOutgoing ? 'text-blue-600' : 'text-emerald-600'
                                      }`}
                                      title={isOutgoing ? 'Sent' : 'Inbox'}
                                      aria-label={isOutgoing ? 'Sent' : 'Inbox'}
                                    >
                                      {isOutgoing ? (
                                        <PaperAirplaneIcon className="h-5 w-5" />
                                      ) : (
                                        <InboxIcon className="h-5 w-5" />
                                      )}
                                    </span>
                                    <span className="rounded-full bg-slate-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-slate-600">
                                      {formatTime(message.date)}
                                    </span>
                                    <EmailMessageActionsDropdown
                                      onReply={() => onReplyMessage?.(message)}
                                      onForward={() => onForwardMessage?.(message)}
                                      onComment={() => setCommentComposerEmailId(String(message.id))}
                                      onDelete={() => onDeleteMessage?.(message)}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                            <div className="mt-2 flex w-full min-w-0 items-center gap-1.5">
                              {message.from && (
                                <span
                                  className="inline-flex min-w-0 flex-1 items-center gap-1 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 md:w-fit md:max-w-full md:flex-none"
                                  dir="ltr"
                                  title={message.from}
                                >
                                  <span className="shrink-0 font-semibold text-slate-500">From</span>
                                  <a
                                    href={`mailto:${message.from}`}
                                    className="min-w-0 truncate text-blue-600 underline underline-offset-2 hover:text-blue-800"
                                  >
                                    {mailboxPartyLabel(message.from, message.from)}
                                  </a>
                                </span>
                              )}
                              {message.to && (
                                <span
                                  className="inline-flex min-w-0 flex-1 items-center gap-1 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 md:w-fit md:max-w-full md:flex-none"
                                  dir="ltr"
                                  title={String(message.to)}
                                >
                                  <span className="shrink-0 font-semibold text-slate-500">To</span>
                                  <span className="min-w-0 truncate">
                                    {String(message.to)
                                      .split(/[,;]/)
                                      .map((r: string) => r.trim())
                                      .filter(Boolean)
                                      .map((recipient: string, idx: number, arr: string[]) => (
                                        <span key={`${recipient}-${idx}`}>
                                          <a
                                            href={`mailto:${recipient}`}
                                            className="text-blue-600 underline underline-offset-2 hover:text-blue-800"
                                          >
                                            {mailboxPartyLabel(recipient, recipient)}
                                          </a>
                                          {idx < arr.length - 1 && ', '}
                                        </span>
                                      ))}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>

                          {emailContent ? (
                            <div className="mt-4">
                              <EmailContentWithErrorHandling html={emailContent} emailId={String(message.id)} maxCharacters={500} />
                            </div>
                          ) : (
                            <div className="mt-4 py-4 text-center text-sm italic text-gray-500">
                              Loading email content…
                              <div className="mt-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    hydrateEmailBodies([message]);
                                    void ensureAttachmentsIfNeeded(message);
                                  }}
                                  className="btn btn-sm btn-outline"
                                >
                                  Fetch Full Content
                                </button>
                              </div>
                            </div>
                          )}

                          {fileAtt.length > 0 && (
                            <div className="mt-4 border-t border-gray-100 pt-3">
                              <h3 className="mb-2 text-xs font-semibold text-gray-600">
                                Attachments ({fileAtt.length})
                              </h3>
                              <div className="space-y-2">
                                {fileAtt.map((attachment: any, idx: number) => {
                                  if (!attachment || (!attachment.id && !attachment.name)) return null;
                                  const attachmentKey =
                                    attachment.id || attachment.name || `${message.id}-${idx}`;
                                  const attachmentName = attachment.name || `Attachment ${idx + 1}`;
                                  const isDownloading =
                                    attachment.id && downloadingAttachments[attachment.id];
                                  return (
                                    <button
                                      key={attachmentKey}
                                      type="button"
                                      className="flex w-full items-center gap-3 rounded-lg border border-gray-200 p-2.5 text-left transition-colors hover:border-gray-300 hover:bg-gray-50"
                                      onClick={() => handleDownloadAttachment(message.id, attachment)}
                                      disabled={Boolean(isDownloading)}
                                    >
                                      {isDownloading ? (
                                        <span className="loading loading-spinner loading-sm text-blue-500" />
                                      ) : (
                                        <DocumentTextIcon className="h-5 w-5 flex-shrink-0 text-blue-600" />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-medium text-gray-900">
                                          {attachmentName}
                                        </div>
                                        {(attachment.sizeInBytes || attachment.size) && (
                                          <div className="text-xs text-gray-500">
                                            {(
                                              (attachment.sizeInBytes || attachment.size) / 1024
                                            ).toFixed(1)}{' '}
                                            KB
                                          </div>
                                        )}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <EmailMessageComments
                            emailId={String(message.id)}
                            comments={commentsByEmailId[String(message.id)] || []}
                            onCommentsChange={handleCommentsChange}
                            composerOpen={commentComposerEmailId === String(message.id)}
                            onComposerClose={() =>
                              setCommentComposerEmailId((prev) =>
                                prev === String(message.id) ? null : prev,
                              )
                            }
                            currentUserName={currentUserFullName}
                            currentUserPhotoUrl={
                              currentUserFullName
                                ? employeePhotoMap?.get(currentUserFullName) || null
                                : null
                            }
                          />
                        </article>
                      );
                    })}
                </div>
              ) : (
                <div className="flex min-h-[min(20rem,calc(100vh-14rem))] flex-col items-center justify-center px-4 py-16 text-slate-500">
                  <div className="text-center">
                    <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-sm">
                      <svg className="h-8 w-8 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M3 8l7.89 4.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"
                        />
                      </svg>
                    </div>
                    <p className="text-lg font-medium text-slate-700">Select an email</p>
                    <p className="mt-1 text-sm text-slate-400">Choose an email from the list to view its content</p>
                  </div>
                </div>
              )}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-end">
              {floatingActions ? (
                <div className="pointer-events-auto w-full bg-slate-100 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 md:w-auto md:bg-transparent md:px-5 md:pb-5 md:pt-0">
                  {floatingActions}
                </div>
              ) : null}
            </div>
          </section>
      </div>
      {children}
    </div>
  );
}
