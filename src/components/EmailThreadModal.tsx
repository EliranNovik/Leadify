import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuthContext } from '../contexts/AuthContext';
import { fetchAiMessageSuggestion } from '../lib/aiMessageSuggestion';
import { XMarkIcon, MagnifyingGlassIcon, PaperAirplaneIcon, PaperClipIcon, ChevronDownIcon, PlusIcon, DocumentTextIcon, DocumentCheckIcon, UserIcon, SparklesIcon, LinkIcon, UserPlusIcon, CheckIcon, ArrowUturnLeftIcon, ArrowUturnRightIcon, TrashIcon, InboxIcon, EnvelopeIcon, ChatBubbleLeftRightIcon } from '@heroicons/react/24/outline';
import { toast } from 'react-hot-toast';
import ContractAiReviewPanel, { type ContractAiReviewMessage } from './ContractAiReviewPanel';
import { resolveLeadIdForComposeAi, runEmailComposeAiChat } from '../lib/emailComposeAiChat';
import { EMAIL_AI_QUICK_ACTIONS } from '../lib/aiProfessionalWriting';
import { buildOutgoingHtmlWithSignature } from '../lib/emailSignature';
import { convertBodyToHtml, formatPlainEmailParagraphs, htmlToEmailDraftText } from '../lib/emailBodyHtml';
import sanitizeHtml from '../lib/sanitizeHtml';
import { createPortal } from 'react-dom';
import {
  getMailboxStatus,
  triggerMailboxSync,
  sendEmailViaBackend,
  downloadAttachmentFromBackend,
  fetchEmailBodyFromBackend,
} from '../lib/mailboxApi';
import { fetchLeadContacts, searchContactsWithEmail } from '../lib/contactHelpers';
import type { ContactInfo } from '../lib/contactHelpers';
import { searchLeads } from '../lib/legacyLeadsApi';
import type { CombinedLead } from '../lib/legacyLeadsApi';
import { generateSearchVariants } from '../lib/transliteration';
import { replaceEmailTemplateParams } from '../lib/emailTemplateParams';
import {
  bodyHasContractLink,
  buildClickableContractLinkAnchor,
  fetchLeadContractPublicLink,
  labelForContractLink,
} from '../lib/leadContractLink';
import EmailGmailSplitPane from './EmailGmailSplitPane';
import EmailSentSuccessModal from './EmailSentSuccessModal';
import { ComposeBodyWithSignature, COMPOSE_ACTION_BUTTON_CLASS, COMPOSE_ACTION_BUTTON_STYLE, COMPOSE_SEND_BUTTON_CLASS, COMPOSE_CC_TOGGLE_CLASS } from './signature/ComposeSignaturePreview';
import { ComposeAttachmentPreviews } from './signature/ComposeAttachmentPreviews';
import {
  COMPOSE_AI_RAINBOW_STYLE,
  ComposeAiEmptyPrompt,
  ComposeAiRedoButton,
  isUsableAiDraft,
  useComposeAiTypewriter,
} from './signature/ComposeAiEmptyPrompt';
import { EmailWritingQualityBar } from './signature/EmailWritingQualityBar';
import {
  checkEmailWritingQuality,
  emailWritingQualityFixPrompt,
  scopeEmailAiRemarksToSelection,
} from '../lib/emailWritingQuality';
import type { FeeAgreementProof } from '../lib/feeAgreementPolicy';
import { TeamAvatar } from './client-tabs/InteractionsEmailModal';
import { lookupEmployeePhotoFromMap, resolveEmployeePhotoUrl } from '../lib/employeePhotoUrl';
import { AI_AGENT_DISPLAY_NAME, applyAiAgentEmailNameAliases, applyAiAgentPhotoAliases, isAiAgentEmail } from '../lib/aiAgentMailbox';
import {
  buildEmailFilterClauses,
  collectClientEmails,
  EMAIL_THREAD_MODAL_SELECT,
  batchLeadEmailListMeta,
  fetchLeadEmailsForTimeline,
  normalizeEmailForFilter as normalizeEmailForFilterShared,
  dedupeEmailsForSidepanel,
  groupEmailsIntoSubjectConversations,
  displayConversationSubject,
} from '../lib/interactions/emailFilters';
import { mergeEmailBodyPreferRicher } from './client-tabs/interactionsEmailViewUtils';
import {
  readEmailSidepanelCache,
  writeEmailSidepanelCache,
  subscribeEmailSidepanel,
} from '../lib/interactions/emailSidepanelCache';
import {
  buildComposeDraft,
  graphMessageIdFromComposeSource,
  resolveEmailDeleteFilter,
  type EmailComposeMode,
} from '../lib/interactions/emailComposeActions';
import { RMQ_AI_COMPOSE_DRAFT_EVENT, takeRmqAiComposeDraft } from '../lib/rmqAiComposeDraft';

const EMAIL_THREAD_FETCH_LIMIT = 200;

const normalizeEmailForFilter = (value?: string | null) =>
  value ? value.trim().toLowerCase() : '';

const sanitizeEmailForFilter = (value: string) =>
  value.replace(/[^a-z0-9@._+!~-]/g, '');

// Helper function to filter out @lawoffice.org.il emails
const shouldExcludeLawOfficeEmail = (email?: string | null): boolean => {
  if (!email) return false;

  // Handle different email formats
  const emailStr = String(email);
  const normalized = emailStr.toLowerCase().trim();

  // Remove any whitespace or special characters that might interfere
  const cleanEmail = normalized.replace(/\s+/g, '');

  // Check multiple patterns to catch all variations
  const patterns = [
    '@lawoffice.org.il',
    '@lawoffice.org.il ',
    ' @lawoffice.org.il',
    'lawoffice.org.il'
  ];

  const shouldExclude = patterns.some(pattern =>
    cleanEmail.includes(pattern) ||
    cleanEmail.endsWith(pattern.trim()) ||
    cleanEmail === pattern.trim()
  );

  if (shouldExclude) {
    console.log('🚫 [EmailThreadModal] shouldExcludeLawOfficeEmail: TRUE', {
      original: email,
      emailStr,
      normalized,
      cleanEmail,
      type: typeof email
    });
  }

  return shouldExclude;
};

const collectContactEmails = (contact: Contact): string[] => {
  const emails: string[] = [];
  const pushEmail = (val?: string | null) => {
    const normalized = normalizeEmailForFilter(val);
    if (normalized) {
      emails.push(normalized);
    }
  };

  pushEmail(contact?.email);

  if (Array.isArray((contact as any)?.emails)) {
    ((contact as any).emails || []).forEach((entry: any) => {
      if (typeof entry === 'string') {
        pushEmail(entry);
      } else if (entry && typeof entry === 'object') {
        if (typeof entry.email === 'string') {
          pushEmail(entry.email);
        }
        if (typeof entry.value === 'string') {
          pushEmail(entry.value);
        }
        if (typeof entry.address === 'string') {
          pushEmail(entry.address);
        }
      }
    });
  }

  return Array.from(new Set(emails));
};

interface Contact {
  id: number | string;
  idstring?: string | null;
  name: string;
  email: string;
  lead_number: string | null;
  phone?: string;
  created_at: string;
  topic?: string | null;
  last_message_time?: string | null;
  unread_count?: number | null;
  lead_type?: 'legacy' | 'new';
  client_uuid?: string | null;
  user_internal_id?: string | number | null;
  // Role fields for filtering
  closer?: string;
  scheduler?: string;
  handler?: string;
  manager?: string;
  helper?: string;
  expert?: string;
  closer_id?: number;
  meeting_scheduler_id?: number;
  meeting_manager_id?: number;
  meeting_lawyer_id?: number;
  expert_id?: number;
  case_handler_id?: number;
}

interface EmailMessage {
  id: string;
  db_id?: string | number;
  subject: string;
  body_html: string | null;
  body_preview?: string | null;
  sender_name: string;
  sender_email: string;
  recipient_list?: string;
  sent_at: string;
  direction: 'incoming' | 'outgoing';
  attachments?: {
    id?: string;
    name: string;
    contentType?: string;
    size?: number;
    contentBytes?: string;
    isInline?: boolean;
  }[];
}

interface EmailTemplate {
  id: number;
  name: string;
  subject: string | null;
  content: string;
  rawContent: string;
  languageId: string | null;
  languageName: string | null;
  placementId: number | null;
  placementName: string | null;
}

const parseTemplateContent = (rawContent: string | null | undefined): string => {
  if (!rawContent) return '';

  const sanitizeTemplateText = (text: string) => {
    if (!text) return '';

    return text
      .split('\n')
      .map(line => line.replace(/\s+$/g, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
  };

  const tryParseDelta = (input: string) => {
    try {
      const parsed = JSON.parse(input);
      const ops = parsed?.delta?.ops || parsed?.ops;
      if (Array.isArray(ops)) {
        const text = ops
          .map((op: any) => (typeof op?.insert === 'string' ? op.insert : ''))
          .join('');
        return sanitizeTemplateText(text);
      }
    } catch (error) {
      // ignore
    }
    return null;
  };

  const cleanHtml = (input: string) => {
    let text = input;

    const htmlMatch = text.match(/html\s*:\s*(.*)/is);
    if (htmlMatch) {
      text = htmlMatch[1];
    }

    text = text
      .replace(/^{?delta\s*:\s*\{.*?\},?/is, '')
      .replace(/^{|}$/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\r/g, '')
      .replace(/\\/g, '\\');

    return sanitizeTemplateText(text);
  };

  let text = tryParseDelta(rawContent);
  if (text !== null) {
    return text;
  }

  text = tryParseDelta(
    rawContent
      .replace(/^"|"$/g, '')
      .replace(/\\"/g, '"')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
  );
  if (text !== null) {
    return text;
  }

  const normalised = rawContent
    .replace(/\\"/g, '"')
    .replace(/\r/g, '')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t');
  const insertRegex = /"?insert"?\s*:\s*"([^"\n]*)"/g;
  const inserts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = insertRegex.exec(normalised))) {
    inserts.push(match[1]);
  }
  if (inserts.length > 0) {
    const combined = inserts.join('');
    const decoded = combined.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    return sanitizeTemplateText(decoded);
  }

  return sanitizeTemplateText(cleanHtml(rawContent));
};

const extractHtmlBody = (html: string) => {
  if (!html) return html;
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return bodyMatch ? bodyMatch[1] : html;
};

const normaliseAddressList = (value: string | null | undefined) => {
  if (!value) return [] as string[];
  return value
    .split(/[;,]+/)
    .map(item => item.trim())
    .filter(item => item.length > 0);
};

// Helper function to detect Hebrew/RTL text
const containsRTLText = (text?: string | null): boolean => {
  if (!text) return false;
  // Remove HTML tags to check only text content
  const textOnly = text.replace(/<[^>]*>/g, '');
  return /[\u0590-\u05FF]/.test(textOnly);
};

// Filter out problematic image URLs that are known to be blocked by CORS
const filterProblematicImages = (html: string): string => {
  if (!html) return html;

  // List of domains/patterns that are commonly blocked by CORS
  const problematicPatterns = [
    'lh7-rt.googleusercontent.com',
    'googleusercontent.com',
    'drive.google.com',
  ];

  // Remove img tags with problematic URLs to prevent CORS errors
  let filteredHtml = html;

  problematicPatterns.forEach(pattern => {
    // Escape special regex characters in the pattern
    const escapedPattern = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // More aggressive regex to catch all variations of img tags with problematic URLs
    // This will match img tags containing the pattern anywhere (in src, alt, or other attributes)
    const regex = new RegExp(
      `<img[^>]*?${escapedPattern}[^>]*?>`,
      'gis'
    );

    // Replace problematic img tags with empty string (remove them completely)
    filteredHtml = filteredHtml.replace(regex, '');

    // Also try matching with src attribute specifically (more specific match)
    const srcRegex = new RegExp(
      `<img[^>]*?src\\s*=\\s*["'][^"']*?${escapedPattern}[^"']*?["'][^>]*?>`,
      'gis'
    );
    filteredHtml = filteredHtml.replace(srcRegex, '');
  });

  return filteredHtml;
};

const sanitizeEmailHtml = (html: string): string => {
  // First filter out problematic images
  const filteredHtml = filterProblematicImages(html);

  return sanitizeHtml(filteredHtml, {
    allowedTags: [
      'p', 'b', 'i', 'u', 'ul', 'ol', 'li', 'br', 'strong', 'em', 'a', 'span', 'div', 'body', 'img',
      'table', 'tbody', 'thead', 'tr', 'td', 'th',
    ],
    allowedAttributes: {
      a: ['href', 'target', 'rel', 'style'],
      span: ['style', 'dir', 'class'],
      div: ['style', 'dir', 'class', 'data-email-signature'],
      p: ['style', 'dir'],
      body: ['style', 'dir'],
      img: ['src', 'alt', 'style', 'width', 'height', 'border', 'crossorigin'],
      table: ['style', 'width', 'height', 'border', 'cellpadding', 'cellspacing', 'role', 'align', 'bgcolor', 'data-email-signature'],
      td: ['style', 'dir', 'colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'bgcolor', 'data-signature-gold'],
      th: ['style', 'dir', 'colspan', 'rowspan', 'align', 'valign', 'width', 'height', 'bgcolor'],
      tr: ['style'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'data', 'cid'],
    disallowedTagsMode: 'discard',
  });
};

const replaceTemplateTokens = async (
  content: string,
  contact: Contact | null,
  options?: {
    meetingDate?: string;
    meetingTime?: string;
    meetingLocation?: string;
    meetingLink?: string;
  }
) => {
  if (!content) return '';

  // Build context for template replacement
  const isLegacyLead = contact?.lead_type === 'legacy' ||
    (contact?.id && contact.id.toString().startsWith('legacy_'));

  // Determine client ID and legacy ID
  let clientId: string | null = null;
  let legacyId: number | null = null;

  if (isLegacyLead) {
    if (contact?.lead_number) {
      const numeric = parseInt(contact.lead_number.replace(/[^0-9]/g, ''), 10);
      legacyId = isNaN(numeric) ? null : numeric;
      clientId = legacyId?.toString() || null;
    } else if (contact?.id) {
      const numeric = parseInt(contact.id.toString().replace(/[^0-9]/g, ''), 10);
      legacyId = isNaN(numeric) ? null : numeric;
      clientId = legacyId?.toString() || null;
    }
  } else {
    clientId = contact?.client_uuid || contact?.id?.toString() || null;
  }

  const context = {
    clientId,
    legacyId,
    clientName: contact?.name || null,
    contactName: contact?.name || null,
    leadNumber: contact?.lead_number || null,
    topic: contact?.topic || null,
    leadType: contact?.lead_type || null,
    meetingDate: options?.meetingDate || null,
    meetingTime: options?.meetingTime || null,
    meetingLocation: options?.meetingLocation || null,
    meetingLink: options?.meetingLink || null,
  };

  return await replaceEmailTemplateParams(content, context);
};

// Check if an email is from the office domain (always team/user, never client)
const isOfficeEmail = (email: string | null | undefined): boolean => {
  if (!email) return false;
  return email.toLowerCase().endsWith('@lawoffice.org.il');
};

// Build email-to-display-name mapping for all employees
const buildEmployeeEmailToNameMap = async (): Promise<Map<string, string>> => {
  const emailToNameMap = new Map<string, string>();

  try {
    // Fetch all employees and users in parallel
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
      console.error('Error fetching employees/users for email mapping:', employeesResult.error || usersResult.error);
      return applyAiAgentEmailNameAliases(emailToNameMap);
    }

    // Create employee_id to email mapping from users table
    const employeeIdToEmail = new Map<number, string>();
    usersResult.data?.forEach((user: any) => {
      if (user.employee_id && user.email) {
        employeeIdToEmail.set(user.employee_id, user.email.toLowerCase());
      }
    });

    // Map emails to display names
    employeesResult.data?.forEach((emp: any) => {
      if (!emp.display_name) return;

      // Method 1: Use email from users table (employee_id match)
      const emailFromUsers = employeeIdToEmail.get(emp.id);
      if (emailFromUsers) {
        emailToNameMap.set(emailFromUsers, emp.display_name);
      }

      // Method 2: Use pattern matching (display_name.toLowerCase().replace(/\s+/g, '.') + '@lawoffice.org.il')
      const patternEmail = `${emp.display_name.toLowerCase().replace(/\s+/g, '.')}@lawoffice.org.il`;
      emailToNameMap.set(patternEmail, emp.display_name);
    });
  } catch (error) {
    console.error('Error building employee email-to-name map:', error);
  }

  return applyAiAgentEmailNameAliases(emailToNameMap);
};

interface EmailThreadModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedContact?: {
    contact: ContactInfo;
    leadId: string | number;
    leadType: 'legacy' | 'new';
  } | null;
}

const EmailThreadModal: React.FC<EmailThreadModalProps> = ({ isOpen, onClose, selectedContact: propSelectedContact }) => {
  const navigate = useNavigate();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [filteredContacts, setFilteredContacts] = useState<Contact[]>([]);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [emailThread, setEmailThread] = useState<EmailMessage[]>([]);
  const [selectedThreadEmailId, setSelectedThreadEmailId] = useState<string | null>(null);
  const [threadListFilter, setThreadListFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');
  const [showThreadReadingPane, setShowThreadReadingPane] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [showEmailSentModal, setShowEmailSentModal] = useState(false);
  const [newMessage, setNewMessage] = useState('');
  const [newMessageIsRTL, setNewMessageIsRTL] = useState(false);
  const [subject, setSubject] = useState('');
  const [attachments, setAttachments] = useState<File[]>([]);
  const [showCompose, setShowCompose] = useState(false);
  const [composeReplyTarget, setComposeReplyTarget] = useState<{
    messageId: string;
    mode: 'reply' | 'replyAll';
  } | null>(null);
  const [composeSideFilter, setComposeSideFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');

  useEffect(() => {
    const applyDraft = () => {
      if (!isOpen) return;
      const draft = takeRmqAiComposeDraft('email');
      if (!draft?.text) return;
      const subjectMatch = draft.text.match(/^Subject:\s*(.+)\r?\n+([\s\S]*)$/i);
      const body = subjectMatch ? subjectMatch[2].trim() : draft.text;
      if (subjectMatch) setSubject(subjectMatch[1].trim());
      setNewMessage(body);
      setNewMessageIsRTL(/[\u0590-\u05FF]/.test(body));
      const draftEmails = normaliseAddressList(draft.email);
      if (draftEmails.length) setToRecipients(draftEmails);
      setShowCompose(true);

      const query = String(draft.leadNumber || draft.leadId || '').trim();
      if (!query && !draftEmails.length) return;
      void (async () => {
        try {
          const matches = query ? await searchLeads(query, { limit: 4, timeoutMs: 4000 }) : [];
          const lead =
            matches.find((row) => String(row.id) === String(draft.leadId)) ||
            matches.find((row) => String(row.lead_number || '').toLowerCase() === query.toLowerCase()) ||
            matches[0];
          const isLegacy = lead ? lead.lead_type === 'legacy' : String(draft.leadId || '').startsWith('legacy_');
          const leadId = lead
            ? isLegacy
              ? String(lead.id).replace(/^legacy_/i, '')
              : String(lead.id)
            : String(draft.leadId || '').replace(/^legacy_/i, '');
          const contacts = leadId ? await fetchLeadContacts(leadId, isLegacy) : [];
          const emails = draftEmails.length
            ? draftEmails
            : normaliseAddressList(contacts.find((c) => c.isMain && c.email)?.email || contacts.find((c) => c.email)?.email || lead?.email);
          if (emails.length) setToRecipients(emails);
          const matchedContact =
            contacts.find((c) => c.email && emails.includes(c.email)) ||
            contacts.find((c) => c.isMain) ||
            contacts[0];
          if (lead || matchedContact || emails[0]) {
            setSelectedContact({
              id: matchedContact?.id ?? lead?.id ?? emails[0],
              name: matchedContact?.name || lead?.name || emails[0] || 'Client',
              email: emails[0] || matchedContact?.email || lead?.email || '',
              lead_number: lead?.lead_number || draft.leadNumber || null,
              phone: matchedContact?.phone || lead?.phone || undefined,
              lead_type: lead?.lead_type || (isLegacy ? 'legacy' : 'new'),
              client_uuid: isLegacy ? null : lead ? String(lead.id) : null,
              created_at: new Date().toISOString(),
              topic: lead?.topic || lead?.category || null,
            });
            if (typeof matchedContact?.id === 'number') setSelectedContactId(matchedContact.id);
            if (contacts.length) setLeadContacts(contacts);
          }
        } catch {
          /* draft still opens with whatever To we already set */
        }
      })();
    };
    applyDraft();
    window.addEventListener(RMQ_AI_COMPOSE_DRAFT_EVENT, applyDraft);
    return () => window.removeEventListener(RMQ_AI_COMPOSE_DRAFT_EVENT, applyDraft);
  }, [isOpen]);
  const [composeSideSearch, setComposeSideSearch] = useState('');
  const [isMobile, setIsMobile] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showContactSelector, setShowContactSelector] = useState(false);
  const [allContacts, setAllContacts] = useState<Contact[]>([]);

  // Keep a selected message for Gmail-style reading pane
  useEffect(() => {
    if (emailThread.length === 0) {
      setSelectedThreadEmailId(null);
      return;
    }
    const stillThere = emailThread.some((m) => String(m.id) === String(selectedThreadEmailId));
    if (!stillThere) {
      const newest = [...emailThread].sort(
        (a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime(),
      )[0];
      setSelectedThreadEmailId(newest ? String(newest.id) : null);
    }
  }, [emailThread, selectedThreadEmailId]);

  useEffect(() => {
    setShowThreadReadingPane(false);
    setThreadListFilter('all');
  }, [selectedContact?.id]);

  // Wrapper to ensure allContacts always filters out @lawoffice.org.il
  const setAllContactsFiltered = useCallback((contacts: Contact[]) => {
    const filtered = contacts.filter(c => !shouldExcludeLawOfficeEmail(c.email));
    const filtered2 = filtered.filter(c => {
      const email = String(c.email || '').toLowerCase().trim();
      return !email.includes('@lawoffice.org.il');
    });

    if (filtered2.length !== contacts.length) {
      console.error(`❌ [EmailThreadModal] setAllContactsFiltered: Filtered out ${contacts.length - filtered2.length} @lawoffice.org.il contacts`);
    }

    const lawOfficeInFiltered = filtered2.filter(c => shouldExcludeLawOfficeEmail(c.email));
    if (lawOfficeInFiltered.length > 0) {
      console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il in setAllContactsFiltered result!', lawOfficeInFiltered);
      const finalFiltered = filtered2.filter(c => !shouldExcludeLawOfficeEmail(c.email));
      setAllContacts(finalFiltered);
    } else {
      setAllContacts(filtered2);
    }
  }, []);

  const [searchAllContacts, setSearchAllContacts] = useState('');
  const [toRecipients, setToRecipients] = useState<string[]>([]);
  const [ccRecipients, setCcRecipients] = useState<string[]>([]);
  const [showCcField, setShowCcField] = useState(false);
  const [toInput, setToInput] = useState('');
  const [ccInput, setCcInput] = useState('');
  const [recipientError, setRecipientError] = useState<string | null>(null);

  // Employee autocomplete state
  const [employees, setEmployees] = useState<Array<{ email: string; name: string }>>([]);
  const [employeePhotoMap, setEmployeePhotoMap] = useState<Map<string, string>>(new Map());
  const [toSuggestions, setToSuggestions] = useState<
    Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>
  >([]);
  const [ccSuggestions, setCcSuggestions] = useState<
    Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>
  >([]);
  const [showToSuggestions, setShowToSuggestions] = useState(false);
  const [showCcSuggestions, setShowCcSuggestions] = useState(false);
  const toSuggestionsRef = useRef<HTMLDivElement>(null);
  const ccSuggestionsRef = useRef<HTMLDivElement>(null);
  const recipientSearchSeqRef = useRef(0);
  const recipientSearchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!showCompose) setShowCcField(false);
  }, [showCompose]);
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [insertingContractLink, setInsertingContractLink] = useState(false);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateDropdownOpen, setTemplateDropdownOpen] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const templateDropdownRef = useRef<HTMLDivElement | null>(null);

  // Template filters
  const [templateLanguageFilter, setTemplateLanguageFilter] = useState<string | null>(null);
  const [templatePlacementFilter, setTemplatePlacementFilter] = useState<number | null>(null);
  const [availableLanguages, setAvailableLanguages] = useState<Array<{ id: string; name: string }>>([]);
  const [availablePlacements, setAvailablePlacements] = useState<Array<{ id: number; name: string }>>([]);

  // AI suggestions state
  const [isLoadingAI, setIsLoadingAI] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [showAISuggestions, setShowAISuggestions] = useState(false);
  const [aiDraftActive, setAiDraftActive] = useState(false);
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
  const [emailQualityProof, setEmailQualityProof] = useState<FeeAgreementProof | null>(null);
  const [emailQualityChecking, setEmailQualityChecking] = useState(false);
  const emailQualityRequestRef = useRef(0);
  const composeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Lead contacts modal state (for adding contacts to recipients)
  const [showContactsModal, setShowContactsModal] = useState(false);
  const [modalLeadContacts, setModalLeadContacts] = useState<ContactInfo[]>([]);
  const [selectedContactIds, setSelectedContactIds] = useState<Set<number>>(new Set());
  const [loadingContacts, setLoadingContacts] = useState(false);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // New Email Modal state
  const [isNewEmailModalOpen, setIsNewEmailModalOpen] = useState(false);
  const [newEmailSearchTerm, setNewEmailSearchTerm] = useState('');
  const [newEmailSearchResults, setNewEmailSearchResults] = useState<CombinedLead[]>([]);
  const [isNewEmailSearching, setIsNewEmailSearching] = useState(false);
  const newEmailSearchTimeoutRef = useRef<NodeJS.Timeout>();
  const masterSearchResultsRef = useRef<CombinedLead[]>([]);
  const previousSearchQueryRef = useRef<string>('');
  const previousRawSearchValueRef = useRef<string>('');
  const filteredTemplates = useMemo(() => {
    let filtered = templates;

    // Filter by language
    if (templateLanguageFilter) {
      filtered = filtered.filter(template => template.languageId === templateLanguageFilter);
    }

    // Filter by placement
    if (templatePlacementFilter !== null) {
      filtered = filtered.filter(template => template.placementId === templatePlacementFilter);
    }

    // Filter by search query
    const query = templateSearch.trim().toLowerCase();
    if (query) {
      filtered = filtered.filter(template => template.name.toLowerCase().includes(query));
    }

    return filtered;
  }, [templates, templateSearch, templateLanguageFilter, templatePlacementFilter]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isManuallySettingContactIdRef = useRef(false);
  const currentLoadingContactIdRef = useRef<string | number | null>(null);
  const isFetchingRef = useRef(false);
  const isSettingUpContactRef = useRef(false);
  const [setupComplete, setSetupComplete] = useState(false);
  const {
    user: authUser,
    userFullName: authUserFullName,
    isSuperUser: authIsSuperUser,
    supabaseSessionReady,
  } = useAuthContext();
  // Prefer AuthContext so we never compete with GoTrue for the Navigator auth lock via getUser().
  const userId = authUser?.id ? String(authUser.id) : null;
  const userEmail = typeof authUser?.email === 'string' ? authUser.email : '';
  const currentUserFullName = (authUserFullName || '').trim();
  const isSuperuser = authUser ? authIsSuperUser : null;
  const [databaseUserId, setDatabaseUserId] = useState<string | number | null>(null); // Database user ID for read_by
  const [mailboxStatus, setMailboxStatus] = useState<{ connected: boolean; lastSync?: string | null; error?: string | null }>({
    connected: false,
  });
  const [downloadingAttachments, setDownloadingAttachments] = useState<Record<string, boolean>>({});

  // State for lead contacts (all contacts associated with the selected lead)
  const [leadContacts, setLeadContacts] = useState<ContactInfo[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<number | null>(null);

  // State for role-based filtering
  const [currentUserEmployeeId, setCurrentUserEmployeeId] = useState<number | null>(null);
  const [showMyContactsOnly, setShowMyContactsOnly] = useState<boolean>(true);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    const loadTemplates = async () => {
      try {
        // First, fetch languages and placements to create lookup maps
        const [languagesResult, placementsResult, templatesResult] = await Promise.all([
          supabase
            .from('misc_language')
            .select('id, name')
            .order('name', { ascending: true }),
          supabase
            .from('email_templates_placement')
            .select('id, name')
            .order('name', { ascending: true }),
          supabase
            .from('misc_emailtemplate')
            .select(`
              *,
              email_templates_placement!placement_id (
                id,
                name
              )
            `)
            .eq('active', 't')
            .order('name', { ascending: true })
        ]);

        if (templatesResult.error) {
          console.error('Error fetching templates:', templatesResult.error);
          throw templatesResult.error;
        }
        if (!isMounted) return;

        // Create lookup maps for languages and placements
        const languageMap = new Map<string, string>();
        if (!languagesResult.error && languagesResult.data) {
          languagesResult.data.forEach((lang: any) => {
            languageMap.set(String(lang.id), lang.name || 'Unknown');
          });
          setAvailableLanguages(languagesResult.data.map((lang: any) => ({
            id: String(lang.id),
            name: lang.name || 'Unknown'
          })));
        }

        const placementMap = new Map<number, string>();
        if (!placementsResult.error && placementsResult.data) {
          placementsResult.data.forEach((placement: any) => {
            const placementId = typeof placement.id === 'number' ? placement.id : Number(placement.id);
            placementMap.set(placementId, placement.name || 'Unknown');
          });
          setAvailablePlacements(placementsResult.data.map((placement: any) => ({
            id: typeof placement.id === 'number' ? placement.id : Number(placement.id),
            name: placement.name || 'Unknown'
          })));
        }

        // Parse templates and match with language/placement names
        const parsed = (templatesResult.data || []).map((template: any) => {
          const placement = Array.isArray(template.email_templates_placement)
            ? template.email_templates_placement[0]
            : template.email_templates_placement;

          const languageId = template.language_id ? String(template.language_id) : null;
          const languageName = languageId ? languageMap.get(languageId) || null : null;

          return {
            id: typeof template.id === 'number' ? template.id : Number(template.id),
            name: template.name || `Template ${template.id}`,
            subject: typeof template.subject === 'string' ? template.subject : null,
            content: parseTemplateContent(template.content),
            rawContent: template.content || '',
            languageId: languageId,
            languageName: languageName,
            placementId: placement?.id ? (typeof placement.id === 'number' ? placement.id : Number(placement.id)) : null,
            placementName: placement?.name || null,
          };
        });

        setTemplates(parsed);
      } catch (error) {
        console.error('Failed to load email templates:', error);
        if (isMounted) {
          setTemplates([]);
        }
      }
    };

    loadTemplates();
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!templateDropdownOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (templateDropdownRef.current && !templateDropdownRef.current.contains(event.target as Node)) {
        setTemplateDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [templateDropdownOpen]);

  useEffect(() => {
    if (!authUser) {
      setDatabaseUserId(null);
      setCurrentUserEmployeeId(null);
      return;
    }
    // Non-superusers always stay on "my contacts".
    if (!authIsSuperUser) {
      setShowMyContactsOnly(true);
    }
    // Wait until AuthContext finished hydrating the JWT so the users query is authenticated.
    if (!supabaseSessionReady) return;

    let isMounted = true;
    const loadDbUser = async () => {
      try {
        // Regular PostgREST reads — no auth.getUser(), so no Navigator lock fight.
        let userRow: {
          id: string | number;
          employee_id: number | null;
        } | null = null;

        if (authUser.id) {
          const { data, error } = await supabase
            .from('users')
            .select('id, employee_id')
            .eq('auth_id', authUser.id)
            .maybeSingle();
          if (!error && data) userRow = data;
        }

        if (!userRow && userEmail.includes('@')) {
          const { data, error } = await supabase
            .from('users')
            .select('id, employee_id')
            .eq('email', userEmail)
            .maybeSingle();
          if (!error && data) userRow = data;
        }

        if (!isMounted) return;
        if (userRow) {
          setDatabaseUserId(userRow.id);
          setCurrentUserEmployeeId(
            typeof userRow.employee_id === 'number' ? userRow.employee_id : null,
          );
        } else {
          setDatabaseUserId(null);
          setCurrentUserEmployeeId(null);
        }
      } catch (error) {
        console.error('Failed to load users-table row for EmailThreadModal:', error);
        if (isMounted) {
          setDatabaseUserId(null);
          setCurrentUserEmployeeId(null);
        }
      }
    };

    void loadDbUser();
    return () => {
      isMounted = false;
    };
  }, [authUser, authIsSuperUser, userEmail, supabaseSessionReady]);

  const refreshMailboxStatus = useCallback(async () => {
    if (!userId) return;
    try {
      const status = await getMailboxStatus(userId);
      setMailboxStatus(status || { connected: false });
    } catch (error) {
      console.error('Failed to fetch mailbox status for EmailThreadModal:', error);
      setMailboxStatus(prev => ({
        ...prev,
        connected: false,
        error: error instanceof Error ? error.message : 'Failed to fetch mailbox status',
      }));
    }
  }, [userId]);

  useEffect(() => {
    if (!isOpen) return;
    void refreshMailboxStatus();
  }, [isOpen, refreshMailboxStatus]);

  // Fetch employees for autocomplete
  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        const [employeesResult, usersResult] = await Promise.all([
          supabase
            .from('tenants_employee')
            .select('id, display_name, official_name, photo_url, photo')
            .not('display_name', 'is', null),
          supabase
            .from('users')
            .select('employee_id, email')
            .not('email', 'is', null)
        ]);

        if (employeesResult.error || usersResult.error) {
          console.error('Error fetching employees:', employeesResult.error || usersResult.error);
          return;
        }

        // Create employee_id to email mapping
        const employeeIdToEmail = new Map<number, string>();
        usersResult.data?.forEach((user: any) => {
          if (user.employee_id && user.email) {
            employeeIdToEmail.set(user.employee_id, user.email.toLowerCase());
          }
        });

        // Build employee list with email and name
        const employeeList: Array<{ email: string; name: string }> = [];
        employeesResult.data?.forEach((emp: any) => {
          if (!emp.display_name) return;

          // Method 1: Use email from users table
          const emailFromUsers = employeeIdToEmail.get(emp.id);
          if (emailFromUsers) {
            employeeList.push({ email: emailFromUsers, name: emp.display_name });
          }

          // Method 2: Also add pattern email
          const patternEmail = `${emp.display_name.toLowerCase().replace(/\s+/g, '.')}@lawoffice.org.il`;
          // Only add if it's different from the actual email
          if (!emailFromUsers || emailFromUsers !== patternEmail) {
            employeeList.push({ email: patternEmail, name: emp.display_name });
          }
        });

        // Remove duplicates based on email
        const uniqueEmployees = Array.from(
          new Map(employeeList.map(emp => [emp.email, emp])).values()
        );

        const photoMap = new Map<string, string>();
        const photoByEmployeeId = new Map<number, string>();
        employeesResult.data?.forEach((emp: any) => {
          const photoUrl = resolveEmployeePhotoUrl(emp.photo_url, emp.photo);
          if (!photoUrl) return;
          if (emp.display_name) photoMap.set(emp.display_name, photoUrl);
          if (typeof emp.official_name === 'string' && emp.official_name.trim()) {
            photoMap.set(emp.official_name.trim(), photoUrl);
          }
          if (emp.id != null && !Number.isNaN(Number(emp.id))) {
            photoByEmployeeId.set(Number(emp.id), photoUrl);
          }
        });
        usersResult.data?.forEach((user: any) => {
          const url = photoByEmployeeId.get(Number(user.employee_id));
          const mail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
          if (url && mail) photoMap.set(mail, url);
        });
        applyAiAgentPhotoAliases(photoMap, employeesResult.data || [], photoByEmployeeId);

        setEmployees(
          uniqueEmployees.map((emp) =>
            isAiAgentEmail(emp.email) ? { ...emp, name: AI_AGENT_DISPLAY_NAME } : emp,
          ),
        );
        setEmployeePhotoMap(photoMap);
      } catch (error) {
        console.error('Error fetching employees:', error);
      }
    };

    if (isOpen) {
      fetchEmployees();
    }
  }, [isOpen]);


  const pushRecipient = (list: string[], address: string) => {
    const normalized = address.trim();
    if (!normalized) return;
    if (!emailRegex.test(normalized)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!list.some(item => item.toLowerCase() === normalized.toLowerCase())) {
      list.push(normalized);
    }
  };

  const addRecipient = (type: 'to' | 'cc', rawValue: string) => {
    const value = rawValue.trim().replace(/[;,]+$/, '');
    if (!value) return;
    try {
      if (type === 'to') {
        const updated = [...toRecipients];
        pushRecipient(updated, value);
        setToRecipients(updated);
        setToInput('');
        setShowToSuggestions(false);
        setToSuggestions([]);
      } else {
        const updated = [...ccRecipients];
        pushRecipient(updated, value);
        setCcRecipients(updated);
        setCcInput('');
        setShowCcSuggestions(false);
        setCcSuggestions([]);
      }
      setRecipientError(null);
    } catch (error) {
      setRecipientError((error as Error).message);
    }
  };

  const removeRecipient = (type: 'to' | 'cc', email: string) => {
    if (type === 'to') {
      setToRecipients(prev => prev.filter(item => item !== email));
    } else {
      setCcRecipients(prev => prev.filter(item => item !== email));
    }
  };

  const getSelectedRecipientEmails = useCallback(
    () => [...toRecipients, ...ccRecipients],
    [toRecipients, ccRecipients],
  );

  const searchRecipientsLocal = useCallback(
    (
      searchText: string,
    ): Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }> => {
      if (!searchText || searchText.trim().length < 1) return [];

      const searchLower = searchText.trim().toLowerCase();
      const selected = new Set(getSelectedRecipientEmails().map((email) => email.toLowerCase()));
      const matchesQuery = (name: string, email: string) =>
        name.toLowerCase().includes(searchLower) || email.toLowerCase().includes(searchLower);
      const currentLeadNumber =
        selectedContact?.lead_number != null
          ? String(selectedContact.lead_number).trim() || null
          : null;

      const contactResults: Array<{
        email: string;
        name: string;
        kind: 'contact' | 'team';
        leadNumber?: string | null;
      }> = [];
      const seen = new Set<string>();

      const pushContact = (emailRaw: string | null | undefined, nameRaw: string | null | undefined) => {
        const email = String(emailRaw || '').trim();
        if (!email || !emailRegex.test(email)) return;
        const key = email.toLowerCase();
        if (selected.has(key) || seen.has(key)) return;
        if (!matchesQuery(String(nameRaw || ''), email)) return;
        seen.add(key);
        contactResults.push({
          email,
          name: String(nameRaw || '').trim() || email,
          kind: 'contact',
          leadNumber: currentLeadNumber,
        });
      };

      pushContact(selectedContact?.email, selectedContact?.name);
      for (const contact of leadContacts) {
        pushContact(contact.email, contact.name);
      }

      const teamResults = employees
        .filter((emp) => {
          const key = emp.email.toLowerCase();
          if (selected.has(key) || seen.has(key)) return false;
          return matchesQuery(emp.name, emp.email);
        })
        .map((emp) => {
          seen.add(emp.email.toLowerCase());
          return { email: emp.email, name: emp.name, kind: 'team' as const, leadNumber: null };
        });

      return [...contactResults, ...teamResults].slice(0, 10);
    },
    [
      employees,
      getSelectedRecipientEmails,
      leadContacts,
      selectedContact?.email,
      selectedContact?.lead_number,
      selectedContact?.name,
    ],
  );

  const applyRecipientSuggestions = useCallback(
    (
      type: 'to' | 'cc',
      results: Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>,
    ) => {
      if (type === 'to') {
        setToSuggestions(results);
        setShowToSuggestions(results.length > 0);
      } else {
        setCcSuggestions(results);
        setShowCcSuggestions(results.length > 0);
      }
    },
    [],
  );

  const runRecipientSearch = useCallback(
    (searchText: string, type: 'to' | 'cc') => {
      const trimmed = searchText.trim();
      if (!trimmed) {
        applyRecipientSuggestions(type, []);
        return;
      }

      const local = searchRecipientsLocal(trimmed);
      applyRecipientSuggestions(type, local);

      if (recipientSearchTimerRef.current) {
        window.clearTimeout(recipientSearchTimerRef.current);
      }
      const seq = ++recipientSearchSeqRef.current;
      recipientSearchTimerRef.current = window.setTimeout(() => {
        void (async () => {
          const selected = getSelectedRecipientEmails();
          const dbHits = await searchContactsWithEmail(trimmed, {
            limit: 10,
            excludeEmails: selected,
          });
          if (seq !== recipientSearchSeqRef.current) return;

          const seen = new Set(selected.map((email) => email.toLowerCase()));
          const merged: Array<{
            email: string;
            name: string;
            kind: 'contact' | 'team';
            leadNumber?: string | null;
          }> = [];
          for (const hit of dbHits) {
            const key = hit.email.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push({
              email: hit.email,
              name: hit.name,
              kind: 'contact',
              leadNumber: hit.leadNumber,
            });
          }
          for (const row of local.filter((item) => item.kind === 'team')) {
            const key = row.email.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(row);
          }
          applyRecipientSuggestions(type, merged.slice(0, 10));
        })();
      }, 220);
    },
    [applyRecipientSuggestions, getSelectedRecipientEmails, searchRecipientsLocal],
  );

  const handleRecipientKeyDown = (type: 'to' | 'cc') => (event: React.KeyboardEvent<HTMLInputElement>) => {
    const value = type === 'to' ? toInput : ccInput;
    const suggestions = type === 'to' ? toSuggestions : ccSuggestions;
    const showSuggestions = type === 'to' ? showToSuggestions : showCcSuggestions;

    if (event.key === 'ArrowDown' && showSuggestions && suggestions.length > 0) {
      event.preventDefault();
      // Select first suggestion
      const firstSuggestion = suggestions[0];
      if (firstSuggestion) {
        addRecipient(type, firstSuggestion.email);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (type === 'to') {
        setShowToSuggestions(false);
      } else {
        setShowCcSuggestions(false);
      }
      return;
    }

    const keys = ['Enter', ',', ';'];
    if (keys.includes(event.key)) {
      event.preventDefault();
      if (value.trim()) {
        addRecipient(type, value);
      }
    } else if (event.key === 'Backspace' && !value) {
      if (type === 'to' && toRecipients.length > 0) {
        setToRecipients(prev => prev.slice(0, -1));
      }
      if (type === 'cc' && ccRecipients.length > 0) {
        setCcRecipients(prev => prev.slice(0, -1));
      }
    }
  };

  const renderRecipients = (type: 'to' | 'cc') => {
    const items = type === 'to' ? toRecipients : ccRecipients;
    const value = type === 'to' ? toInput : ccInput;
    const setValue = type === 'to' ? setToInput : setCcInput;
    const placeholder = type === 'to' ? 'Add recipient and press Enter' : 'Add CC and press Enter';
    const suggestions = type === 'to' ? toSuggestions : ccSuggestions;
    const showSuggestions = type === 'to' ? showToSuggestions : showCcSuggestions;
    const suggestionsRef = type === 'to' ? toSuggestionsRef : ccSuggestionsRef;

    return (
      <div className="relative">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-0 py-2">
          {items.map(email => (
            <span key={`${type}-${email}`} className="bg-primary/10 text-primary px-2 py-1 rounded-full text-sm flex items-center gap-1">
              {email}
              <button
                type="button"
                onClick={() => removeRecipient(type, email)}
                className="text-primary hover:text-primary-focus"
              >
                <XMarkIcon className="w-4 h-4" />
              </button>
            </span>
          ))}
          <input
            className="flex-1 min-w-[160px] outline-none bg-transparent"
            value={value}
            onChange={event => {
              const newValue = event.target.value;
              setValue(newValue);
              if (recipientError) {
                setRecipientError(null);
              }

              runRecipientSearch(newValue, type);
            }}
            onFocus={() => {
              if (value.trim().length > 0) {
                runRecipientSearch(value, type);
              }
            }}
            onBlur={() => {
              // Delay hiding to allow clicking on suggestions
              setTimeout(() => {
                if (type === 'to') {
                  setShowToSuggestions(false);
                } else {
                  setShowCcSuggestions(false);
                }
              }, 200);
            }}
            onKeyDown={handleRecipientKeyDown(type)}
            placeholder={placeholder}
          />
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => addRecipient(type, value)}
            disabled={!value.trim()}
          >
            <PlusIcon className="w-3 h-3" />
          </button>
          {type === 'to' && !showCcField && ccRecipients.length === 0 && (
            <button
              type="button"
              className={`${COMPOSE_CC_TOGGLE_CLASS} ml-auto`}
              onClick={() => setShowCcField(true)}
            >
              Cc
            </button>
          )}
        </div>

        {/* Contact / team autocomplete */}
        {showSuggestions && suggestions.length > 0 && (
          <div
            ref={suggestionsRef}
            className="absolute z-[80] mt-1 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Matching contacts
            </div>
            <div className="max-h-60 overflow-y-auto">
              {suggestions.map((suggestion, index) => (
                <button
                  key={`${type}-suggestion-${index}-${suggestion.email}`}
                  type="button"
                  className="flex w-full items-start gap-3 px-3 py-2.5 text-left text-sm hover:bg-slate-50"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addRecipient(type, suggestion.email);
                  }}
                >
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-50 text-xs font-semibold text-violet-700">
                    {(suggestion.name && suggestion.name !== suggestion.email
                      ? suggestion.name
                      : suggestion.email
                    )
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium text-slate-900">{suggestion.email}</span>
                      <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {suggestion.kind === 'contact' ? 'Contact' : 'Team'}
                      </span>
                    </span>
                    {(suggestion.name &&
                      suggestion.name.trim() &&
                      suggestion.name.trim().toLowerCase() !== suggestion.email.toLowerCase()) ||
                    suggestion.leadNumber ? (
                      <span className="block truncate text-xs text-slate-500">
                        {suggestion.name &&
                        suggestion.name.trim() &&
                        suggestion.name.trim().toLowerCase() !== suggestion.email.toLowerCase()
                          ? suggestion.name
                          : null}
                        {suggestion.name &&
                        suggestion.name.trim() &&
                        suggestion.name.trim().toLowerCase() !== suggestion.email.toLowerCase() &&
                        suggestion.leadNumber
                          ? ' · '
                          : null}
                        {suggestion.leadNumber ? (
                          <span className="font-medium text-slate-600">{suggestion.leadNumber}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const normaliseUrl = (value: string) => {
    if (!value) return '';
    let url = value.trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) {
      url = `https://${url}`;
    }
    try {
      const parsed = new URL(url);
      return parsed.toString();
    } catch (error) {
      return '';
    }
  };

  const handleCancelLink = () => {
    setShowLinkForm(false);
    setLinkLabel('');
    setLinkUrl('');
  };

  const handleInsertLink = () => {
    const formattedUrl = normaliseUrl(linkUrl);
    if (!formattedUrl) {
      toast.error('Please provide a valid URL (including the domain).');
      return;
    }

    const label = linkLabel.trim();
    setNewMessage(prev => {
      const existing = prev || '';
      const trimmedExisting = existing.replace(/\s*$/, '');
      // If label is provided, create HTML anchor tag with label as clickable text
      // If no label, just use the URL (convertBodyToHtml will make it clickable)
      const linkLine = label
        ? `<a href="${formattedUrl.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : formattedUrl;
      return trimmedExisting ? `${trimmedExisting}\n\n${linkLine}` : linkLine;
    });

    handleCancelLink();
  };

  const handleInsertAgreementLink = async () => {
    if (!selectedContact || insertingContractLink) return;
    if (bodyHasContractLink(newMessage)) {
      toast('Agreement link is already in the email.');
      return;
    }
    setInsertingContractLink(true);
    try {
      const isLegacyLead =
        selectedContact.lead_type === 'legacy' ||
        selectedContact.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof selectedContact.id === 'string'
            ? selectedContact.id.replace('legacy_', '')
            : String(selectedContact.id))
        : (selectedContact.client_uuid || selectedContact.id);
      const link = await fetchLeadContractPublicLink(String(leadId), isLegacyLead);
      if (!link) {
        toast.error('No agreement or contract link is available for this client.');
        return;
      }
      const linkLine = buildClickableContractLinkAnchor(
        link.url,
        link.signed,
        selectedContact.lead_number ? String(selectedContact.lead_number) : '',
      );
      setNewMessage(prev => {
        const existing = prev || '';
        const trimmedExisting = existing.replace(/\s*$/, '');
        return trimmedExisting ? `${trimmedExisting}\n\n${linkLine}` : linkLine;
      });
      toast.success(`${labelForContractLink(link.signed)} added`);
    } catch (error) {
      console.error('Failed to insert agreement link:', error);
      toast.error('Failed to add the agreement link.');
    } finally {
      setInsertingContractLink(false);
    }
  };

  // Helper function to check if text contains Hebrew
  const containsHebrew = (text: string): boolean => {
    return /[\u0590-\u05FF]/.test(text);
  };

  const { typewrite: typewriteComposeAi, cancel: cancelComposeAiTypewrite } = useComposeAiTypewriter(
    setNewMessage,
    setNewMessageIsRTL,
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
        onDone: () => setAiDraftActive(true),
      });
    },
    [newMessage, typewriteComposeAi],
  );

  // Helper function to check if language is Hebrew
  const isHebrewLanguage = (languageId: string | null, languageName: string | null): boolean => {
    if (!languageId && !languageName) return false;
    const langId = languageId?.toString().toLowerCase() || '';
    const langName = languageName?.toString().toLowerCase() || '';
    return langId.includes('he') || langName.includes('hebrew') || langName.includes('עברית');
  };

  const handleTemplateSelect = async (template: EmailTemplate) => {
    setSelectedTemplateId(template.id);

    // Replace template tokens (async to fetch meeting data if needed)
    const templatedBody = await replaceTemplateTokens(template.content, selectedContact);
    const finalBody = templatedBody || template.content || template.rawContent;

    if (template.subject && template.subject.trim()) {
      const templatedSubject = await replaceTemplateTokens(template.subject, selectedContact);
      setSubject(templatedSubject);
    }

    setNewMessage(finalBody);

    // Check if template is Hebrew based on language or content
    const isHebrew = isHebrewLanguage(template.languageId, template.languageName) || containsHebrew(finalBody);
    setNewMessageIsRTL(isHebrew);

    setTemplateSearch(template.name);
    setTemplateDropdownOpen(false);
  };

  // MSAL for email sending



  // Helper function to clean up Microsoft diagnostic emails
  // Mobile detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Helper function to check if a contact matches user roles (same logic as WhatsAppPage)
  const contactMatchesUserRoles = (
    contact: Contact,
    employeeId: number | null,
    fullName: string | null
  ): boolean => {
    if (!employeeId && !fullName) return false;

    const stringIdentifiers = fullName ? [fullName.trim().toLowerCase()] : [];
    const numericId = employeeId ? String(employeeId).trim() : null;

    const isLegacyLead = contact.lead_type === 'legacy' || contact.id.toString().startsWith('legacy_');

    if (isLegacyLead) {
      // For legacy leads, check numeric fields
      const roleFields = [
        contact.closer_id,
        contact.meeting_scheduler_id,
        contact.meeting_manager_id,
        contact.meeting_lawyer_id,
        contact.expert_id,
        contact.case_handler_id
      ];

      if (numericId) {
        return roleFields.some(field => {
          if (field === null || field === undefined) return false;
          return String(field).trim() === numericId;
        });
      }
    } else {
      // For new leads, check both text and numeric fields
      const textRoleFields = [
        contact.closer,
        contact.scheduler,
        contact.handler,
        contact.manager,
        contact.helper,
        contact.expert
      ];

      const numericRoleFields = [
        contact.closer_id,
        contact.meeting_scheduler_id,
        contact.meeting_manager_id,
        contact.meeting_lawyer_id,
        contact.expert_id,
        contact.case_handler_id
      ];

      // Check text fields
      if (stringIdentifiers.length > 0) {
        const textMatch = textRoleFields.some(field => {
          if (!field || typeof field !== 'string') return false;
          return stringIdentifiers.includes(field.trim().toLowerCase());
        });
        if (textMatch) return true;
      }

      // Check numeric fields
      if (numericId) {
        const numericMatch = numericRoleFields.some(field => {
          if (field === null || field === undefined) return false;
          return String(field).trim() === numericId;
        });
        if (numericMatch) return true;
      }
    }

    return false;
  };

  // Ref to track if we're currently fetching to prevent duplicate fetches
  const isFetchingContactsRef = useRef(false);
  const lastFetchKeyRef = useRef<string | null>(null);

  // Fetch all contacts
  useEffect(() => {
    const fetchContactsWithEmailConversations = async () => {
      // Create a unique key for this fetch based on dependencies
      const fetchKey = `${isOpen}-${showMyContactsOnly}-${currentUserEmployeeId || 'null'}-${currentUserFullName || 'null'}`;

      // Skip if we're already fetching the same thing
      if (isFetchingContactsRef.current && lastFetchKeyRef.current === fetchKey) {
        console.log('⏭️ [EmailThreadModal] Skipping duplicate fetch:', fetchKey);
        return;
      }

      console.log('🔄 [EmailThreadModal] fetchContactsWithEmailConversations called', {
        isOpen,
        showMyContactsOnly,
        currentUserEmployeeId,
        currentUserFullName,
        fetchKey,
        isCurrentlyFetching: isFetchingContactsRef.current,
        lastFetchKey: lastFetchKeyRef.current
      });

      // If "My Contacts" is enabled but user info isn't loaded yet, wait for it
      if (showMyContactsOnly && !currentUserEmployeeId && !currentUserFullName) {
        console.log('⏳ Waiting for user info before fetching "My Contacts"');
        return;
      }

      // Mark as fetching
      isFetchingContactsRef.current = true;
      lastFetchKeyRef.current = fetchKey;

      try {
        setIsLoading(true);

        // Prefer RPC (sent_at-first). Fallback: recent rows by sent_at, filter linked in JS.
        // Never use .or(client_id.not.is.null,...) — that times out on this table.
        const uniqueClientIds = new Set<string>();
        const uniqueLegacyIds = new Set<number>();

        const linkedRpc = await supabase.rpc('email_recent_linked_lead_ids', {
          p_days: 90,
          p_scan_limit: 2500,
        });

        if (!linkedRpc.error && linkedRpc.data && typeof linkedRpc.data === 'object') {
          const payload = linkedRpc.data as { client_ids?: unknown; legacy_ids?: unknown };
          const clientIds = Array.isArray(payload.client_ids) ? payload.client_ids : [];
          const legacyIds = Array.isArray(payload.legacy_ids) ? payload.legacy_ids : [];
          clientIds.forEach((id) => {
            if (id != null) uniqueClientIds.add(String(id));
          });
          legacyIds.forEach((id) => {
            const n = Number(id);
            if (!Number.isNaN(n)) uniqueLegacyIds.add(n);
          });
          console.log(
            `📧 [EmailThreadModal] Linked leads via RPC: ${uniqueClientIds.size} new, ${uniqueLegacyIds.size} legacy`,
          );
        } else {
          const sinceIso = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
          const { data: recentEmails, error: emailsError } = await supabase
            .from('emails')
            .select('client_id, legacy_id')
            .gte('sent_at', sinceIso)
            .order('sent_at', { ascending: false })
            .limit(2500);

          if (emailsError) {
            console.error('Error fetching emails:', emailsError);
            setIsLoading(false);
            return;
          }

          (recentEmails || []).forEach((email: { client_id?: string | null; legacy_id?: number | null }) => {
            if (email.client_id) uniqueClientIds.add(String(email.client_id));
            if (email.legacy_id != null) uniqueLegacyIds.add(Number(email.legacy_id));
          });
          console.log(
            `📧 [EmailThreadModal] Linked leads via fallback: ${uniqueClientIds.size} new, ${uniqueLegacyIds.size} legacy`,
          );
        }

        // Fetch new leads with email conversations (with role filter if enabled)
        const newLeadIds = Array.from(uniqueClientIds);
        let newLeadsData: any[] = [];

        if (newLeadIds.length > 0) {
          let query = supabase
            .from('leads')
            .select('id, name, email, lead_number, phone, mobile, created_at, topic, closer, scheduler, handler, manager, helper, expert, closer_id, meeting_scheduler_id, meeting_manager_id, meeting_lawyer_id, expert_id, case_handler_id');

          // Apply role filter if "My Contacts" is enabled AND we have user info
          if (showMyContactsOnly && (currentUserEmployeeId || currentUserFullName)) {
            // Build filter conditions for new leads
            const newLeadConditions: string[] = [];

            // Text fields (saved as display names): closer, scheduler, handler
            if (currentUserFullName) {
              const fullNameLower = currentUserFullName.trim().toLowerCase();
              newLeadConditions.push(`closer.ilike.%${fullNameLower}%`);
              newLeadConditions.push(`scheduler.ilike.%${fullNameLower}%`);
              newLeadConditions.push(`handler.ilike.%${fullNameLower}%`);
            }

            // Numeric fields (saved as employee IDs): manager, helper, expert, case_handler_id
            if (currentUserEmployeeId) {
              newLeadConditions.push(`manager.eq.${currentUserEmployeeId}`);
              newLeadConditions.push(`helper.eq.${currentUserEmployeeId}`);
              newLeadConditions.push(`expert.eq.${currentUserEmployeeId}`);
              newLeadConditions.push(`case_handler_id.eq.${currentUserEmployeeId}`);
            }

            if (newLeadConditions.length > 0) {
              query = query.or(newLeadConditions.join(','));
            }
          }

          // Always filter by lead IDs that have email conversations
          query = query.in('id', newLeadIds);

          const { data: leadsData, error: leadsError } = await query;

          if (leadsError) {
            console.error('Error fetching new leads:', leadsError);
          } else {
            const mappedNewLeads = (leadsData || []).map(lead => ({
              ...lead,
              lead_type: 'new' as const,
              client_uuid: lead.id ? String(lead.id) : null,
              email: lead.email || '', // Ensure email is always a string
            }));

            console.log(`🔍 [EmailThreadModal] New leads before filter: ${mappedNewLeads.length}`);

            newLeadsData = mappedNewLeads.filter((lead: any) => {
              // Filter out @lawoffice.org.il emails at the source using the same helper function
              const shouldExclude = shouldExcludeLawOfficeEmail(lead.email);
              if (shouldExclude) {
                console.log('🔍 [EmailThreadModal] Filtering out new lead with @lawoffice.org.il at source:', lead.name, lead.email);
              }
              return !shouldExclude;
            });

            console.log(`🔍 [EmailThreadModal] New leads after filter: ${newLeadsData.length} (filtered out ${mappedNewLeads.length - newLeadsData.length})`);

            // Debug: Check if any @lawoffice.org.il emails remain
            const remainingLawOffice = newLeadsData.filter((lead: any) => shouldExcludeLawOfficeEmail(lead.email));
            if (remainingLawOffice.length > 0) {
              console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il emails in newLeadsData after filtering:', remainingLawOffice.map((l: any) => ({ name: l.name, email: l.email })));
            }
          }
        }

        // Fetch legacy leads with email conversations (with role filter if enabled)
        const legacyLeadIds = Array.from(uniqueLegacyIds).filter(id => !isNaN(id));
        let legacyLeadsData: any[] = [];

        if (legacyLeadIds.length > 0) {
          let query = supabase
            .from('leads_lead')
            .select('id, name, email, phone, mobile, cdate, category_id, closer_id, meeting_scheduler_id, meeting_manager_id, meeting_lawyer_id, expert_id, case_handler_id');

          // Apply role filter if "My Contacts" is enabled AND we have user info
          if (showMyContactsOnly && currentUserEmployeeId) {
            // Build filter conditions for legacy leads (all numeric IDs)
            const legacyConditions = [
              `closer_id.eq.${currentUserEmployeeId}`,
              `meeting_scheduler_id.eq.${currentUserEmployeeId}`,
              `meeting_manager_id.eq.${currentUserEmployeeId}`,
              `meeting_lawyer_id.eq.${currentUserEmployeeId}`,
              `expert_id.eq.${currentUserEmployeeId}`,
              `case_handler_id.eq.${currentUserEmployeeId}`
            ];
            query = query.or(legacyConditions.join(','));
          }

          // Always filter by lead IDs that have email conversations
          query = query.in('id', legacyLeadIds);

          const { data: legacyLeads, error: legacyLeadsError } = await query;

          if (legacyLeadsError) {
            console.error('Error fetching legacy leads:', legacyLeadsError);
          } else {
            const mappedLegacyLeads = (legacyLeads || []).map(lead => ({
              id: `legacy_${lead.id}`, // Use legacy_ prefix like WhatsAppPage
              lead_number: lead.id?.toString(),
              name: lead.name || '',
              email: lead.email || '', // Ensure email is always a string
              phone: lead.phone || '',
              mobile: lead.mobile || '',
              created_at: lead.cdate,
              topic: null,
              lead_type: 'legacy' as const,
              idstring: null,
              client_uuid: null,
              // Map role fields for filtering - convert IDs to strings like WhatsAppPage
              closer: lead.closer_id ? String(lead.closer_id) : '',
              scheduler: lead.meeting_scheduler_id ? String(lead.meeting_scheduler_id) : '',
              closer_id: lead.closer_id || null,
              meeting_scheduler_id: lead.meeting_scheduler_id || null,
              meeting_manager_id: lead.meeting_manager_id || null,
              meeting_lawyer_id: lead.meeting_lawyer_id || null,
              expert_id: lead.expert_id || null,
              case_handler_id: lead.case_handler_id || null,
              handler: null, // Not used for legacy
              manager: null, // Not used for legacy
              helper: null, // Not used for legacy
              expert: null // Not used for legacy
            }));

            console.log(`🔍 [EmailThreadModal] Legacy leads before filter: ${mappedLegacyLeads.length}`);

            legacyLeadsData = mappedLegacyLeads.filter((lead: any) => {
              // Filter out @lawoffice.org.il emails at the source using the same helper function
              const shouldExclude = shouldExcludeLawOfficeEmail(lead.email);
              if (shouldExclude) {
                console.log('🔍 [EmailThreadModal] Filtering out legacy lead with @lawoffice.org.il at source:', lead.name, lead.email);
              }
              return !shouldExclude;
            });

            console.log(`🔍 [EmailThreadModal] Legacy leads after filter: ${legacyLeadsData.length} (filtered out ${mappedLegacyLeads.length - legacyLeadsData.length})`);

            // Debug: Check if any @lawoffice.org.il emails remain
            const remainingLawOffice = legacyLeadsData.filter((lead: any) => shouldExcludeLawOfficeEmail(lead.email));
            if (remainingLawOffice.length > 0) {
              console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il emails in legacyLeadsData after filtering:', remainingLawOffice.map((l: any) => ({ name: l.name, email: l.email })));
            }
          }
        }

        // Combine all contacts (already filtered at source, but double-check here)
        // Debug: Verify the arrays before combining
        console.log(`🔍 [EmailThreadModal] Before combining - newLeadsData.length: ${newLeadsData.length}, legacyLeadsData.length: ${legacyLeadsData.length}`);
        console.log(`🔍 [EmailThreadModal] Sample legacyLeadsData emails:`, legacyLeadsData.slice(0, 10).map((l: any) => ({ name: l.name, email: l.email })));

        // Debug: Check ALL emails in legacyLeadsData for @lawoffice.org.il
        const allLawOfficeInLegacy = legacyLeadsData.filter((l: any) => {
          const email = String(l.email || '').toLowerCase().trim();
          return email.includes('@lawoffice.org.il') || email.endsWith('@lawoffice.org.il');
        });
        console.log(`🔍 [EmailThreadModal] Total @lawoffice.org.il emails found in legacyLeadsData: ${allLawOfficeInLegacy.length}`);
        if (allLawOfficeInLegacy.length > 0) {
          console.error('❌ [EmailThreadModal] ALL @lawoffice.org.il emails in legacyLeadsData:', allLawOfficeInLegacy.map((l: any) => ({ name: l.name, email: l.email })));
        }

        // Debug: Check if any @lawoffice.org.il emails are still in legacyLeadsData
        const lawOfficeInLegacy = legacyLeadsData.filter((l: any) => shouldExcludeLawOfficeEmail(l.email));
        if (lawOfficeInLegacy.length > 0) {
          console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found @lawoffice.org.il emails in legacyLeadsData AFTER filtering:', lawOfficeInLegacy.length, 'contacts:', lawOfficeInLegacy.slice(0, 10).map((l: any) => ({ name: l.name, email: l.email })));
        } else {
          console.log('✅ [EmailThreadModal] No @lawoffice.org.il emails found in legacyLeadsData after filtering');
        }

        let allContacts: Contact[] = [...newLeadsData, ...legacyLeadsData];

        // Debug: Check counts before final filtering
        console.log(`🔍 [EmailThreadModal] Combined contacts: ${allContacts.length} (new: ${newLeadsData.length}, legacy: ${legacyLeadsData.length})`);

        // Final safety filter: filter out contacts with @lawoffice.org.il email domain
        const beforeFilterCount = allContacts.length;

        // Debug: log all emails that should be filtered
        const lawOfficeEmails = allContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
        if (lawOfficeEmails.length > 0) {
          console.error('🚫 [EmailThreadModal] CRITICAL: Found contacts with @lawoffice.org.il after source filtering:', lawOfficeEmails.map(c => ({
            name: c.name,
            email: c.email,
            emailType: typeof c.email,
            emailValue: JSON.stringify(c.email),
            lead_number: c.lead_number,
            lead_type: c.lead_type
          })));
        }

        allContacts = allContacts.filter(contact => {
          const shouldExclude = shouldExcludeLawOfficeEmail(contact.email);
          if (shouldExclude) {
            console.error('🔍 [EmailThreadModal] CRITICAL: Filtering out contact with @lawoffice.org.il (should have been filtered at source):', {
              name: contact.name,
              email: contact.email,
              lead_number: contact.lead_number,
              lead_type: contact.lead_type,
              emailType: typeof contact.email,
              emailValue: JSON.stringify(contact.email)
            });
          }
          return !shouldExclude;
        });

        console.log(`🔍 [EmailThreadModal] After final filter: ${allContacts.length} contacts (filtered out ${beforeFilterCount - allContacts.length})`);

        if (beforeFilterCount - allContacts.length > 0) {
          console.error(`❌ [EmailThreadModal] WARNING: Had to filter ${beforeFilterCount - allContacts.length} contacts that should have been filtered at source!`);
        }

        console.log(`📧 [EmailThreadModal] Fetched ${allContacts.length} contacts with email conversations (${beforeFilterCount} before filtering, filtered out ${beforeFilterCount - allContacts.length} @lawoffice.org.il contacts)`);

        // Batch last-message + unread (indexed client_id/legacy_id) — no per-contact N+1.
        const clientIdsForMeta = allContacts
          .filter((c) => c.lead_type !== 'legacy')
          .map((c) => String((c as any).client_uuid || c.id))
          .filter(Boolean);
        const legacyIdsForMeta = allContacts
          .filter((c) => c.lead_type === 'legacy')
          .map((c) => {
            const raw = c.lead_number ?? c.id;
            const numeric = parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
            return Number.isFinite(numeric) ? numeric : null;
          })
          .filter((id): id is number => id != null);

        const { byClientId, byLegacyId } = await batchLeadEmailListMeta(supabase, {
          clientIds: clientIdsForMeta,
          legacyIds: legacyIdsForMeta,
          unreadDays: 7,
          lookbackDays: 180,
        });

        const contactsWithLastMessage = allContacts.map((contact) => {
          const isLegacyContact = contact.lead_type === 'legacy';
          if (isLegacyContact) {
            const legacyId = (() => {
              const raw = contact.lead_number ?? contact.id;
              const numeric = parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
              return Number.isFinite(numeric) ? numeric : null;
            })();
            if (legacyId === null) return null;
            const meta = byLegacyId.get(legacyId);
            return {
              ...contact,
              last_message_time: meta?.last_message_time || null,
              unread_count: meta?.unread_count || 0,
            };
          }

          const clientKey = String((contact as any).client_uuid || contact.id);
          const meta = byClientId.get(clientKey);
          return {
            ...contact,
            last_message_time: meta?.last_message_time || null,
            unread_count: meta?.unread_count || 0,
          };
        });

        // Filter out null contacts
        const filtered = contactsWithLastMessage.filter(Boolean) as Contact[];

        // Additional filter: ensure no @lawoffice.org.il emails slipped through
        // This is a safety check - we already filtered before processing, but double-check here
        const contactsWithoutLawOffice = filtered.filter(contact => {
          const shouldExclude = shouldExcludeLawOfficeEmail(contact.email);
          if (shouldExclude) {
            console.log('🔍 [EmailThreadModal] Filtering out contact with @lawoffice.org.il (final filter):', {
              name: contact.name,
              email: contact.email,
              lead_number: contact.lead_number,
              lead_type: contact.lead_type
            });
          }
          return !shouldExclude;
        });

        console.log(`📧 [EmailThreadModal] After filtering @lawoffice.org.il: ${contactsWithoutLawOffice.length} contacts (filtered out ${filtered.length - contactsWithoutLawOffice.length})`);

        // Debug: Check if any @lawoffice.org.il emails remain
        const remainingLawOffice = contactsWithoutLawOffice.filter(c => shouldExcludeLawOfficeEmail(c.email));
        if (remainingLawOffice.length > 0) {
          console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found contacts with @lawoffice.org.il after filtering:', remainingLawOffice.map(c => ({
            name: c.name,
            email: c.email,
            emailType: typeof c.email,
            emailValue: JSON.stringify(c.email),
            lead_number: c.lead_number
          })));
        }

        // Final safety filter: ensure NO @lawoffice.org.il emails make it to state
        // Apply filter multiple times to be absolutely sure
        let finalFilteredContacts = contactsWithoutLawOffice.filter(c => !shouldExcludeLawOfficeEmail(c.email));
        finalFilteredContacts = finalFilteredContacts.filter(c => !shouldExcludeLawOfficeEmail(c.email)); // Double filter
        finalFilteredContacts = finalFilteredContacts.filter(c => {
          const email = String(c.email || '').toLowerCase().trim();
          return !email.includes('@lawoffice.org.il') && !email.endsWith('@lawoffice.org.il');
        }); // Triple filter with direct check

        if (finalFilteredContacts.length !== contactsWithoutLawOffice.length) {
          console.error(`❌ [EmailThreadModal] CRITICAL: Had to filter ${contactsWithoutLawOffice.length - finalFilteredContacts.length} more @lawoffice.org.il contacts before setting state!`);
        }

        // Final verification before setting state
        const lawOfficeInFinal = finalFilteredContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
        if (lawOfficeInFinal.length > 0) {
          console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found @lawoffice.org.il emails in finalFilteredContacts after triple filtering!', lawOfficeInFinal);
          // Remove them one more time
          finalFilteredContacts = finalFilteredContacts.filter(c => !shouldExcludeLawOfficeEmail(c.email));
        }

        console.log(`✅ [EmailThreadModal] Setting allContacts with ${finalFilteredContacts.length} contacts (after filtering ${contactsWithoutLawOffice.length - finalFilteredContacts.length} @lawoffice.org.il contacts)`);

        // Final verification - check one more time before setting state
        const lawOfficeBeforeState = finalFilteredContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
        if (lawOfficeBeforeState.length > 0) {
          console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found @lawoffice.org.il emails RIGHT BEFORE setting allContacts state!', lawOfficeBeforeState);
          // Remove them
          finalFilteredContacts = finalFilteredContacts.filter(c => !shouldExcludeLawOfficeEmail(c.email));
        }

        // Store all contacts for contact selector (we'll use searchLeads for this)
        console.log(`✅ [EmailThreadModal] FINAL: Setting allContacts with ${finalFilteredContacts.length} contacts`);
        setAllContactsFiltered(finalFilteredContacts);
        setFilteredAllContacts(finalFilteredContacts);

        // Verify state was set correctly (async check)
        setTimeout(() => {
          // This will run after state update
          console.log(`🔍 [EmailThreadModal] State verification: allContacts should have ${finalFilteredContacts.length} contacts`);
        }, 100);

        // Show only contacts with emails in main list, sorted by last message time
        // Filter out @lawoffice.org.il emails from the main contacts list as well
        const sortedContacts = contactsWithoutLawOffice
          .sort((a, b) => {
            if (a.last_message_time && b.last_message_time) {
              return new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime();
            }
            if (a.last_message_time) return -1;
            if (b.last_message_time) return 1;
            return a.name.localeCompare(b.name);
          });

        // Debug: Check sortedContacts for @lawoffice.org.il before setting
        const lawOfficeInSorted = sortedContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
        if (lawOfficeInSorted.length > 0) {
          console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il in sortedContacts:', lawOfficeInSorted.map(c => ({
            name: c.name,
            email: c.email,
            emailType: typeof c.email
          })));
        }

        setContacts(sortedContacts);
        // Apply search filter if there's a search query
        if (searchQuery.trim()) {
          const filtered = sortedContacts.filter(contact => {
            // Safety check: exclude @lawoffice.org.il emails even in search results
            if (shouldExcludeLawOfficeEmail(contact.email)) {
              console.log('🔍 [EmailThreadModal] Filtering out @lawoffice.org.il in search results:', contact.name, contact.email);
              return false;
            }
            return contact.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
              contact.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
              contact.lead_number?.toLowerCase().includes(searchQuery.toLowerCase());
          });

          // Debug: Check filtered search results
          const lawOfficeInFiltered = filtered.filter(c => shouldExcludeLawOfficeEmail(c.email));
          if (lawOfficeInFiltered.length > 0) {
            console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il in filtered search results:', lawOfficeInFiltered);
          }

          setFilteredContacts(filtered);
        } else {
          setFilteredContacts(sortedContacts);
        }

        // If current selected contact is no longer in the filtered list, clear it
        if (selectedContact && !sortedContacts.some(c => c.id === selectedContact.id)) {
          console.log(`⚠️ Selected contact ${selectedContact.name} is no longer in filtered list, clearing selection`);
          setSelectedContact(null);
          setSelectedContactId(null);
          setEmailThread([]);
        }
      } catch (error) {
        console.error('Error fetching contacts with email conversations:', error);
        toast.error('Failed to load contacts');
      } finally {
        setIsLoading(false);
        isFetchingContactsRef.current = false;
        console.log('✅ [EmailThreadModal] fetchContactsWithEmailConversations completed');
      }
    };

    if (isOpen) {
      // Add a small delay to prevent multiple rapid fetches when dependencies change
      const timeoutId = setTimeout(() => {
        console.log('⏰ [EmailThreadModal] useEffect timeout triggered - calling fetchContactsWithEmailConversations');
        fetchContactsWithEmailConversations();
      }, 100);

      return () => {
        console.log('🧹 [EmailThreadModal] useEffect cleanup - clearing timeout');
        clearTimeout(timeoutId);
      };
    }
  }, [isOpen, showMyContactsOnly, currentUserEmployeeId, currentUserFullName]);

  // Filter contacts based on search - now only filters through fetched contacts (no API calls)
  useEffect(() => {
    if (!searchQuery.trim()) {
      setFilteredContacts(contacts);
    } else {
      const filtered = contacts.filter(contact =>
        contact.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        contact.email?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        contact.lead_number?.toLowerCase().includes(searchQuery.toLowerCase())
      );
      setFilteredContacts(filtered);
    }
  }, [searchQuery, contacts]);

  // Client-side filtering function for incremental search
  const filterResultsClientSide = (results: CombinedLead[], query: string): CombinedLead[] => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return results;

    const searchVariants = generateSearchVariants(trimmed);
    const digits = trimmed.replace(/\D/g, '');

    return results.filter((lead) => {
      const name = (lead.contactName || lead.name || '').toLowerCase();
      const email = (lead.email || '').toLowerCase();
      const phone = (lead.phone || '').replace(/\D/g, '');
      const mobile = (lead.mobile || '').replace(/\D/g, '');
      const leadNumber = (lead.lead_number || '').toLowerCase();

      // Check if any search variant matches
      return searchVariants.some(variant => {
        const variantLower = variant.toLowerCase();
        return (
          name.includes(variantLower) ||
          email.includes(variantLower) ||
          leadNumber.includes(variantLower) ||
          (digits.length >= 3 && (phone.includes(digits) || mobile.includes(digits)))
        );
      });
    });
  };

  // Handle search in New Email Modal
  useEffect(() => {
    if (newEmailSearchTimeoutRef.current) {
      clearTimeout(newEmailSearchTimeoutRef.current);
    }

    const trimmedQuery = newEmailSearchTerm.trim();
    const previousQuery = previousSearchQueryRef.current.trim();

    if (!trimmedQuery) {
      setNewEmailSearchResults([]);
      setIsNewEmailSearching(false);
      masterSearchResultsRef.current = [];
      previousSearchQueryRef.current = '';
      previousRawSearchValueRef.current = '';
      return;
    }

    // Check if this is an extension of the previous query (user is continuing to type)
    // An extension means: the new query is longer AND starts with the previous query
    // BUT: Don't use incremental filtering for:
    // - Numeric queries (lead numbers) - need precise database searches
    // - Phone numbers - need precise database searches
    // - Very short queries (< 3 chars) - might not have enough results to filter
    const isNumeric = /^\d+$/.test(trimmedQuery);
    const digits = trimmedQuery.replace(/\D/g, '');
    const isPhoneNumber = /^[\d\s\-\(\)\+]+$/.test(trimmedQuery) && digits.length >= 3;
    const startsWithZero = digits.startsWith('0') && digits.length >= 4;
    const isLeadNumber = isNumeric && digits.length <= 6 && !startsWithZero;
    const isVeryShortQuery = trimmedQuery.length < 3;

    const isQueryExtension = previousQuery &&
      trimmedQuery.length > previousQuery.length &&
      trimmedQuery.toLowerCase().startsWith(previousQuery.toLowerCase()) &&
      masterSearchResultsRef.current.length > 0 &&
      !isNumeric && // Don't use incremental filtering for pure numeric queries
      !isPhoneNumber && // Don't use incremental filtering for phone numbers
      !isLeadNumber && // Don't use incremental filtering for lead numbers
      !isVeryShortQuery && // Don't use incremental filtering for very short queries
      previousQuery.length >= 3; // Previous query must also be at least 3 chars

    if (isQueryExtension) {
      // Filter existing results client-side for faster response
      // This prevents unnecessary API calls when user is just continuing to type
      // Only works for text queries (names, emails) with sufficient length
      const filtered = filterResultsClientSide(masterSearchResultsRef.current, trimmedQuery);

      // If filtering results in empty results, perform a new search instead
      // This handles cases where the extended query doesn't match any existing results
      if (filtered.length === 0 && masterSearchResultsRef.current.length > 0) {
        // Don't return early - let it perform a new search
        // This ensures we don't show "no results" when there might be matches
      } else {
        setNewEmailSearchResults(filtered);
        setIsNewEmailSearching(false);
        previousSearchQueryRef.current = trimmedQuery;
        previousRawSearchValueRef.current = newEmailSearchTerm;
        return;
      }
    }

    // Otherwise, perform new search (query got shorter or changed significantly)
    setIsNewEmailSearching(true);

    newEmailSearchTimeoutRef.current = setTimeout(async () => {
      try {
        const results = await searchLeads(trimmedQuery);
        masterSearchResultsRef.current = results;
        setNewEmailSearchResults(results);
        previousSearchQueryRef.current = trimmedQuery;
        previousRawSearchValueRef.current = newEmailSearchTerm;
      } catch (error) {
        console.error('Error searching leads:', error);
        setNewEmailSearchResults([]);
        masterSearchResultsRef.current = [];
      } finally {
        setIsNewEmailSearching(false);
      }
    }, 300);
  }, [newEmailSearchTerm]);

  // Handle clicking on a contact in New Email Modal
  const handleNewEmailContactClick = async (result: CombinedLead) => {
    // Check if contact already exists in the list
    const existingContact = contacts.find(c => {
      if (result.lead_type === 'legacy') {
        return c.id === `legacy_${result.id}` || c.lead_number === result.lead_number;
      } else {
        return c.id === result.id || c.lead_number === result.lead_number;
      }
    });

    // If this is a contact (not main contact), fetch contacts and select the specific contact FIRST
    // This ensures selectedContactId is set before selectedContact changes trigger the useEffect
    if (result.isContact && !result.isMainContact) {
      const isLegacyLead = result.lead_type === 'legacy';
      const leadId = isLegacyLead
        ? (typeof result.id === 'string' ? result.id.replace('legacy_', '') : String(result.id))
        : result.id;

      const fetchedContacts = await fetchLeadContacts(leadId, isLegacyLead);
      const selectedContactFromList = fetchedContacts.find(c =>
        (c.phone && result.phone && c.phone === result.phone) ||
        (c.mobile && result.mobile && c.mobile === result.mobile) ||
        (c.email && result.email && c.email === result.email) ||
        (c.name && (result.contactName || result.name) && c.name === (result.contactName || result.name))
      );

      if (selectedContactFromList) {
        // Set flag to prevent useEffect from overriding our manual selection
        isManuallySettingContactIdRef.current = true;

        // Set contacts and contact ID FIRST, before setting selectedContact
        setLeadContacts(fetchedContacts);
        setSelectedContactId(selectedContactFromList.id);

        // Create a Contact object that represents the SPECIFIC CONTACT, not the lead
        // Use contactName if available, otherwise fall back to name
        const contactName = result.contactName || result.name || selectedContactFromList.name;
        const contactEmail = selectedContactFromList.email || result.email || '';
        const contactPhone = selectedContactFromList.phone || result.phone || '';

        const contactForList: Contact = {
          id: result.lead_type === 'legacy' ? `legacy_${result.id}` : result.id,
          name: contactName, // Use the contact's name, not the lead's name
          email: contactEmail,
          lead_number: result.lead_number,
          phone: contactPhone,
          created_at: result.created_at || new Date().toISOString(),
          topic: result.topic,
          lead_type: result.lead_type,
          client_uuid: result.lead_type === 'new' ? String(result.id) : null,
        };

        // Check if this contact already exists in the list
        const existingContact = contacts.find(c => {
          if (result.lead_type === 'legacy') {
            return c.id === `legacy_${result.id}` || c.lead_number === result.lead_number;
          } else {
            return c.id === result.id || c.lead_number === result.lead_number;
          }
        });

        if (!existingContact) {
          // Filter out @lawoffice.org.il emails before adding
          if (!shouldExcludeLawOfficeEmail(contactForList.email)) {
            setContacts(prev => [contactForList, ...prev]);
            setFilteredContacts(prev => [contactForList, ...prev]);
          } else {
            console.error('❌ [EmailThreadModal] CRITICAL: Attempted to add contact with @lawoffice.org.il:', contactForList);
          }
        }

        // Small delay to ensure state updates are processed
        await new Promise(resolve => setTimeout(resolve, 50));

        // Now set the selected contact to the CONTACT, not the lead
        setSelectedContact(contactForList);
      } else {
        // Contact not found in list, fall back to main contact logic
        let contactToSelect: Contact;
        const existingContact = contacts.find(c => {
          if (result.lead_type === 'legacy') {
            return c.id === `legacy_${result.id}` || c.lead_number === result.lead_number;
          } else {
            return c.id === result.id || c.lead_number === result.lead_number;
          }
        });

        if (!existingContact) {
          const newContact: Contact = {
            id: result.lead_type === 'legacy' ? `legacy_${result.id}` : result.id,
            name: result.contactName || result.name,
            email: result.email || '',
            lead_number: result.lead_number,
            phone: result.phone,
            created_at: result.created_at || new Date().toISOString(),
            topic: result.topic,
            lead_type: result.lead_type,
            client_uuid: result.lead_type === 'new' ? String(result.id) : null,
          };
          // Filter out @lawoffice.org.il emails before adding
          if (!shouldExcludeLawOfficeEmail(newContact.email)) {
            setContacts(prev => [newContact, ...prev]);
            setFilteredContacts(prev => [newContact, ...prev]);
            contactToSelect = newContact;
          } else {
            console.error('❌ [EmailThreadModal] CRITICAL: Attempted to add contact with @lawoffice.org.il:', newContact);
            // Skip setting contact if we can't add it and no existing contact
            if (!existingContact) {
              return; // Don't set selected contact if we filtered it out
            }
            contactToSelect = existingContact;
          }
        } else {
          contactToSelect = existingContact;
        }
        setSelectedContact(contactToSelect);
      }
    } else {
      // For main contacts, fetch contacts and select the main one
      let contactToSelect: Contact | undefined;
      const existingContact = contacts.find(c => {
        if (result.lead_type === 'legacy') {
          return c.id === `legacy_${result.id}` || c.lead_number === result.lead_number;
        } else {
          return c.id === result.id || c.lead_number === result.lead_number;
        }
      });

      if (!existingContact) {
        const newContact: Contact = {
          id: result.lead_type === 'legacy' ? `legacy_${result.id}` : result.id,
          name: result.name,
          email: result.email || '',
          lead_number: result.lead_number,
          phone: result.phone,
          created_at: result.created_at || new Date().toISOString(),
          topic: result.topic,
          lead_type: result.lead_type,
          client_uuid: result.lead_type === 'new' ? String(result.id) : null,
        };
        // Filter out @lawoffice.org.il emails before adding
        if (!shouldExcludeLawOfficeEmail(newContact.email)) {
          setContacts(prev => [newContact, ...prev]);
          setFilteredContacts(prev => [newContact, ...prev]);
          contactToSelect = newContact;
        } else {
          console.error('❌ [EmailThreadModal] CRITICAL: Attempted to add contact with @lawoffice.org.il:', newContact);
          // Skip setting contact if we can't add it and no existing contact
          return; // Don't set selected contact if we filtered it out
        }
      } else {
        contactToSelect = existingContact;
      }

      if (!contactToSelect) {
        return; // Safety check
      }

      const isLegacyLead = contactToSelect.lead_type === 'legacy' || contactToSelect.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof contactToSelect.id === 'string' ? contactToSelect.id.replace('legacy_', '') : String(contactToSelect.id))
        : contactToSelect.client_uuid || contactToSelect.id;

      const fetchedContacts = await fetchLeadContacts(leadId, isLegacyLead);
      setLeadContacts(fetchedContacts);

      // Set selected contact
      setSelectedContact(contactToSelect);

      if (fetchedContacts.length > 0) {
        const mainContact = fetchedContacts.find(c => c.isMain) || fetchedContacts[0];
        setSelectedContactId(mainContact.id);
      }
    }

    // Close modal and clear search
    setIsNewEmailModalOpen(false);
    setNewEmailSearchTerm('');
    setNewEmailSearchResults([]);
    masterSearchResultsRef.current = [];
    previousSearchQueryRef.current = '';
    previousRawSearchValueRef.current = '';

    // Open chat on mobile
    if (isMobile) {
      setShowChat(true);
    }
  };

  // Filter all contacts for contact selector
  const [filteredAllContacts, setFilteredAllContacts] = useState<Contact[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    console.log(`🔄 [EmailThreadModal] useEffect for filteredAllContacts triggered, allContacts.length: ${allContacts.length}`);

    // Debug: Check allContacts for @lawoffice.org.il BEFORE filtering
    // Also check with direct string matching
    const lawOfficeInAllContacts = allContacts.filter(c => {
      const email = String(c.email || '').toLowerCase().trim();
      return shouldExcludeLawOfficeEmail(c.email) || email.includes('@lawoffice.org.il');
    });
    if (lawOfficeInAllContacts.length > 0) {
      console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found @lawoffice.org.il emails in allContacts state!', {
        count: lawOfficeInAllContacts.length,
        contacts: lawOfficeInAllContacts.map(c => ({
          name: c.name,
          email: c.email,
          emailType: typeof c.email,
          emailValue: JSON.stringify(c.email),
          id: c.id
        }))
      });
    }

    // First filter out @lawoffice.org.il emails, then apply search filter
    // Apply multiple filters to be absolutely sure
    let contactsWithoutLawOffice = allContacts.filter(contact => !shouldExcludeLawOfficeEmail(contact.email));
    contactsWithoutLawOffice = contactsWithoutLawOffice.filter(contact => {
      const email = String(contact.email || '').toLowerCase().trim();
      return !email.includes('@lawoffice.org.il') && !email.endsWith('@lawoffice.org.il');
    });

    // Debug: Check if any @lawoffice.org.il emails remain
    const remainingLawOffice = contactsWithoutLawOffice.filter(c => shouldExcludeLawOfficeEmail(c.email));
    if (remainingLawOffice.length > 0) {
      console.error('❌ [EmailThreadModal] CRITICAL ERROR: Found @lawoffice.org.il emails in contactsWithoutLawOffice:', remainingLawOffice);
      // Remove them
      contactsWithoutLawOffice = contactsWithoutLawOffice.filter(c => !shouldExcludeLawOfficeEmail(c.email));
    }

    if (!searchAllContacts.trim()) {
      // Final safety check before setting state - triple filter
      let finalFiltered = contactsWithoutLawOffice.filter(c => !shouldExcludeLawOfficeEmail(c.email));
      finalFiltered = finalFiltered.filter(c => {
        const email = String(c.email || '').toLowerCase().trim();
        return !email.includes('@lawoffice.org.il');
      });

      if (finalFiltered.length !== contactsWithoutLawOffice.length) {
        console.error(`❌ [EmailThreadModal] CRITICAL: Had to filter ${contactsWithoutLawOffice.length - finalFiltered.length} more @lawoffice.org.il contacts in useEffect!`);
      }

      console.log(`✅ [EmailThreadModal] Setting filteredAllContacts with ${finalFiltered.length} contacts (no search)`);
      setFilteredAllContacts(finalFiltered);
    } else {
      let filtered = contactsWithoutLawOffice.filter(contact => {
        // Additional safety check in search
        if (shouldExcludeLawOfficeEmail(contact.email)) {
          console.error('🔍 [EmailThreadModal] CRITICAL: Filtering out @lawoffice.org.il in search:', contact.name, contact.email);
          return false;
        }
        const email = String(contact.email || '').toLowerCase().trim();
        if (email.includes('@lawoffice.org.il')) {
          console.error('🔍 [EmailThreadModal] CRITICAL: Filtering out @lawoffice.org.il in search (direct check):', contact.name, contact.email);
          return false;
        }
        return contact.name?.toLowerCase().includes(searchAllContacts.toLowerCase()) ||
          contact.email?.toLowerCase().includes(searchAllContacts.toLowerCase()) ||
          contact.lead_number?.toLowerCase().includes(searchAllContacts.toLowerCase());
      });

      // Final safety check before setting state - triple filter
      let finalFiltered = filtered.filter(c => !shouldExcludeLawOfficeEmail(c.email));
      finalFiltered = finalFiltered.filter(c => {
        const email = String(c.email || '').toLowerCase().trim();
        return !email.includes('@lawoffice.org.il');
      });

      if (finalFiltered.length !== filtered.length) {
        console.error(`❌ [EmailThreadModal] CRITICAL: Had to filter ${filtered.length - finalFiltered.length} more @lawoffice.org.il contacts in search!`);
      }

      console.log(`✅ [EmailThreadModal] Setting filteredAllContacts with ${finalFiltered.length} contacts (with search: "${searchAllContacts}")`);
      setFilteredAllContacts(finalFiltered);
    }
  }, [isOpen, searchAllContacts, allContacts]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // For non-superusers, only count unread messages from "My Contacts" (contacts that match user roles)
    // The contacts array is already filtered at the database level when showMyContactsOnly is true
    // For superusers, count all unread messages from all contacts
    let contactsToCount = contacts;

    // If user is not a superuser, ensure we only count contacts from "My Contacts"
    // (This should already be filtered, but we verify for safety)
    if (isSuperuser === false && showMyContactsOnly) {
      // Contacts are already filtered, so we can use them directly
      contactsToCount = contacts;
    } else if (isSuperuser === true) {
      // Superusers see all contacts, so count all
      contactsToCount = contacts;
    }

    const totalUnread = contactsToCount.reduce((sum, contact) => sum + (contact.unread_count || 0), 0);
    window.dispatchEvent(new CustomEvent('email:unread-count', { detail: { count: totalUnread } }));
  }, [contacts, isSuperuser, showMyContactsOnly]);

  // If propSelectedContact is provided, use it directly
  useEffect(() => {
    if (propSelectedContact) {
      setSelectedContactId(propSelectedContact.contact.id);
      setLeadContacts([propSelectedContact.contact]);
      // Create a Contact object from ContactInfo for selectedContact state
      const contactObj: Contact = {
        id: propSelectedContact.contact.id,
        name: propSelectedContact.contact.name,
        email: propSelectedContact.contact.email || '',
        lead_number: propSelectedContact.leadType === 'legacy'
          ? String(propSelectedContact.leadId)
          : (typeof propSelectedContact.leadId === 'string' ? propSelectedContact.leadId : String(propSelectedContact.leadId)),
        lead_type: propSelectedContact.leadType,
        client_uuid: propSelectedContact.leadType === 'new' ? String(propSelectedContact.leadId) : null,
        created_at: new Date().toISOString(), // Required field, using current date as fallback
      };
      setSelectedContact(contactObj);
    }
  }, [propSelectedContact]);

  // Fetch contacts for the selected lead (only if no propSelectedContact)
  // This useEffect is now mainly for initial setup - handleContactSelect handles contact switching
  useEffect(() => {
    if (propSelectedContact) return; // Skip if we have a prop contact

    const fetchContactsForLead = async () => {
      if (!selectedContact) {
        setLeadContacts([]);
        // Don't clear selectedContactId here - it might be set by handleContactSelect
        return;
      }

      const isLegacyLead = selectedContact.lead_type === 'legacy' || selectedContact.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof selectedContact.id === 'string' ? selectedContact.id.replace('legacy_', '') : String(selectedContact.id))
        : (selectedContact.client_uuid || selectedContact.id);

      const contacts = await fetchLeadContacts(leadId, isLegacyLead);
      setLeadContacts(contacts);

      // Only set selectedContactId if it's not already set or if the current one is not in the contacts list
      // This preserves the contact selection when coming from "New Email" modal or handleContactSelect
      if (contacts.length > 0) {
        // Skip if we're manually setting the contact ID (from New Email modal or handleContactSelect)
        if (isManuallySettingContactIdRef.current) {
          isManuallySettingContactIdRef.current = false; // Reset the flag
          return; // Don't override the manually set contact ID
        }

        const currentContactId = selectedContactId;
        const isCurrentContactValid = currentContactId && contacts.some(c => c.id === currentContactId);

        if (!isCurrentContactValid) {
          // Current contact ID is not valid, select the main contact or first one
          const mainContact = contacts.find(c => c.isMain) || contacts[0];
          setSelectedContactId(mainContact.id);
        }
        // If currentContactId is valid, keep it (don't override)
      }
    };

    if (selectedContact) {
      fetchContactsForLead();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedContact, propSelectedContact]);

  // Fetch email thread for selected contact
  const hydrateEmailThreadBodies = useCallback(
    async (messages: EmailMessage[]) => {
      if (!messages || messages.length === 0) return;
      if (!userId) return;

      const requiresHydration = messages.filter(message => {
        const body = (message.body_html || '').trim();
        const preview = (message.body_preview || '').trim();
        if (!body && !preview) return true;
        const normalised = (body || preview).replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/g, ' ').trim();
        return normalised.length < 8 || normalised === message.subject;
      });

      if (requiresHydration.length === 0) return;

      const updates: Record<string, { html: string; preview: string; attachments?: any[] }> = {};

      await Promise.all(
        requiresHydration.map(async message => {
          if (!message.id) return;
          try {
            const { body: rawContent, attachments } = await fetchEmailBodyFromBackend(userId, message.id);
            if (!rawContent || typeof rawContent !== 'string') return;

            // Filter problematic images before processing
            const filteredContent = filterProblematicImages(rawContent);

            // Extract body and ensure line breaks are preserved
            let cleanedHtml = sanitizeEmailHtml(extractHtmlBody(filteredContent));

            // Ensure line breaks are preserved (convert \n to <br> if needed)
            if (cleanedHtml && !cleanedHtml.includes('<br>')) {
              cleanedHtml = cleanedHtml.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '<br>');
            }

            // Apply auto text direction (only if not already wrapped)
            if (cleanedHtml && !cleanedHtml.includes('dir=')) {
              cleanedHtml = `<div dir="auto" style="font-family: 'Segoe UI', Arial, 'Helvetica Neue', sans-serif;">${cleanedHtml}</div>`;
              cleanedHtml = sanitizeEmailHtml(cleanedHtml);
            }

            const previewHtml = cleanedHtml && cleanedHtml.trim() ? cleanedHtml : convertBodyToHtml(filteredContent);

            updates[message.id] = {
              html: cleanedHtml,
              preview: previewHtml,
              attachments: Array.isArray(attachments) ? attachments : undefined,
            };

            const patch: Record<string, unknown> = { body_html: rawContent, body_preview: rawContent };
            if (Array.isArray(attachments) && attachments.length > 0) {
              patch.attachments = attachments;
            }
            await supabase.from('emails').update(patch).eq('message_id', message.id);
          } catch (err) {
            console.warn('Failed to hydrate email body from backend', err);
          }
        })
      );

      if (Object.keys(updates).length > 0) {
        setEmailThread(prev =>
          prev.map(email => {
            const update = updates[email.id];
            if (!update) return email;
            return {
              ...email,
              body_html: update.html,
              body_preview: update.preview,
              ...(update.attachments && update.attachments.length > 0 ? { attachments: update.attachments } : {}),
            };
          })
        );
      }
    },
    [userId]
  );

  // Hydrate body when the reading-pane selection changes
  useEffect(() => {
    if (!selectedThreadEmailId) return;
    const msg = emailThread.find((m) => String(m.id) === String(selectedThreadEmailId));
    if (msg) void hydrateEmailThreadBodies([msg]);
    // Only re-run on selection change; hydrate itself no-ops when body already present
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedThreadEmailId, hydrateEmailThreadBodies]);

  const fetchEmailThread = useCallback(async () => {
    if (!selectedContact) {
      currentLoadingContactIdRef.current = null;
      isFetchingRef.current = false;
      setEmailThread([]);
      setIsLoading(false);
      return;
    }

    // Prevent duplicate fetches
    if (isFetchingRef.current) {
      console.log(`⏭️ Skipping duplicate fetch for contact: ${selectedContact.name} (ID: ${selectedContact.id})`);
      return;
    }

    // Track which contact we're loading for
    const loadingContactId = selectedContact.id;
    const loadingContactIdKey = `${loadingContactId}-${selectedContactId}`;
    currentLoadingContactIdRef.current = loadingContactId;
    isFetchingRef.current = true;

    console.log(`🔄 Fetching email thread for contact: ${selectedContact.name} (ID: ${selectedContact.id}), contactId: ${selectedContactId}`);

    const cacheKey = `thread:${selectedContact.id}:${selectedContactId || 'null'}`;
    const cached = readEmailSidepanelCache<EmailMessage[]>(cacheKey);
    if (cached && cached.length > 0) {
      setEmailThread(cached);
      setIsLoading(false);
    } else {
      // Clear thread immediately to prevent showing old emails
      setEmailThread([]);
      setIsLoading(true);
    }

    try {
      const isLegacyContact =
        selectedContact.lead_type === 'legacy' ||
        selectedContact.id.toString().startsWith('legacy_');

      const clientUuid = selectedContact.client_uuid
        ?? selectedContact.idstring
        ?? (typeof selectedContact.id === 'string' && selectedContact.id.includes('-') ? selectedContact.id : null);

      let legacyId: number | null = null;
      if (isLegacyContact) {
        const derivedFromLeadNumber = Number((selectedContact.lead_number || '').replace(/[^0-9]/g, ''));
        if (!Number.isNaN(derivedFromLeadNumber) && derivedFromLeadNumber > 0) {
          legacyId = derivedFromLeadNumber;
        } else {
          const derivedFromId = Number(selectedContact.id.toString().replace(/[^0-9]/g, ''));
          if (!Number.isNaN(derivedFromId) && derivedFromId > 0) {
            legacyId = derivedFromId;
          }
        }
      }

      // Get contact_id if we have a selected contact from the contact selector
      // Use selectedContactId if available, otherwise try to find it from leadContacts
      let contactId = selectedContactId || (propSelectedContact?.contact.id ?? null);

      // If we don't have a contactId but we have leadContacts, try to find the matching contact
      if (!contactId && leadContacts.length > 0) {
        const matchingContact = leadContacts.find(c =>
          (c.email && selectedContact.email && c.email === selectedContact.email) ||
          (c.phone && selectedContact.phone && c.phone === selectedContact.phone) ||
          (c.mobile && selectedContact.phone && c.mobile === selectedContact.phone) ||
          (c.name && selectedContact.name && c.name === selectedContact.name)
        );
        if (matchingContact) {
          contactId = matchingContact.id;
          console.log(`📧 Found matching contact in leadContacts: ${matchingContact.name} (ID: ${contactId})`);
        }
      }

      const contactEmail = sanitizeEmailForFilter(normalizeEmailForFilter(selectedContact.email));

      const addressEmails = collectClientEmails(selectedContact);
      if (contactEmail && !addressEmails.includes(contactEmail)) {
        addressEmails.push(contactEmail);
      }
      leadContacts.forEach((c) => {
        const n = normalizeEmailForFilterShared(c.email);
        if (n && !addressEmails.includes(n)) {
          addressEmails.push(n);
        }
      });

      const emailFilters = buildEmailFilterClauses({
        clientId: clientUuid,
        legacyId,
        emails: addressEmails,
      });

      if (!clientUuid && legacyId == null && emailFilters.length === 0) {
        console.warn('📧 No valid identifiers for email fetch', {
          selectedContact,
          clientUuid,
          legacyId,
          contactId,
          contactEmail,
        });
        setEmailThread([]);
        setIsLoading(false);
        return;
      }

      console.log('📧 Fetching email thread via indexed lead lookup', {
        clientUuid,
        legacyId,
        contactId,
        contactEmail: contactEmail || null,
      });

      let { data, error } = await fetchLeadEmailsForTimeline(supabase, {
        isLegacyLead: isLegacyContact,
        legacyId,
        clientId: clientUuid,
        emailFilters,
        limit: EMAIL_THREAD_FETCH_LIMIT,
        select: EMAIL_THREAD_MODAL_SELECT,
        matchByAddress: addressEmails.length > 0,
      });

      if (error) {
        console.error('📧 Error querying emails:', error);
        throw error;
      }

      if (data?.length) {
        data = [...data].sort(
          (a, b) => new Date(a.sent_at).getTime() - new Date(b.sent_at).getTime(),
        );
      }

      // Filter results in memory to ensure proper matching
      // Include emails that match by:
      // 1. client_id/legacy_id match (required)
      // 2. AND (contact_id match OR email address match OR no contact_id)
      if (!error && data && data.length > 0) {
        const normalizedContactEmail = contactEmail ? contactEmail.toLowerCase() : null;
        const normalizedSenderEmail = selectedContact.email ? normalizeEmailForFilter(selectedContact.email).toLowerCase() : null;

        data = data.filter((email: any) => {
          // First, must match by client_id or legacy_id
          const clientIdMatch = clientUuid && email.client_id === clientUuid;
          const legacyIdMatch = legacyId !== null && email.legacy_id === legacyId;

          if (!clientIdMatch && !legacyIdMatch) {
            return false; // Must match main identifier
          }

          // If we have a contactId, prefer emails with matching contact_id
          if (contactId && email.contact_id === contactId) {
            return true;
          }

          // If email has no contact_id, include it if email address matches
          if (!email.contact_id || email.contact_id === null) {
            if (normalizedContactEmail) {
              const recipientMatch = email.recipient_list &&
                email.recipient_list.toLowerCase().includes(normalizedContactEmail);
              const senderMatch = email.sender_email &&
                normalizeEmailForFilter(email.sender_email).toLowerCase() === normalizedContactEmail;
              if (recipientMatch || senderMatch) {
                return true;
              }
            }
            // If no contact_id and no email match, still include for main contact view
            // This ensures emails sent without contact_id still appear
            return true;
          }

          // If email has a different contact_id, only include if it matches the main contact email
          if (normalizedContactEmail) {
            const recipientMatch = email.recipient_list &&
              email.recipient_list.toLowerCase().includes(normalizedContactEmail);
            const senderMatch = email.sender_email &&
              normalizeEmailForFilter(email.sender_email).toLowerCase() === normalizedContactEmail;
            return recipientMatch || senderMatch;
          }

          return false;
        });

        console.log(`📧 Filtered to ${data.length} emails after in-memory filtering`);
      }

      if (error) throw error;

      console.log(`📧 Found ${data?.length || 0} emails for contact ${selectedContact.name} (ID: ${selectedContact.id})`);
      if (data && data.length > 0) {
        console.log('📧 Sample email:', {
          id: data[0].id,
          subject: data[0].subject,
          sender: data[0].sender_email,
          direction: data[0].direction,
          date: data[0].sent_at
        });
      } else {
        console.log('📧 No emails found for this contact');
      }

      // Build employee email-to-name mapping once for all emails
      const employeeEmailMap = await buildEmployeeEmailToNameMap();

      const formattedThread: EmailMessage[] = (data || []).map((row: any) => {
        let rawHtml = typeof row.body_html === 'string' ? row.body_html : null;
        let rawPreview = typeof row.body_preview === 'string' ? row.body_preview : null;

        // Filter out problematic images BEFORE processing to prevent CORS errors
        if (rawHtml) {
          rawHtml = filterProblematicImages(rawHtml);
        }
        if (rawPreview) {
          rawPreview = filterProblematicImages(rawPreview);
        }

        // Preserve original Outlook HTML as much as possible
        // Only extract body if it's wrapped in <body> tags, but preserve all formatting
        let cleanedHtml = null;
        if (rawHtml) {
          const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
          if (bodyMatch) {
            // Extract body content but preserve the inner HTML structure
            cleanedHtml = bodyMatch[1];
          } else {
            // No body tags, use as-is
            cleanedHtml = rawHtml;
          }
        }

        const cleanedPreview = rawPreview ? extractHtmlBody(rawPreview) : null;

        // Ensure line breaks are preserved in cleaned HTML
        if (cleanedHtml) {
          // Convert newlines to <br> if not already present
          if (!cleanedHtml.includes('<br>') && !cleanedHtml.includes('<br/>') && !cleanedHtml.includes('<br />')) {
            cleanedHtml = cleanedHtml.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '<br>');
          }

          // Apply auto text direction (only if not already wrapped)
          if (!cleanedHtml.includes('dir=')) {
            cleanedHtml = `<div dir="auto" style="font-family: 'Segoe UI', Arial, 'Helvetica Neue', sans-serif;">${cleanedHtml}</div>`;
          }
        }

        const fallbackText = cleanedPreview || cleanedHtml || row.subject || '';
        let resolvedHtml = cleanedHtml;
        if (!resolvedHtml && fallbackText) {
          resolvedHtml = convertBodyToHtml(fallbackText);
        }

        // Sanitize but preserve Outlook's direction and style attributes
        const sanitizedHtml = resolvedHtml ? sanitizeEmailHtml(resolvedHtml) : null;

        // For preview, ensure line breaks and RTL
        let sanitizedPreview = cleanedPreview ? sanitizeEmailHtml(cleanedPreview) : null;
        if (!sanitizedPreview) {
          sanitizedPreview = sanitizedHtml;
        }
        if (!sanitizedPreview && fallbackText) {
          sanitizedPreview = sanitizeEmailHtml(convertBodyToHtml(fallbackText));
        }

        // Parse attachments from JSONB - it might be a string or already an array
        let parsedAttachments: any[] = [];
        if (row.attachments) {
          try {
            // If it's a string, parse it
            if (typeof row.attachments === 'string') {
              parsedAttachments = JSON.parse(row.attachments);
            }
            // If it's already an array, use it directly
            else if (Array.isArray(row.attachments)) {
              parsedAttachments = row.attachments;
            }
            // If it's an object with a value property (Graph API format), extract the array
            else if (row.attachments.value && Array.isArray(row.attachments.value)) {
              parsedAttachments = row.attachments.value;
            }
            // If it's a single object, wrap it in an array
            else if (typeof row.attachments === 'object') {
              parsedAttachments = [row.attachments];
            }
          } catch (e) {
            console.error('Error parsing attachments:', e, row.attachments);
            parsedAttachments = [];
          }
        }

        // Filter out inline attachments that shouldn't be displayed as separate attachments
        parsedAttachments = parsedAttachments.filter((att: any) => {
          // Only show non-inline attachments or if isInline is false/undefined
          return att && !att.isInline && att.name;
        });

        // Debug log for attachments
        if (parsedAttachments.length > 0) {
          console.log(`📎 Parsed ${parsedAttachments.length} attachments for email ${row.id}:`, parsedAttachments.map((a: any) => ({ name: a.name, size: a.size, hasId: !!a.id, hasContentBytes: !!a.contentBytes })));
        }

        // Determine if email is from team/user based on sender email domain
        // Emails from @lawoffice.org.il are ALWAYS team/user, never client
        const senderEmail = row.sender_email || '';
        const isFromOffice = isOfficeEmail(senderEmail);

        // Override direction field: if sender is from office domain, it's always outgoing (team/user)
        let correctedDirection = row.direction === 'outgoing' ? 'outgoing' : 'incoming';
        if (isFromOffice) {
          correctedDirection = 'outgoing';
        }

        // Get sender display name - use employee display_name for office emails
        let senderDisplayName = row.sender_name || 'Team';
        if (isFromOffice) {
          // For team/user emails: use employee display_name from cache if available
          senderDisplayName = employeeEmailMap.get(senderEmail.toLowerCase()) || row.sender_name || 'Team';
        }

        return {
          id: row.message_id || row.id?.toString?.() || `email_${row.id}`,
          db_id: row.id,
          subject: row.subject || 'No Subject',
          body_html: sanitizedHtml,
          body_preview: sanitizedPreview ?? null,
          sender_name: senderDisplayName,
          sender_email: senderEmail,
          recipient_list: row.recipient_list || '',
          sent_at: row.sent_at,
          direction: correctedDirection,
          attachments: parsedAttachments,
          // Store employee display_name if from office domain for use in display
          sender_display_name: isFromOffice ? senderDisplayName : undefined
        } as EmailMessage & { sender_display_name?: string };
      });

      // Only set emails if this is still the contact we're loading for
      if (currentLoadingContactIdRef.current === loadingContactId) {
        // Deduplicate emails by message_id / content fingerprint before setting state
        const uniqueEmails = dedupeEmailsForSidepanel(formattedThread);

        setEmailThread((prev) => {
          const temps = prev.filter((email) => String(email.id).startsWith('temp_'));
          const usedTempIds = new Set<string>();
          const merged = uniqueEmails.map((row) => {
            const existing = prev.find(
              (p) => String(p.id) === String(row.id) || (p as any).db_id === (row as any).db_id,
            );
            const temp = temps.find((t) => {
              if (usedTempIds.has(String(t.id))) return false;
              if ((t.subject || '') !== (row.subject || '')) return false;
              const tempTime = new Date(t.sent_at).getTime();
              const rowTime = new Date(row.sent_at).getTime();
              return Number.isFinite(tempTime) && Number.isFinite(rowTime) && Math.abs(tempTime - rowTime) < 3 * 60 * 1000;
            });
            if (temp) usedTempIds.add(String(temp.id));
            const richer = temp || existing;
            return richer ? mergeEmailBodyPreferRicher(row, richer) : row;
          });
          const leftover = temps.filter((t) => !usedTempIds.has(String(t.id)));
          return leftover.length > 0 ? [...merged, ...leftover] : merged;
        });
        writeEmailSidepanelCache(cacheKey, uniqueEmails);
        hydrateEmailThreadBodies(uniqueEmails);

        // Mark incoming emails as read when viewing the conversation
        if (databaseUserId && data && data.length > 0) {
          // Get all incoming emails that are unread from the original data
          const incomingUnreadEmails = (data || []).filter((email: any) =>
            email.direction === 'incoming' &&
            (email.is_read === null || email.is_read === false)
          );

          if (incomingUnreadEmails.length > 0) {
            const emailIds = incomingUnreadEmails.map((e: any) => e.id).filter(Boolean) as string[];

            if (emailIds.length > 0) {
              try {
                // Update emails to mark as read - use databaseUserId (users.id) not auth userId
                const { error: updateError } = await supabase
                  .from('emails')
                  .update({
                    is_read: true,
                    read_at: new Date().toISOString(),
                    read_by: databaseUserId
                  })
                  .in('id', emailIds);

                if (updateError) {
                  console.error('Error marking emails as read:', updateError);
                } else {
                  console.log(`✅ Marked ${emailIds.length} incoming emails as read`);

                  // Update unread count for the contact in the contacts list
                  setContacts(prev => prev.map(contact => {
                    if (contact.id === selectedContact.id) {
                      return { ...contact, unread_count: 0 };
                    }
                    return contact;
                  }));

                  // Refresh unread count for all contacts to update Header
                  // This will be done in the next fetch cycle
                }
              } catch (error) {
                console.error('Error marking emails as read:', error);
              }
            }
          }
        }
      } else {
        console.log(`⚠️ Skipping email thread update - contact changed during fetch`);
        setEmailThread([]);
      }
    } catch (error) {
      console.error(`❌ Error fetching email thread for ${selectedContact?.name}:`, error);
      // Only show error and clear thread if this is still the contact we're loading for
      if (currentLoadingContactIdRef.current === loadingContactId) {
        if (error && typeof error === 'object' && 'message' in error) {
          toast.error(`Failed to load emails for ${selectedContact?.name}`);
        }
        setEmailThread([]);
      }
    } finally {
      // Only clear loading state if this is still the contact we're loading for
      if (currentLoadingContactIdRef.current === loadingContactId) {
        setIsLoading(false);
        currentLoadingContactIdRef.current = null;
      }
      // Always clear fetching flag
      isFetchingRef.current = false;
      // Clear last fetched key if fetch failed or was skipped
      if (currentLoadingContactIdRef.current !== loadingContactId) {
        lastFetchedKeyRef.current = null;
      }
    }
  }, [selectedContact?.id, selectedContactId, leadContacts.length, hydrateEmailThreadBodies, propSelectedContact?.leadId]);

  // Track last fetched key to prevent duplicate fetches
  const lastFetchedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedContact) {
      lastFetchedKeyRef.current = null;
      isSettingUpContactRef.current = false;
      setSetupComplete(false);
      return;
    }

    // If we're still setting up the contact (finding the contactId), don't fetch yet
    if (isSettingUpContactRef.current) {
      console.log(`⏸️ Waiting for contact setup to complete before fetching...`);
      return;
    }

    // Create a unique key for this fetch request
    const fetchKey = `${selectedContact.id}-${selectedContactId || 'null'}`;

    // Skip if we're already fetching the same contact/contactId combination
    if (isFetchingRef.current || lastFetchedKeyRef.current === fetchKey) {
      console.log(`⏭️ Skipping duplicate fetch: ${fetchKey}, isFetching: ${isFetchingRef.current}, lastKey: ${lastFetchedKeyRef.current}`);
      return;
    }

    // Mark this as the last fetched key BEFORE fetching to prevent race conditions
    lastFetchedKeyRef.current = fetchKey;
    console.log(`🔄 Triggering fetch for key: ${fetchKey} (contact: ${selectedContact.name}, contactId: ${selectedContactId || 'null'})`);

    // Fetch emails when selectedContact, selectedContactId, or setupComplete changes
    fetchEmailThread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedContact?.id, selectedContactId, setupComplete]); // Added setupComplete to trigger when setup is done

  // Live updates for the open thread sidepanel
  useEffect(() => {
    if (!selectedContact?.id) return;
    const cacheKey = `thread:${selectedContact.id}:${selectedContactId || 'null'}`;
    const filter =
      selectedContactId != null
        ? `contact_id=eq.${selectedContactId}`
        : typeof selectedContact.id === 'string' && selectedContact.id.includes('-')
          ? `client_id=eq.${selectedContact.id}`
          : undefined;
    return subscribeEmailSidepanel(supabase, {
      channelName: `email-thread-${cacheKey}`,
      filter,
      onChange: () => {
        lastFetchedKeyRef.current = '';
        void fetchEmailThread();
      },
    });
  }, [selectedContact?.id, selectedContactId, fetchEmailThread]);

  const runMailboxSync = useCallback(async () => {
    if (!userId) {
      toast.error('Please sign in to sync emails.');
      return;
    }
    if (!mailboxStatus.connected) {
      toast.error('Mailbox not connected. Please connect it from the Interactions tab.');
      return;
    }

    try {
      await triggerMailboxSync(userId);
      await refreshMailboxStatus();
      await fetchEmailThread();
    } catch (error) {
      console.error('Mailbox sync failed:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to sync emails.');
    }
  }, [userId, mailboxStatus.connected, refreshMailboxStatus, fetchEmailThread]);


  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [emailThread]);

  // Handle image loading errors in email content (CORS-blocked images from external domains)
  useEffect(() => {
    if (!isOpen || emailThread.length === 0) return;

    // Small delay to ensure DOM is updated after emailThread changes
    const timeoutId = setTimeout(() => {
      const emailContentDivs = document.querySelectorAll('.email-content');
      emailContentDivs.forEach(div => {
        const images = div.querySelectorAll('img');
        images.forEach((img: HTMLImageElement) => {
          // Remove existing error handlers to avoid duplicates
          const existingHandler = (img as any).__errorHandler;
          if (existingHandler) {
            img.removeEventListener('error', existingHandler);
          }

          // Check if image is already in an error state (failed to load)
          if (img.complete && img.naturalHeight === 0) {
            // Image already failed to load
            img.style.display = 'none';
            img.setAttribute('data-load-error', 'true');
            return;
          }

          // Check for known problematic URLs (Google Drive, etc.) and hide them preemptively
          const src = img.src || img.getAttribute('src') || '';
          if (src && (
            src.includes('lh7-rt.googleusercontent.com') ||
            src.includes('googleusercontent.com/docsz') ||
            src.includes('google-drive') ||
            src.includes('drive.google.com')
          )) {
            // Pre-emptively hide known problematic external images
            img.style.display = 'none';
            img.setAttribute('data-load-error', 'true');
            return;
          }

          // Add error handler to hide images that fail to load (CORS issues)
          const errorHandler = () => {
            // Hide the image instead of showing broken image icon
            img.style.display = 'none';
            img.setAttribute('data-load-error', 'true');
          };

          img.addEventListener('error', errorHandler);
          // Store reference to handler for cleanup
          (img as any).__errorHandler = errorHandler;
        });
      });
    }, 100);

    return () => {
      clearTimeout(timeoutId);
      // Cleanup: remove error handlers
      const emailContentDivs = document.querySelectorAll('.email-content');
      emailContentDivs.forEach(div => {
        const images = div.querySelectorAll('img');
        images.forEach(img => {
          const handler = (img as any).__errorHandler;
          if (handler) {
            img.removeEventListener('error', handler);
            delete (img as any).__errorHandler;
          }
        });
      });
    };
  }, [isOpen, emailThread]);

  const handleContactSelect = async (contact: Contact) => {
    console.log(`👤 Selecting contact: ${contact.name} (ID: ${contact.id})`);

    // Set flag to prevent fetches while we're setting up the contact
    isSettingUpContactRef.current = true;
    setSetupComplete(false); // Reset setup completion state
    console.log(`🔄 Setup flag set to true for contact: ${contact.name}`);

    // Clear previous contact's data immediately and set loading state FIRST
    // Set the current loading contact ID to prevent showing old emails
    currentLoadingContactIdRef.current = contact.id;
    setEmailThread([]);
    setIsLoading(true);
    // Clear selectedContactId FIRST to prevent fetching with old contactId
    setSelectedContactId(null);
    // Clear the last fetched key so we can fetch for the new contact
    lastFetchedKeyRef.current = null;
    // Set selected contact AFTER clearing thread, loading, and contactId
    setSelectedContact(contact);
    console.log(`✅ Contact state cleared and set for: ${contact.name}`);
    setShowCompose(false);
    setNewMessage('');
    setNewMessageIsRTL(false);
    setAiDraftActive(false);

    // Set default subject format: Lead number - client name - Category
    const category = contact.topic || 'General';
    setSubject(`${contact.lead_number} - ${contact.name} - ${category}`);
    setAttachments([]);
    const initialRecipients = normaliseAddressList(contact.email);
    setToRecipients(initialRecipients.length > 0 ? initialRecipients : []);
    setCcRecipients([]);
    setToInput('');
    setCcInput('');
    setRecipientError(null);
    setSelectedTemplateId(null);
    setTemplateSearch('');
    setTemplateLanguageFilter(null);
    setTemplatePlacementFilter(null);
    setShowLinkForm(false);
    setLinkLabel('');
    setLinkUrl('');

    // Fetch contacts for this lead and find the matching contact to set selectedContactId
    // Set a safety timeout to always clear the setup flag even if something goes wrong
    const safetyTimeout = setTimeout(() => {
      if (isSettingUpContactRef.current) {
        console.error('⚠️ Safety timeout: Contact setup taking too long, forcing clear of setup flag');
        isSettingUpContactRef.current = false;
        lastFetchedKeyRef.current = null;
      }
    }, 15000); // 15 second safety timeout

    try {
      const isLegacyLead = contact.lead_type === 'legacy' || contact.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof contact.id === 'string' ? contact.id.replace('legacy_', '') : String(contact.id))
        : (contact.client_uuid || contact.id);

      console.log(`🔍 Fetching contacts for lead: ${leadId}, isLegacy: ${isLegacyLead}`);

      // Add a timeout to prevent hanging forever
      const contactsPromise = fetchLeadContacts(leadId, isLegacyLead);
      const timeoutPromise = new Promise<any>((_, reject) =>
        setTimeout(() => reject(new Error('Contact fetch timeout after 10 seconds')), 10000)
      );

      const fetchedContacts = await Promise.race([contactsPromise, timeoutPromise]);
      clearTimeout(safetyTimeout); // Clear safety timeout if we succeed
      console.log(`📋 Fetched ${fetchedContacts?.length || 0} contacts for lead`);
      setLeadContacts(fetchedContacts || []);

      // Find the matching contact from the fetched contacts
      const matchingContact = fetchedContacts.find((c: any) =>
        (c.email && contact.email && c.email === contact.email) ||
        (c.phone && contact.phone && c.phone === contact.phone) ||
        (c.mobile && contact.phone && c.mobile === contact.phone) ||
        (c.name && contact.name && c.name === contact.name)
      );

      let finalContactId: number | null = null;

      if (matchingContact) {
        console.log(`✅ Found matching contact: ${matchingContact.name} (ID: ${matchingContact.id})`);
        finalContactId = matchingContact.id;
      } else if (fetchedContacts.length > 0) {
        // Fallback to main contact if no match found
        const mainContact = fetchedContacts.find((c: any) => c.isMain) || fetchedContacts[0];
        console.log(`⚠️ No exact match, using main contact: ${mainContact.name} (ID: ${mainContact.id})`);
        finalContactId = mainContact.id;
      } else {
        // No contacts found, keep it as null and fetch all emails for this lead
        console.log(`⚠️ No contacts found for lead, will fetch all emails for this lead`);
        finalContactId = null;
      }

      // Set the contactId if we found one
      if (finalContactId !== null) {
        isManuallySettingContactIdRef.current = true;
        setSelectedContactId(finalContactId);
      } else {
        setSelectedContactId(null);
      }

      // Always clear the setup flag - we're ready to fetch now (even if contactId is null)
      console.log(`✅ Contact setup complete, selectedContactId: ${finalContactId || 'null'}`);

      // Clear all fetching flags and keys to allow fresh fetch BEFORE clearing setup flag
      isFetchingRef.current = false;
      lastFetchedKeyRef.current = null;

      // Clear setup flag LAST - this will allow the useEffect to trigger
      isSettingUpContactRef.current = false;
      clearTimeout(safetyTimeout); // Make sure to clear safety timeout

      // Set setup complete state to trigger useEffect
      setSetupComplete(true);

      // The useEffect will automatically trigger now that:
      // 1. isSettingUpContactRef.current is false
      // 2. selectedContact is set
      // 3. selectedContactId is set (or null)
      // 4. All fetching flags are cleared
      // 5. setupComplete state changed (triggers re-render)
      console.log(`✅ Setup complete, useEffect should trigger fetch automatically`);
    } catch (error) {
      console.error('❌ Error fetching contacts for selected contact:', error);
      clearTimeout(safetyTimeout); // Clear safety timeout on error
      // On error, clear everything and allow fetch with null contactId
      setSelectedContactId(null);

      // Clear all fetching flags and keys BEFORE clearing setup flag
      isFetchingRef.current = false;
      lastFetchedKeyRef.current = null;

      // CRITICAL: Always clear the setup flag even on error so we can still try to fetch
      isSettingUpContactRef.current = false;
      setSetupComplete(true); // Trigger useEffect even on error
      console.log(`⚠️ Setup flag cleared after error, useEffect will attempt to fetch emails`);

      // The useEffect will automatically trigger now that the setup flag is cleared
    }

    if (isMobile) {
      setShowChat(true);
    }
  };

  const handleContactSelectForNewEmail = (contact: Contact) => {
    console.log(`📧 Selecting contact for new email: ${contact.name} (ID: ${contact.id})`);

    // Set the selected contact
    setSelectedContact(contact);

    // Set default subject format: Lead number - client name - Category
    const category = contact.topic || 'General';
    setSubject(`${contact.lead_number} - ${contact.name} - ${category}`);

    // Clear compose form
    setComposeReplyTarget(null);
    setNewMessage('');
    setNewMessageIsRTL(false);
    setAiDraftActive(false);
    setAttachments([]);
    const initialRecipients = normaliseAddressList(contact.email);
    setToRecipients(initialRecipients.length > 0 ? initialRecipients : []);
    setCcRecipients([]);
    setToInput('');
    setCcInput('');
    setRecipientError(null);
    setSelectedTemplateId(null);
    setTemplateSearch('');
    setTemplateLanguageFilter(null);
    setTemplatePlacementFilter(null);
    setShowLinkForm(false);
    setLinkLabel('');
    setLinkUrl('');

    // Close contact selector and open compose
    setShowContactSelector(false);
    setShowCompose(true);

    if (isMobile) {
      setShowChat(true);
    }
  };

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
    const encoded = [];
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

  // Handle AI suggestions
  const handleAISuggestions = async (options?: { redo?: boolean }) => {
    if (!selectedContact || isLoadingAI) return;

    const previousDraft = newMessage.trim();
    const createNew = Boolean(options?.redo) || !previousDraft;
    if (options?.redo) {
      cancelComposeAiTypewrite();
      setNewMessage('');
      setAiDraftActive(false);
    }
    setIsLoadingAI(true);
    if (!createNew) setShowAISuggestions(true);

    try {
      const requestType = createNew ? 'suggest' : 'improve';

      const result = await fetchAiMessageSuggestion({
        currentMessage: previousDraft,
        conversationHistory: emailThread.map(msg => ({
          id: msg.id,
          direction: msg.direction === 'outgoing' ? 'out' : 'in',
          message: msg.body_preview || msg.body_html || '',
          sent_at: msg.sent_at,
          sender_name: msg.sender_name || msg.sender_email
        })),
        clientName: selectedContact.name,
        requestType
      });

      if (result.success) {
        // Get the single suggestion and clean it
        const suggestion = formatPlainEmailParagraphs(result.suggestion.trim());
        if (createNew && isUsableAiDraft(suggestion)) {
          setShowAISuggestions(false);
          setAiSuggestions([]);
          typewriteComposeAi(suggestion, {
            from: '',
            onActiveChange: setComposeAiTypewriting,
            onDone: () => setAiDraftActive(true),
          });
        } else {
          setAiSuggestions([suggestion]);
        }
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
    setNewMessage(formatPlainEmailParagraphs(suggestion));
    setShowAISuggestions(false);
    setAiSuggestions([]);
  };

  useEffect(() => {
    if (showCompose) return;
    setAiChatOpen(false);
    setAiChatMessages([]);
    setAiChatRemarks('');
    setAiChatThinking(null);
    setEmailAiScopeSelection(null);
    setEmailAiSelectionPinOffer(null);
    setEmailQualityProof(null);
    setEmailQualityChecking(false);
  }, [showCompose]);

  const clearEmailAiSelectionScope = useCallback(() => {
    setEmailAiScopeSelection(null);
    setEmailAiSelectionPinOffer(null);
  }, []);

  const readTextareaSelectionForPin = useCallback(() => {
    const el = composeTextareaRef.current;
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
      const el = composeTextareaRef.current;
      const width = 148;
      if (el) {
        const rect = el.getBoundingClientRect();
        const left = Math.min(
          window.innerWidth - width - 12,
          Math.max(12, rect.left + Math.min(rect.width / 2, 160) - width / 2),
        );
        const top = Math.max(12, rect.top + 12);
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
    if (!showCompose) return;
    const el = composeTextareaRef.current;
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
  }, [showCompose, newMessage, readTextareaSelectionForPin, placeEmailAiSelectionPinOffer]);

  useEffect(() => {
    if (!showCompose) return;
    const plain = String(newMessage || '').trim();
    if (!plain || composeAiTypewriting || aiChatApplying) return;
    const seq = ++emailQualityRequestRef.current;
    setEmailQualityChecking(true);
    const timer = window.setTimeout(() => {
      void checkEmailWritingQuality(plain)
        .then((proof) => {
          if (seq !== emailQualityRequestRef.current) return;
          setEmailQualityProof(proof);
        })
        .catch(() => {
          if (seq !== emailQualityRequestRef.current) return;
          setEmailQualityProof(null);
        })
        .finally(() => {
          if (seq === emailQualityRequestRef.current) setEmailQualityChecking(false);
        });
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [showCompose, newMessage, composeAiTypewriting, aiChatApplying]);

  const handleApplyEmailAiChat = async (remarksOverride?: string) => {
    const rawRemarks = (remarksOverride ?? aiChatRemarks).trim();
    if (!rawRemarks || aiChatApplying) return;
    const scopedText = emailAiScopeSelection?.text?.trim() || '';
    const remarks = scopedText
      ? scopeEmailAiRemarksToSelection(rawRemarks, scopedText)
      : rawRemarks;
    const lead = resolveLeadIdForComposeAi(selectedContact);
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
        clientName: selectedContact?.name,
        leadNumber: selectedContact?.lead_number,
        category: selectedContact?.topic,
        leadId: lead?.leadId,
        isLegacy: lead?.isLegacy,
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

  const handleFixEmailWritingQuality = (policyId?: string) => {
    const items = policyId
      ? (emailQualityProof?.items || []).filter((item) => item.id === policyId)
      : (emailQualityProof?.items || []).filter((item) => !item.present);
    const prompt = emailWritingQualityFixPrompt(
      items.length ? items : emailQualityProof?.items || [],
    );
    setAiChatOpen(true);
    void handleApplyEmailAiChat(prompt);
  };

  // Handle opening contacts modal
  const handleOpenContactsModal = async () => {
    if (!selectedContact) return;

    setShowContactsModal(true);
    setLoadingContacts(true);
    setSelectedContactIds(new Set());

    try {
      const isLegacyLead = selectedContact.lead_type === 'legacy' || selectedContact.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead
        ? (typeof selectedContact.id === 'string' ? selectedContact.id.replace('legacy_', '') : String(selectedContact.id))
        : (selectedContact.client_uuid || selectedContact.id);

      const contacts = await fetchLeadContacts(leadId, isLegacyLead);

      // Filter only contacts with valid emails
      const contactsWithEmail = contacts.filter(c => c.email && c.email.trim());
      setModalLeadContacts(contactsWithEmail);
    } catch (error) {
      console.error('Error fetching lead contacts:', error);
      toast.error('Failed to load contacts');
      setModalLeadContacts([]);
    } finally {
      setLoadingContacts(false);
    }
  };

  // Toggle contact selection
  const toggleContactSelection = (contactId: number) => {
    setSelectedContactIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(contactId)) {
        newSet.delete(contactId);
      } else {
        newSet.add(contactId);
      }
      return newSet;
    });
  };

  // Add selected contacts to recipients
  const handleAddSelectedContacts = () => {
    const selectedContacts = modalLeadContacts.filter(c => selectedContactIds.has(c.id));
    const newRecipients = selectedContacts
      .map(c => c.email!)
      .filter(email => email && !toRecipients.includes(email));

    if (newRecipients.length > 0) {
      setToRecipients(prev => [...prev, ...newRecipients]);
      toast.success(`Added ${newRecipients.length} contact(s) to recipients`);
    }

    setShowContactsModal(false);
    setSelectedContactIds(new Set());
  };

  const getActiveThreadMessage = useCallback((): EmailMessage | null => {
    if (!emailThread.length) return null;
    if (selectedThreadEmailId) {
      const selected = emailThread.find((m) => String(m.id) === String(selectedThreadEmailId));
      if (selected) return selected;
    }
    return [...emailThread].sort(
      (a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime(),
    )[0] || null;
  }, [emailThread, selectedThreadEmailId]);

  const openComposeAction = useCallback(
    (mode: EmailComposeMode, message?: EmailMessage | null) => {
      if (!selectedContact) {
        toast.error('Select a contact first');
        return;
      }
      const active = message || getActiveThreadMessage();
      if (message?.id) {
        setSelectedThreadEmailId(String(message.id));
      }
      if (!active && mode !== 'forward') {
        // Allow reply with contact email when thread empty
      }
      if (!active && (mode === 'forward' || mode === 'reply_all')) {
        toast.error('Select an email first');
        return;
      }

      const draft = buildComposeDraft(active, mode, {
        userEmail,
        fallbackTo: selectedContact.email,
      });

      if (mode === 'reply' || mode === 'reply_all') {
        const graphId = graphMessageIdFromComposeSource(active);
        setComposeReplyTarget(
          graphId ? { messageId: graphId, mode: mode === 'reply_all' ? 'replyAll' : 'reply' } : null,
        );
      } else {
        setComposeReplyTarget(null);
      }

      setToRecipients(draft.to);
      setCcRecipients(draft.cc);
      setToInput('');
      setCcInput('');
      setRecipientError(null);
      setSelectedTemplateId(null);
      setTemplateSearch('');
      setShowLinkForm(false);
      setLinkLabel('');
      setLinkUrl('');
      setSubject(draft.subject || `${selectedContact.lead_number} - ${selectedContact.name}`);
      setNewMessage(draft.body);
      setNewMessageIsRTL(/[\u0590-\u05FF]/.test(draft.body));
      setComposeSideFilter('all');
      setComposeSideSearch('');
      setShowCompose(true);
    },
    [selectedContact, getActiveThreadMessage, userEmail],
  );

  const handleDeleteEmailMessage = useCallback(
    async (message?: EmailMessage | null) => {
      const active = message || getActiveThreadMessage();
      if (!active) {
        toast.error('Select an email to delete');
        return;
      }
      if (!window.confirm('Delete this email from the CRM? This cannot be undone.')) return;

      const filter = resolveEmailDeleteFilter(active as any);
      if (!filter) {
        toast.error('Could not resolve email id for delete');
        return;
      }

      try {
        let query = supabase.from('emails').delete();
        query = filter.by === 'id' ? query.eq('id', filter.value) : query.eq('message_id', filter.value);
        const { error } = await query;
        if (error) throw error;

        setEmailThread((prev) => prev.filter((m) => String(m.id) !== String(active.id)));
        if (String(selectedThreadEmailId) === String(active.id)) {
          setSelectedThreadEmailId(null);
        }
        toast.success('Email deleted');
      } catch (error) {
        console.error('Error deleting email:', error);
        toast.error(error instanceof Error ? error.message : 'Failed to delete email');
      }
    },
    [getActiveThreadMessage, selectedThreadEmailId],
  );

  const handleDeleteActiveEmail = useCallback(async () => {
    await handleDeleteEmailMessage(null);
  }, [handleDeleteEmailMessage]);

  const handleSendEmail = async () => {
    if (!selectedContact || !newMessage.trim()) {
      toast.error('Please enter a message');
      return;
    }
    if (!userId) {
      toast.error('Please sign in to send emails.');
      return;
    }
    if (!mailboxStatus.connected) {
      toast.error('Mailbox not connected. Please connect it before sending emails.');
      return;
    }

    const finalToRecipients = [...toRecipients];
    const finalCcRecipients = [...ccRecipients];

    try {
      if (toInput.trim()) {
        pushRecipient(finalToRecipients, toInput.trim());
      }
      if (ccInput.trim()) {
        pushRecipient(finalCcRecipients, ccInput.trim());
      }
    } catch (error) {
      setRecipientError((error as Error).message || 'Please enter a valid email address.');
      return;
    }

    if (finalToRecipients.length === 0) {
      const fallbackRecipients = normaliseAddressList(selectedContact.email);
      if (fallbackRecipients.length > 0) {
        finalToRecipients.push(...fallbackRecipients);
      }
    }

    if (finalToRecipients.length === 0) {
      setRecipientError('Please add at least one recipient.');
      return;
    }

    setRecipientError(null);
    if (toInput.trim()) {
      setToRecipients(finalToRecipients);
      setToInput('');
    }
    if (ccInput.trim()) {
      setCcRecipients(finalCcRecipients);
      setCcInput('');
    }

    // Take snapshots so we can send in the background without being affected
    // by immediate UI resets.
    const messageSnapshot = newMessage;
    const attachmentsSnapshot = [...attachments];
    const finalToSnapshot = [...finalToRecipients];
    const finalCcSnapshot = [...finalCcRecipients];
    const senderName = currentUserFullName || userEmail || 'Team Member';
    const derivedSubject =
      subject && subject.trim()
        ? subject.trim()
        : `${selectedContact.lead_number || selectedContact.id} - ${selectedContact.name}`;

    // Optimistic UI: append an outgoing email immediately using basic HTML conversion.
    const optimisticId = `temp_${Date.now()}`;
    const optimisticSentAt = new Date().toISOString();
    const optimisticHtmlBody = convertBodyToHtml(messageSnapshot, { markdownLinks: true });

    const optimisticMessage: EmailMessage = {
      id: optimisticId,
      subject: derivedSubject,
      body_html: optimisticHtmlBody,
      body_preview: optimisticHtmlBody,
      sender_name: senderName,
      sender_email: userEmail || '',
      recipient_list: finalToSnapshot.join(', '),
      sent_at: optimisticSentAt,
      direction: 'outgoing',
      attachments: attachmentsSnapshot.map((file) => ({
        name: file.name,
        contentType: file.type || 'application/octet-stream',
      })),
    };

    setEmailThread((prev) => [...prev, optimisticMessage]);

    // Reset compose UI immediately for a snappy experience
    setNewMessage('');
    setNewMessageIsRTL(false);
    setAiDraftActive(false);
    if (selectedContact) {
      const category = selectedContact.topic || 'General';
      setSubject(`${selectedContact.lead_number} - ${selectedContact.name} - ${category}`);
    } else {
      setSubject('');
    }
    setAttachments([]);
    setShowLinkForm(false);
    setLinkLabel('');
    setLinkUrl('');
    setShowCompose(false);

    // Fire-and-forget: actually send the email in the background.
    (async () => {
      try {
        const baseEmailContent = convertBodyToHtml(messageSnapshot, { markdownLinks: true });
        const { html: emailContentWithSignature, inlineAttachments } =
          await buildOutgoingHtmlWithSignature(baseEmailContent);
        const cleanedHtmlBody = extractHtmlBody(emailContentWithSignature);
        setEmailThread((prev) =>
          prev.map((email) =>
            email.id === optimisticId
              ? { ...email, body_html: cleanedHtmlBody, body_preview: cleanedHtmlBody }
              : email,
          ),
        );
        const backendAttachments = [
          ...(await mapAttachmentsForBackend(attachmentsSnapshot)),
          ...inlineAttachments,
        ];

        const isLegacyLead =
          selectedContact.lead_type === 'legacy' ||
          selectedContact.id.toString().startsWith('legacy_');
        const legacyId = isLegacyLead
          ? (() => {
            const numeric = parseInt(selectedContact.id.toString().replace('legacy_', ''), 10);
            return Number.isNaN(numeric) ? null : numeric;
          })()
          : null;

        // Find the contact_id from the selected contact or the first recipient
        let contactId: number | null = selectedContactId;
        if (!contactId && finalToSnapshot.length > 0) {
          // Try to find contact by email
          const contactByEmail = leadContacts.find(c => c.email === finalToSnapshot[0]);
          if (contactByEmail) {
            contactId = contactByEmail.id;
          }
        }

        // Get contact_id from selectedContactId or propSelectedContact
        const emailContactId = selectedContactId || (propSelectedContact?.contact.id ?? null);

        // Determine client_id - use the same logic as fetchEmailThread to ensure consistency
        const clientUuidForSend = selectedContact.client_uuid
          ?? selectedContact.idstring
          ?? (typeof selectedContact.id === 'string' && selectedContact.id.includes('-') ? selectedContact.id : null)
          ?? (!isLegacyLead ? selectedContact.id : null);

        console.log('📧 Sending email with context:', {
          clientId: !isLegacyLead ? clientUuidForSend : null,
          legacyLeadId: isLegacyLead ? legacyId : null,
          contactId: emailContactId,
          contactEmail: selectedContact.email,
          leadType: selectedContact.lead_type || (isLegacyLead ? 'legacy' : 'new'),
        });

        await sendEmailViaBackend({
          userId,
          subject: derivedSubject,
          bodyHtml: emailContentWithSignature,
          to: finalToSnapshot,
          cc: finalCcSnapshot,
          attachments: backendAttachments.length > 0 ? backendAttachments : undefined,
          replyToMessageId: composeReplyTarget?.messageId || null,
          replyMode: composeReplyTarget?.mode || null,
          context: {
            clientId: !isLegacyLead ? clientUuidForSend : null,
            legacyLeadId: isLegacyLead ? legacyId : null,
            leadType: selectedContact.lead_type || (isLegacyLead ? 'legacy' : 'new'),
            leadNumber: selectedContact.lead_number || null,
            contactEmail: selectedContact.email || null,
            contactName: selectedContact.name || null,
            contactId: emailContactId || null,
            senderName,
            userInternalId: selectedContact.user_internal_id || undefined,
          },
        });

        setShowEmailSentModal(true);

        // Update contact's last_message_time optimistically in contacts list
        const now = new Date().toISOString();
        setContacts(prev => prev.map(contact => {
          if (contact.id === selectedContact.id) {
            return { ...contact, last_message_time: now };
          }
          return contact;
        }));

        isFetchingRef.current = false;
        lastFetchedKeyRef.current = null;
        void fetchEmailThread();

        // Also refresh contacts list to ensure it's sorted correctly
        // This will update last_message_time from the database
        if (isOpen) {
          // Re-fetch contacts to update last_message_time and sort order
          const fetchContactsAsync = async () => {
            try {
              const sinceIso = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
              const { data: recentEmails } = await supabase
                .from('emails')
                .select('client_id, legacy_id')
                .gte('sent_at', sinceIso)
                .order('sent_at', { ascending: false })
                .limit(2500);

              const emailsData = (recentEmails || []).filter(
                (email: { client_id?: string | null; legacy_id?: number | null }) =>
                  email.client_id != null || email.legacy_id != null,
              );

              if (!emailsData.length) return;

              const uniqueClientIds = new Set<string>();
              const uniqueLegacyIds = new Set<number>();

              emailsData.forEach((email: any) => {
                if (email.client_id) uniqueClientIds.add(String(email.client_id));
                if (email.legacy_id) uniqueLegacyIds.add(Number(email.legacy_id));
              });

              // Update the current selected contact's last_message_time
              setContacts(prev => {
                const updated = prev.map(contact => {
                  if (contact.id === selectedContact.id) {
                    // Get the latest email for this contact
                    const isLegacyContact = contact.lead_type === 'legacy';
                    const legacyId = isLegacyContact
                      ? parseInt(String(contact.lead_number || contact.id).replace(/[^0-9]/g, ''), 10)
                      : null;

                    // We'll update this properly in a moment, for now just return the contact
                    return contact;
                  }
                  return contact;
                });

                // Sort by last_message_time
                return updated.sort((a, b) => {
                  if (a.last_message_time && b.last_message_time) {
                    return new Date(b.last_message_time).getTime() - new Date(a.last_message_time).getTime();
                  }
                  if (a.last_message_time) return -1;
                  if (b.last_message_time) return 1;
                  return a.name.localeCompare(b.name);
                });
              });
            } catch (error) {
              console.error('Error refreshing contacts list:', error);
            }
          };

          // Refresh contacts list in background
          fetchContactsAsync();
        }
      } catch (error) {
        console.error('Error sending email (background):', error);
        toast.error(error instanceof Error ? error.message : 'Failed to send email');
        // Optionally we could mark the optimistic message as failed here.
      }
    })();
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    setAttachments(prev => [...prev, ...files]);
  };

  const removeAttachment = (index: number) => {
    setAttachments(prev => prev.filter((_, i) => i !== index));
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  // Format time with date and time - shows full date and time
  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp);
    const now = new Date();

    // Compare dates by calendar day (ignore time) to properly detect today/yesterday
    const dateStartOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const nowStartOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((nowStartOfDay.getTime() - dateStartOfDay.getTime()) / (1000 * 60 * 60 * 24));

    const timeString = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (diffDays === 0) {
      // Today: show "Today at HH:MM"
      return `Today at ${timeString}`;
    } else if (diffDays === 1) {
      // Yesterday: show "Yesterday at HH:MM"
      return `Yesterday at ${timeString}`;
    } else if (diffDays <= 7) {
      // Within a week: show weekday, date, and time
      const weekday = date.toLocaleDateString([], { weekday: 'short' });
      const monthDay = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
      return `${weekday}, ${monthDay} at ${timeString}`;
    } else {
      // Older: show full date and time
      const dateString = date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
      return `${dateString} at ${timeString}`;
    }
  };

  // Format date separator - matches EmailThreadLeadPage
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

  // Extract visible text from HTML for RTL detection (ignore HTML tags and metadata)
  const extractVisibleText = (html?: string | null): string => {
    if (!html) return '';
    // Remove HTML tags but preserve text content
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;
    return tempDiv.textContent || tempDiv.innerText || '';
  };

  const containsRTL = (text?: string | null) => {
    if (!text) return false;
    // Check only visible text content, not HTML tags
    const visibleText = extractVisibleText(text);
    return /[\u0590-\u05FF]/.test(visibleText);
  };

  // Check if text contains both Hebrew and English/Latin characters (mixed content)
  const containsMixedContent = (text?: string | null): boolean => {
    if (!text) return false;
    const visibleText = extractVisibleText(text);
    const hasHebrew = /[\u0590-\u05FF]/.test(visibleText);
    const hasEnglish = /[a-zA-Z]/.test(visibleText);
    return hasHebrew && hasEnglish;
  };

  // Count Hebrew vs English characters to determine dominant language
  const getDominantLanguage = (text?: string | null): 'hebrew' | 'english' => {
    if (!text) return 'english';
    const visibleText = extractVisibleText(text);

    // Count Hebrew characters
    const hebrewMatches = visibleText.match(/[\u0590-\u05FF]/g);
    const hebrewCount = hebrewMatches ? hebrewMatches.length : 0;

    // Count English/Latin characters (letters only, not spaces/punctuation)
    const englishMatches = visibleText.match(/[a-zA-Z]/g);
    const englishCount = englishMatches ? englishMatches.length : 0;

    // If more Hebrew characters, return 'hebrew', otherwise 'english'
    return hebrewCount > englishCount ? 'hebrew' : 'english';
  };

  // Get direction for plain text (no HTML)
  // Based on dominant language: more Hebrew = RTL, more English = LTR
  const getTextDirection = (text?: string | null): 'rtl' | 'ltr' => {
    if (!text) return 'ltr';
    const dominant = getDominantLanguage(text);
    return dominant === 'hebrew' ? 'rtl' : 'ltr';
  };

  // Get alignment for text - based on dominant language
  const getTextAlignment = (text?: string | null): 'right' | 'left' => {
    if (!text) return 'left';
    const dominant = getDominantLanguage(text);
    return dominant === 'hebrew' ? 'right' : 'left';
  };

  const getMessageDirection = (message: EmailMessage): 'rtl' | 'ltr' => {
    // Combine all text content to determine overall direction
    const allText = [
      message.subject || '',
      message.body_html ? extractVisibleText(message.body_html) : '',
      message.body_preview ? extractVisibleText(message.body_preview) : ''
    ].join(' ');

    // Determine dominant language based on character count
    const dominant = getDominantLanguage(allText);
    return dominant === 'hebrew' ? 'rtl' : 'ltr';
  };

  const formatLastMessageTime = (dateString: string) => {
    const now = new Date();
    const messageDate = new Date(dateString);
    const diffInHours = (now.getTime() - messageDate.getTime()) / (1000 * 60 * 60);

    if (diffInHours < 24) {
      // Today - show time
      return messageDate.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit'
      });
    } else if (diffInHours < 48) {
      // Yesterday
      return 'Yesterday';
    } else if (diffInHours < 168) {
      // Within a week - show day
      return messageDate.toLocaleDateString('en-US', {
        weekday: 'short'
      });
    } else {
      // Older - show date
      return messageDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric'
      });
    }
  };

  const downloadAttachment = async (messageId: string, attachment: any) => {
    if (attachment?.contentBytes) {
      try {
        const byteCharacters = atob(attachment.contentBytes);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: attachment.contentType || 'application/octet-stream' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = attachment.name || 'attachment';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
        toast.success(`Downloaded ${attachment.name || 'attachment'}`);
      } catch (error) {
        console.error('Error downloading inline attachment:', error);
        toast.error('Failed to download attachment');
      }
      return;
    }

    if (!attachment?.id) {
      toast.error('Attachment content not available yet.');
      return;
    }
    if (!userId) {
      toast.error('Please sign in to download attachments.');
      return;
    }
    if (downloadingAttachments[attachment.id]) {
      return;
    }

    setDownloadingAttachments(prev => ({ ...prev, [attachment.id]: true }));
    toast.loading(`Downloading ${attachment.name || 'attachment'}...`, { id: attachment.id });

    try {
      const { blob, fileName } = await downloadAttachmentFromBackend(userId, messageId, attachment.id);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName || attachment.name || 'attachment';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success(`Downloaded ${attachment.name || 'attachment'}`, { id: attachment.id });
    } catch (error) {
      console.error('Error downloading attachment via backend:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to download attachment', { id: attachment.id });
    } finally {
      setDownloadingAttachments(prev => {
        const next = { ...prev };
        delete next[attachment.id];
        return next;
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-white z-[9999] overflow-hidden">
      {/* CSS to ensure email content displays fully and preserves Outlook formatting */}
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
        }
        .email-content .email-signature-block img {
          max-width: none !important;
          height: auto !important;
        }
        .email-content p, 
        .email-content div, 
        .email-content span {
          word-wrap: break-word !important;
        }
        /* Preserve Outlook's original text direction and alignment */
        .email-content [dir] {
          /* Let Outlook's dir attribute control direction */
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
          {/* Left Panel - Contacts (full height to top of screen) */}
          <div className={`${isMobile ? (showChat ? 'hidden' : 'w-full') : 'w-80'} flex h-full min-h-0 shrink-0 flex-col border-r border-gray-200 bg-white`}>
            {/* Mobile Contacts Header */}
            {isMobile && !showChat && (
              <div className="flex items-center justify-between p-4 border-b border-gray-200 bg-white">
                <h2 className="text-lg font-semibold text-gray-900">Contacts</h2>
                {selectedContact && (
                  <button
                    onClick={() => setShowChat(true)}
                    className="btn btn-outline btn-sm"
                    title="View email thread"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                    Chat
                  </button>
                )}
              </div>
            )}

            {/* Toggle Tabs and Search Bar */}
            <div className="p-3 border-b border-gray-200 bg-white">
              {/* Toggle Tabs - Only show for superusers */}
              {isSuperuser === true && (
                <div className="flex gap-2 mb-3">
                  <button
                    type="button"
                    onClick={() => setShowMyContactsOnly(false)}
                    className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${!showMyContactsOnly
                        ? 'text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    style={!showMyContactsOnly ? { backgroundColor: '#3A1CC1' } : {}}
                  >
                    All Contacts
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMyContactsOnly(true)}
                    className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${showMyContactsOnly
                        ? 'text-white shadow-sm'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                      }`}
                    style={showMyContactsOnly ? { backgroundColor: '#3A1CC1' } : {}}
                  >
                    My Contacts
                  </button>
                </div>
              )}

              {/* Search Bar */}
              <div className="relative w-full">
                <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder="Search contacts..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-full border border-gray-300 py-1.5 pl-9 pr-3 text-left text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Contacts List - Scrollable */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {(() => {
                // Final safety check: filter out @lawoffice.org.il emails right before rendering
                // Apply multiple filters to be absolutely sure
                let safeContacts = filteredContacts.filter(contact => !shouldExcludeLawOfficeEmail(contact.email));
                safeContacts = safeContacts.filter(contact => {
                  const email = String(contact.email || '').toLowerCase().trim();
                  return !email.includes('@lawoffice.org.il') && !email.endsWith('@lawoffice.org.il');
                });

                // Debug: log any contacts that still have @lawoffice.org.il
                const remainingLawOffice = safeContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
                if (remainingLawOffice.length > 0) {
                  console.error('❌ [EmailThreadModal] CRITICAL: Found contacts with @lawoffice.org.il after filtering:', remainingLawOffice);
                  safeContacts = safeContacts.filter(c => !shouldExcludeLawOfficeEmail(c.email));
                }

                // Log what we're about to render (skip empty list spam)
                if (safeContacts.length > 0) {
                  console.log(`🎨 [EmailThreadModal] Rendering ${safeContacts.length} contacts`);
                }

                // Final check - log ALL emails being rendered and check for @lawoffice.org.il
                const emailsBeingRendered = safeContacts.map(c => c.email).filter(Boolean);
                const lawOfficeInRender = emailsBeingRendered.filter(e => shouldExcludeLawOfficeEmail(e));
                if (lawOfficeInRender.length > 0) {
                  console.error('❌ [EmailThreadModal] CRITICAL: About to render contacts with @lawoffice.org.il emails!', lawOfficeInRender);
                }

                // Also check the actual contact objects
                const lawOfficeContacts = safeContacts.filter(c => {
                  const email = String(c.email || '').toLowerCase().trim();
                  return email.includes('@lawoffice.org.il') || shouldExcludeLawOfficeEmail(c.email);
                });
                if (lawOfficeContacts.length > 0) {
                  console.error('❌ [EmailThreadModal] CRITICAL: Found contact objects with @lawoffice.org.il in safeContacts!', lawOfficeContacts.map(c => ({
                    name: c.name,
                    email: c.email,
                    id: c.id,
                    lead_number: c.lead_number
                  })));
                  // Remove them
                  safeContacts = safeContacts.filter(c => {
                    const email = String(c.email || '').toLowerCase().trim();
                    return !email.includes('@lawoffice.org.il') && !shouldExcludeLawOfficeEmail(c.email);
                  });
                }

                return safeContacts;
              })().filter(contact => {
                // Final check right before rendering each contact
                if (shouldExcludeLawOfficeEmail(contact.email)) {
                  console.error('❌ [EmailThreadModal] CRITICAL: About to render contact with @lawoffice.org.il in main list!', contact);
                  return false; // Don't render
                }
                return true;
              }).map((contact) => {
                // One more check in the map function
                if (shouldExcludeLawOfficeEmail(contact.email)) {
                  console.error('❌ [EmailThreadModal] CRITICAL: Contact with @lawoffice.org.il passed all filters and is being rendered!', contact);
                  return null; // Don't render
                }
                return (
                  <div
                    key={contact.id}
                    onClick={() => handleContactSelect(contact)}
                    className={`p-3 md:p-4 border-b border-gray-100 cursor-pointer transition-colors hover:bg-gray-50 ${selectedContact?.id === contact.id ? 'bg-blue-50 border-l-4 border-l-blue-500' : ''
                      }`}
                  >
                    <div className="flex items-center gap-2 md:gap-3">
                      <div className="w-7 h-7 bg-gradient-to-r from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-semibold text-xs">
                        {contact.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div
                          className="font-semibold text-gray-900 truncate text-sm md:text-base"
                          dir="auto"
                        >
                          {contact.name}
                        </div>
                        <div className="text-xs md:text-sm text-gray-500 truncate" dir="ltr">
                          {(() => {
                            // Debug: log if this contact has @lawoffice.org.il email
                            if (shouldExcludeLawOfficeEmail(contact.email)) {
                              console.error('❌ [EmailThreadModal] RENDERING CONTACT WITH @lawoffice.org.il:', {
                                name: contact.name,
                                email: contact.email,
                                id: contact.id,
                                lead_number: contact.lead_number
                              });
                            }
                            return contact.email;
                          })()}
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="text-xs text-gray-400">
                            #{contact.lead_number}
                          </div>
                          <div className="flex items-center gap-1 md:gap-2">
                            {contact.unread_count && contact.unread_count > 0 && (
                              <div className="w-4 h-4 md:w-5 md:h-5 bg-white rounded-full border-2 border-[#3e28cd] flex items-center justify-center">
                                <span className="text-xs text-[#3e28cd] font-bold">{contact.unread_count}</span>
                              </div>
                            )}
                            {contact.last_message_time && (
                              <div className="text-xs text-gray-400">
                                {formatLastMessageTime(contact.last_message_time)}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* New Email Button - Fixed at bottom */}
            <div className="flex-none p-3 md:p-4 border-t border-gray-200 bg-gray-50">
              <button
                onClick={() => setIsNewEmailModalOpen(true)}
                className="w-full btn btn-outline btn-primary btn-sm flex items-center justify-center gap-2"
              >
                <PlusIcon className="w-4 h-4" />
                <span>New Email</span>
              </button>
            </div>
          </div>

          {/* Right Panel - Email Thread (header only above main content) */}
          <div className={`${isMobile ? (showChat ? 'w-full' : 'hidden') : 'flex-1'} relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-slate-100`}>
            {/* Header — main content only */}
            <div className="absolute inset-x-0 top-0 z-20 flex flex-none items-center justify-between border-b border-white/40 bg-white/55 px-4 py-3 shadow-sm backdrop-blur-xl backdrop-saturate-150 md:px-6 md:py-4 supports-[backdrop-filter]:bg-white/40">
              <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-4">
                <h2 className="shrink-0 text-lg font-bold text-gray-900 md:text-2xl">Email Thread</h2>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {selectedContact && (
                  <button
                    onClick={() => {
                      const isLegacy = selectedContact.lead_type === 'legacy' || selectedContact.id?.toString().startsWith('legacy_');
                      let leadIdentifier: string | null = null;
                      if (isLegacy) {
                        const contactId = selectedContact.id?.toString();
                        if (contactId) {
                          if (contactId.startsWith('legacy_')) {
                            leadIdentifier = contactId.replace('legacy_', '');
                          } else if (/^\d+$/.test(contactId)) {
                            leadIdentifier = contactId;
                          }
                        }
                      } else {
                        leadIdentifier = selectedContact.lead_number || selectedContact.client_uuid || null;
                      }
                      if (!leadIdentifier) {
                        console.error('Cannot navigate: No valid lead identifier found', selectedContact);
                        return;
                      }
                      const encodedIdentifier = encodeURIComponent(leadIdentifier);
                      onClose();
                      setTimeout(() => {
                        navigate(`/clients/${encodedIdentifier}`, { replace: true });
                      }, 100);
                    }}
                    className="btn btn-primary btn-sm gap-2"
                    title="View Client Page"
                  >
                    <UserIcon className="w-4 h-4" />
                    <span className="hidden md:inline">View Client</span>
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="btn btn-ghost btn-circle flex-shrink-0"
                >
                  <XMarkIcon className="w-5 h-5 md:w-6 md:h-6" />
                </button>
              </div>
            </div>

            {selectedContact ? (
              <>
                {/* Mobile Chat Header - Only visible on mobile when in chat */}
                {isMobile && (
                  <div className="absolute inset-x-0 top-[3.75rem] z-20 flex flex-none items-center border-b border-white/40 bg-white/55 px-4 py-3 shadow-sm backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40">
                    <button
                      onClick={() => setShowChat(false)}
                      className="btn btn-ghost btn-circle btn-sm"
                      title="Back to contacts"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                      </svg>
                    </button>
                    <span className="ml-2 text-sm font-semibold text-slate-800">Emails</span>
                  </div>
                )}

                {/* Gmail-style: email list + reading pane */}
                <div className={`min-h-0 flex-1 overflow-hidden ${isMobile ? 'pt-[7.25rem] pb-[4.25rem]' : 'pt-[4.5rem] pb-[4.25rem]'}`}>
                <EmailGmailSplitPane
                  emails={emailThread as any}
                  selectedId={selectedThreadEmailId}
                  onSelect={(id) => {
                    setSelectedThreadEmailId(id);
                    if (isMobile) setShowThreadReadingPane(true);
                  }}
                  filter={threadListFilter}
                  onFilterChange={setThreadListFilter}
                  isLoading={isLoading}
                  isMobile={isMobile}
                  showReadingPane={showThreadReadingPane}
                  onBackToList={() => setShowThreadReadingPane(false)}
                  contactName={selectedContact.name}
                  formatTime={formatTime}
                  downloadingAttachments={downloadingAttachments}
                  onDownloadAttachment={downloadAttachment}
                  getIsOutgoing={(message) => {
                    const sender = (message.sender_email || '').toLowerCase();
                    if (sender.endsWith('@lawoffice.org.il')) return true;
                    return message.direction === 'outgoing';
                  }}
                  onReplyMessage={(message) => openComposeAction('reply', message as any)}
                  onForwardMessage={(message) => openComposeAction('forward', message as any)}
                  onDeleteMessage={(message) => void handleDeleteEmailMessage(message as any)}
                  employeePhotoMap={employeePhotoMap}
                />
                </div>

                {/* Reply / Forward / Delete actions */}
                <div className="absolute inset-x-0 bottom-0 z-20 flex-none border-t border-white/40 bg-white/55 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40">
                  <div className="flex flex-wrap items-center gap-2 px-4 py-3 md:px-6">
                    <button
                      type="button"
                      onClick={() => openComposeAction('reply')}
                      className="btn btn-primary btn-sm gap-1.5 border-0"
                      disabled={!selectedContact}
                    >
                      <ArrowUturnLeftIcon className="h-4 w-4" />
                      Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposeAction('reply_all')}
                      className="btn btn-ghost btn-sm gap-1.5 border-0 bg-slate-100 hover:bg-slate-200"
                      disabled={!selectedContact || emailThread.length === 0}
                    >
                      <ArrowUturnLeftIcon className="h-4 w-4" />
                      Reply all
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposeAction('forward')}
                      className="btn btn-ghost btn-sm gap-1.5 border-0 bg-slate-100 hover:bg-slate-200"
                      disabled={!selectedContact || emailThread.length === 0}
                    >
                      <ArrowUturnRightIcon className="h-4 w-4" />
                      Forward
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteActiveEmail()}
                      className="btn btn-ghost btn-sm ml-auto gap-1.5 border-0 text-error hover:bg-error/10"
                      disabled={emailThread.length === 0}
                    >
                      <TrashIcon className="h-4 w-4" />
                      Delete
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center pt-16 text-gray-500">
                <div className="text-center">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-white/70 shadow-sm backdrop-blur">
                    <svg className="h-8 w-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                  </div>
                  <p className="text-lg font-medium">Select a contact</p>
                  <p className="text-sm">Choose a contact from the list to view their email thread</p>
                </div>
              </div>
            )}
          </div>
      </div>

      {showCompose && createPortal(
        <div className={`fixed inset-0 z-[10001] flex overflow-hidden ${aiChatOpen ? 'md:pr-[28rem]' : ''}`}>
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowCompose(false)} />
          <div className="relative flex h-full w-full overflow-hidden bg-white shadow-2xl">
            {/* Left: email list sidepanel — match main thread list */}
            <aside className="hidden md:flex w-[22rem] xl:w-96 shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-slate-100">
              <div className="shrink-0 px-3 pt-3 pb-2">
                <div className="relative w-full rounded-xl bg-white shadow-sm">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5">
                    <MagnifyingGlassIcon className="h-4 w-4 text-gray-400" />
                  </div>
                  <input
                    type="text"
                    className="block w-full rounded-xl border-0 bg-transparent py-2 pl-9 pr-9 text-left text-sm leading-5 placeholder-gray-400 focus:outline-none focus:ring-0"
                    placeholder="Search emails…"
                    value={composeSideSearch}
                    onChange={(e) => setComposeSideSearch(e.target.value)}
                  />
                  {composeSideSearch && (
                    <button
                      type="button"
                      onClick={() => setComposeSideSearch('')}
                      className="absolute inset-y-0 right-0 flex items-center pr-2.5"
                      aria-label="Clear search"
                    >
                      <XMarkIcon className="h-4 w-4 text-gray-400 hover:text-gray-600" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                {emailThread.length === 0 ? (
                  <div className="p-4 text-center text-sm text-slate-400">No emails</div>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {groupEmailsIntoSubjectConversations(
                      dedupeEmailsForSidepanel([...emailThread]).filter((message) => {
                        const sender = (message.sender_email || '').toLowerCase();
                        const outgoing =
                          sender.endsWith('@lawoffice.org.il') || message.direction === 'outgoing';
                        if (composeSideFilter === 'incoming' && outgoing) return false;
                        if (composeSideFilter === 'outgoing' && !outgoing) return false;
                        const q = composeSideSearch.trim().toLowerCase();
                        if (!q) return true;
                        const hay = [
                          message.subject,
                          message.sender_name,
                          message.sender_email,
                          message.recipient_list,
                          message.body_preview,
                        ]
                          .filter(Boolean)
                          .join(' ')
                          .toLowerCase();
                        return hay.includes(q);
                      }),
                      {
                        getSubject: (e) => e.subject,
                        getDate: (e) => e.sent_at,
                      },
                    ).map((group) => {
                        const message = group.latest;
                        const sender = (message.sender_email || '').toLowerCase();
                        const outgoing =
                          sender.endsWith('@lawoffice.org.il') || message.direction === 'outgoing';
                        const preview = String(message.body_preview || message.body_html || '')
                          .replace(/<[^>]*>/g, ' ')
                          .replace(/\s+/g, ' ')
                          .trim();
                        const displayName = isAiAgentEmail(message.sender_email)
                          ? AI_AGENT_DISPLAY_NAME
                          : outgoing
                            ? message.sender_name || message.sender_email || 'Team'
                            : message.sender_name || selectedContact?.name || 'Sender';
                        const initials = String(displayName)
                          .trim()
                          .split(/\s+/)
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((p) => p[0] || '')
                          .join('')
                          .toUpperCase() || '?';
                        const employeePhotoUrl = outgoing
                          ? lookupEmployeePhotoFromMap(
                              employeePhotoMap,
                              displayName,
                              message.sender_email,
                            )
                          : null;
                        const isSelected = Boolean(
                          selectedThreadEmailId &&
                            group.messages.some((m) => String(m.id) === String(selectedThreadEmailId)),
                        );
                        return (
                          <li key={group.key}>
                            <button
                              type="button"
                              className={`relative flex w-full gap-2 rounded-xl bg-white px-3 pb-8 pt-2.5 text-left shadow-sm transition ${
                                isSelected
                                  ? 'ring-2 ring-[#4218CC]/35'
                                  : 'hover:shadow-md'
                              }`}
                              onClick={() => {
                                setShowCompose(false);
                                setSelectedThreadEmailId(String(message.id));
                                if (isMobile) setShowThreadReadingPane(true);
                              }}
                            >
                              {outgoing ? (
                                <TeamAvatar
                                  photoUrl={employeePhotoUrl}
                                  initials={initials}
                                  name={displayName}
                                  size="md"
                                />
                              ) : (
                                <div
                                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-[0.6rem] font-bold uppercase tracking-wide text-white"
                                  aria-hidden
                                >
                                  {initials}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">
                                    {displayName}
                                  </span>
                                  <time className="shrink-0 text-[11px] text-slate-400">
                                    {formatTime(message.sent_at)}
                                  </time>
                                  <span
                                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                                      group.count > 1
                                        ? 'bg-slate-100 text-slate-600'
                                        : 'invisible'
                                    }`}
                                    title={
                                      group.count > 1
                                        ? `${group.count} messages in this conversation`
                                        : undefined
                                    }
                                    aria-hidden={group.count <= 1}
                                  >
                                    {group.count > 1 ? group.count : 0}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-sm font-bold text-slate-800">
                                  {displayConversationSubject(message.subject)}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-slate-500">{preview || '—'}</p>
                              </div>
                              <span
                                className={`pointer-events-none absolute bottom-1.5 left-2.5 inline-flex items-center justify-center ${
                                  outgoing ? 'text-blue-600' : 'text-emerald-600'
                                }`}
                                title={outgoing ? 'Sent' : 'Inbox'}
                                aria-label={outgoing ? 'Sent' : 'Inbox'}
                              >
                                {outgoing ? (
                                  <PaperAirplaneIcon className="h-5 w-5" />
                                ) : (
                                  <InboxIcon className="h-5 w-5" />
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                  </ul>
                )}
              </div>
              <div className="shrink-0 px-3 pb-3 pt-1">
                <div className="flex gap-1 rounded-xl bg-white p-1.5 shadow-sm">
                  {(
                    [
                      ['all', 'All', EnvelopeIcon],
                      ['incoming', 'Inbox', InboxIcon],
                      ['outgoing', 'Sent', PaperAirplaneIcon],
                    ] as const
                  ).map(([key, label, Icon]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setComposeSideFilter(key)}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition ${
                        composeSideFilter === key
                          ? 'bg-[#4218CC] text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </aside>

            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-slate-100 overscroll-contain" style={{ WebkitOverflowScrolling: 'touch' }}>
            <div className="absolute right-3 top-3 z-10 flex items-center gap-2 md:right-4">
              {String(newMessage || '').trim() ? (
                <EmailWritingQualityBar
                  proof={emailQualityProof}
                  checking={emailQualityChecking}
                  disabled={aiChatApplying || composeAiTypewriting || isSending}
                  onFix={handleFixEmailWritingQuality}
                />
              ) : null}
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
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-circle"
                onClick={() => setShowCompose(false)}
                aria-label="Close compose"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
            <div className="m-4 mt-12 flex min-h-0 flex-1 flex-col rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            <div className="flex flex-1 flex-col space-y-4 px-5 py-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-sm">To</label>
                  {leadContacts.length > 1 && (
                    <div className="flex items-center gap-2">
                      <select
                        className="select select-bordered select-sm text-xs"
                        value={selectedContactId || ''}
                        onChange={(e) => {
                          const contactId = e.target.value ? parseInt(e.target.value, 10) : null;
                          setSelectedContactId(contactId);
                          const contact = leadContacts.find(c => c.id === contactId);
                          if (contact && contact.email) {
                            // Add contact email to recipients if not already there
                            if (!toRecipients.includes(contact.email)) {
                              setToRecipients([...toRecipients, contact.email]);
                            }
                          }
                        }}
                      >
                        <option value="">Select a contact</option>
                        {leadContacts.map(contact => (
                          <option key={contact.id} value={contact.id}>
                            {contact.name} {contact.isMain && '(Main)'} - {contact.email || 'No email'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                {renderRecipients('to')}
              </div>
              {(showCcField || ccRecipients.length > 0) && (
              <div className="space-y-2">
                <label className="font-semibold text-sm">CC</label>
                {renderRecipients('cc')}
              </div>
              )}
              {recipientError && <p className="text-sm text-error">{recipientError}</p>}

              <input
                type="text"
                placeholder="Subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full border-0 border-b border-gray-200 px-0 py-2 outline-none ring-0 focus:outline-none focus:ring-0"
              />

              {showLinkForm && (
                <div className="flex flex-col gap-3 md:flex-row md:items-end bg-base-200/70 border border-base-300 rounded-lg p-3">
                  <div className="flex-1 flex flex-col gap-2 md:flex-row md:items-center">
                    <input
                      type="text"
                      className="input input-bordered w-full md:flex-1"
                      placeholder="Link label (optional)"
                      value={linkLabel}
                      onChange={event => setLinkLabel(event.target.value)}
                    />
                    <input
                      type="url"
                      className="input input-bordered w-full md:flex-1"
                      placeholder="https://example.com"
                      value={linkUrl}
                      onChange={event => setLinkUrl(event.target.value)}
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={handleInsertLink}
                      disabled={!linkUrl.trim()}
                    >
                      Insert Link
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={handleCancelLink}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* AI Suggestions Dropdown */}
              {showAISuggestions && (
                <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-200">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-semibold text-gray-900">
                      {newMessage.trim() ? 'AI Message Improvement' : 'AI Suggestions'}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAISuggestions(false);
                        setAiSuggestions([]);
                      }}
                      className="btn btn-ghost btn-xs"
                    >
                      <XMarkIcon className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {isLoadingAI ? (
                      <div className="text-center text-gray-500 py-4">
                        <div className="loading loading-spinner loading-sm"></div>
                        <span className="ml-2">Getting AI suggestions...</span>
                      </div>
                    ) : (
                      <div
                        className="w-full p-4 rounded-lg border border-gray-200 bg-white cursor-pointer hover:bg-gray-100 transition-colors"
                        onClick={() => applyAISuggestion(aiSuggestions[0])}
                      >
                        <div className="text-sm text-gray-900">{aiSuggestions[0]}</div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <style>{COMPOSE_AI_RAINBOW_STYLE}</style>
              <ComposeBodyWithSignature
                afterSignature={
                  <ComposeAttachmentPreviews files={attachments} onRemove={removeAttachment} />
                }
              >
              <div
                className={`relative ${composeAiTypewriting ? 'compose-ai-typewriting' : ''}`}
                dir={newMessageIsRTL ? 'rtl' : 'auto'}
              >
              <textarea
                ref={composeTextareaRef}
                placeholder={newMessage.trim() || isLoadingAI || composeAiTypewriting ? '' : 'Type your message...'}
                value={newMessage}
                onChange={(e) => {
                  cancelComposeAiTypewrite();
                  const value = e.target.value;
                  setNewMessage(value);
                  const lines = value.split(/\n/);
                  let sample = '';
                  for (let i = lines.length - 1; i >= 0; i -= 1) {
                    if (lines[i].trim()) {
                      sample = lines[i];
                      break;
                    }
                  }
                  const hebrew = (sample.match(/[\u0590-\u05FF]/g) || []).length;
                  const latin = (sample.match(/[A-Za-z]/g) || []).length;
                  if (hebrew > 0 || latin > 0) {
                    setNewMessageIsRTL(hebrew > 0 && hebrew >= latin);
                  }
                }}
                dir={newMessageIsRTL ? 'rtl' : 'auto'}
                lang={newMessageIsRTL ? 'he' : undefined}
                style={{
                  unicodeBidi: 'plaintext',
                  direction: newMessageIsRTL ? 'rtl' : undefined,
                  textAlign: newMessageIsRTL ? 'right' : undefined,
                }}
                className={`compose-ai-typewriting-plain w-full min-h-[280px] overflow-hidden px-4 py-3 resize-none ${
                  newMessageIsRTL ? 'text-right' : ''
                }`}
              />
              <ComposeAiEmptyPrompt
                visible={!newMessage.trim() && !isLoadingAI && !composeAiTypewriting}
                loading={isLoadingAI && !newMessage.trim()}
                disabled={isLoadingAI || !selectedContact}
                onClick={handleAISuggestions}
              />
              </div>
              {aiDraftActive && newMessage.trim() && !isLoadingAI ? (
                <ComposeAiRedoButton
                  disabled={isLoadingAI || !selectedContact}
                  onClick={() => void handleAISuggestions({ redo: true })}
                />
              ) : null}
              </ComposeBodyWithSignature>
            </div>
            <div className="flex flex-none items-center justify-between gap-4 border-t border-white/40 bg-white/55 px-6 py-4 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] backdrop-blur-xl backdrop-saturate-150 supports-[backdrop-filter]:bg-white/40" style={{ position: 'sticky', bottom: 0, zIndex: 10 }}>
              {/* Left side - Buttons and Template Filters */}
              <div className="flex items-center gap-4 flex-wrap">
                {/* Circle action buttons */}
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSendEmail}
                    disabled={isSending || !newMessage.trim()}
                    className={COMPOSE_SEND_BUTTON_CLASS}
                  >
                    {isSending ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : (
                      <>
                        <PaperAirplaneIcon className="h-6 w-6" />
                        Send
                      </>
                    )}
                  </button>
                  {/* Attach Files Button */}
                  <button
                    type="button"
                    className={COMPOSE_ACTION_BUTTON_CLASS}
                    style={COMPOSE_ACTION_BUTTON_STYLE}
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSending}
                    title="Attach files"
                  >
                    <PaperClipIcon className="w-6 h-6" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                    className="hidden"
                  />

                  {/* AI Suggestions Button */}
                  <button
                    type="button"
                    onClick={handleAISuggestions}
                    disabled={isLoadingAI || !selectedContact}
                    className={COMPOSE_ACTION_BUTTON_CLASS}
                    style={COMPOSE_ACTION_BUTTON_STYLE}
                    title={newMessage.trim() ? "Improve message with AI" : "Get AI suggestions"}
                  >
                    {isLoadingAI ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : (
                      <SparklesIcon className="w-6 h-6" />
                    )}
                  </button>

                  {/* Add Link Button */}
                  <button
                    type="button"
                    className={`${COMPOSE_ACTION_BUTTON_CLASS} ${showLinkForm ? 'ring-2 ring-offset-2 ring-[#4218CC]' : ''
                      }`}
                    style={COMPOSE_ACTION_BUTTON_STYLE}
                    onClick={() => setShowLinkForm(prev => !prev)}
                    disabled={isSending}
                    title={showLinkForm ? 'Hide link form' : 'Add link'}
                  >
                    <LinkIcon className="w-6 h-6" />
                  </button>

                  {/* Add agreement / contract link */}
                  <button
                    type="button"
                    className={`${COMPOSE_ACTION_BUTTON_CLASS} ${
                      bodyHasContractLink(newMessage) ? 'ring-2 ring-offset-2 ring-[#4218CC]' : ''
                    }`}
                    style={COMPOSE_ACTION_BUTTON_STYLE}
                    onClick={() => void handleInsertAgreementLink()}
                    disabled={isSending || insertingContractLink || !selectedContact}
                    title="Contract"
                  >
                    {insertingContractLink ? (
                      <span className="loading loading-spinner loading-sm" />
                    ) : (
                      <DocumentCheckIcon className="w-6 h-6" />
                    )}
                  </button>

                  {/* Add Contacts from Lead Button */}
                  <button
                    type="button"
                    className={`${COMPOSE_ACTION_BUTTON_CLASS} ${showContactsModal ? 'ring-2 ring-offset-2 ring-[#4218CC]' : ''
                      }`}
                    style={COMPOSE_ACTION_BUTTON_STYLE}
                    onClick={handleOpenContactsModal}
                    disabled={isSending || !selectedContact}
                    title="Add contacts from lead"
                  >
                    <UserPlusIcon className="w-6 h-6" />
                  </button>
                </div>

                {/* Divider */}
                <div className="w-px h-8 bg-base-300 hidden sm:block" />

                {/* Template filters */}
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Language Filter */}
                  <select
                    className="select select-bordered select-sm w-28 text-sm"
                    value={templateLanguageFilter || ''}
                    onChange={(e) => {
                      setTemplateLanguageFilter(e.target.value || null);
                      if (!templateDropdownOpen) {
                        setTemplateDropdownOpen(true);
                      }
                    }}
                  >
                    <option value="">Language</option>
                    {availableLanguages.map(lang => (
                      <option key={lang.id} value={lang.id}>
                        {lang.name}
                      </option>
                    ))}
                  </select>

                  {/* Placement Filter */}
                  <select
                    className="select select-bordered select-sm w-36 text-sm"
                    value={templatePlacementFilter ?? ''}
                    onChange={(e) => {
                      setTemplatePlacementFilter(e.target.value ? Number(e.target.value) : null);
                      if (!templateDropdownOpen) {
                        setTemplateDropdownOpen(true);
                      }
                    }}
                  >
                    <option value="">Placement</option>
                    {availablePlacements.map(placement => (
                      <option key={placement.id} value={placement.id}>
                        {placement.name}
                      </option>
                    ))}
                  </select>

                  {/* Template Search */}
                  <div className="relative w-40" ref={templateDropdownRef}>
                    <input
                      type="text"
                      className="input input-bordered input-sm w-full pr-8"
                      placeholder="Templates..."
                      value={templateSearch}
                      onChange={event => {
                        setTemplateSearch(event.target.value);
                        if (!templateDropdownOpen) {
                          setTemplateDropdownOpen(true);
                        }
                      }}
                      onFocus={() => {
                        if (!templateDropdownOpen) {
                          setTemplateDropdownOpen(true);
                        }
                      }}
                      onBlur={() => setTimeout(() => setTemplateDropdownOpen(false), 150)}
                    />
                    <ChevronDownIcon className="absolute right-2 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
                    {templateDropdownOpen && (
                      <div className="absolute bottom-full mb-1 z-20 w-72 bg-white border border-gray-300 rounded-md shadow-lg max-h-56 overflow-y-auto">
                        {filteredTemplates.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-gray-500">No templates found</div>
                        ) : (
                          filteredTemplates.map(template => (
                            <div
                              key={template.id}
                              className="px-3 py-2 hover:bg-gray-100 cursor-pointer text-sm"
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => handleTemplateSelect(template)}
                            >
                              <div className="font-medium">{template.name}</div>
                              {(template.placementName || template.languageName) && (
                                <div className="text-xs text-gray-500 mt-1">
                                  {template.placementName && <span>{template.placementName}</span>}
                                  {template.placementName && template.languageName && <span> • </span>}
                                  {template.languageName && <span>{template.languageName}</span>}
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {/* Clear Filters Button */}
                  {(selectedTemplateId !== null || templateLanguageFilter || templatePlacementFilter !== null) && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-circle"
                      onClick={() => {
                        setSelectedTemplateId(null);
                        setTemplateSearch('');
                        setNewMessage('');
                        setNewMessageIsRTL(false);
                        if (selectedContact) {
                          const category = selectedContact.topic || 'General';
                          setSubject(`${selectedContact.lead_number} - ${selectedContact.name} - ${category}`);
                        }
                      }}
                      title="Clear filters"
                    >
                      <XMarkIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

            </div>
            </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Contact Selector Modal */}
      {showContactSelector && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[10000]">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md mx-4 max-h-[80vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h2 className="text-lg font-semibold text-gray-900">Select Contact</h2>
              <button
                onClick={() => setShowContactSelector(false)}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Search */}
            <div className="p-4 border-b border-gray-200">
              <input
                type="text"
                placeholder="Search contacts..."
                className="input input-bordered w-full"
                value={searchAllContacts}
                onChange={(e) => setSearchAllContacts(e.target.value)}
              />
            </div>

            {/* Contacts List */}
            <div className="flex-1 overflow-y-auto p-4">
              {filteredAllContacts.length === 0 ? (
                <div className="text-center text-gray-500 py-8">
                  <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                    <svg className="w-8 h-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                  </div>
                  <p className="text-lg font-medium">No contacts found</p>
                  <p className="text-sm">Try a different search term</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {(() => {
                    // Final safety check: filter out @lawoffice.org.il emails right before rendering
                    // Apply multiple filters to be absolutely sure
                    let safeContacts = filteredAllContacts.filter(contact => !shouldExcludeLawOfficeEmail(contact.email));
                    safeContacts = safeContacts.filter(contact => {
                      const email = String(contact.email || '').toLowerCase().trim();
                      return !email.includes('@lawoffice.org.il') && !email.endsWith('@lawoffice.org.il');
                    });

                    // Final verification
                    const lawOfficeInRender = safeContacts.filter(c => shouldExcludeLawOfficeEmail(c.email));
                    if (lawOfficeInRender.length > 0) {
                      console.error('❌ [EmailThreadModal] CRITICAL: Found @lawoffice.org.il in safeContacts before render!', lawOfficeInRender);
                      safeContacts = safeContacts.filter(c => !shouldExcludeLawOfficeEmail(c.email));
                    }

                    if (safeContacts.length !== filteredAllContacts.length) {
                      console.error(`❌ [EmailThreadModal] CRITICAL: Had to filter ${filteredAllContacts.length - safeContacts.length} @lawoffice.org.il contacts at render time!`);
                    }

                    return safeContacts;
                  })().filter(contact => {
                    // Final check right before rendering each contact
                    if (shouldExcludeLawOfficeEmail(contact.email)) {
                      console.error('❌ [EmailThreadModal] CRITICAL: About to render contact with @lawoffice.org.il!', contact);
                      return false; // Don't render
                    }
                    return true;
                  }).map((contact) => {
                    // Final check right before rendering each contact
                    if (shouldExcludeLawOfficeEmail(contact.email)) {
                      console.error('❌ [EmailThreadModal] CRITICAL: About to render contact with @lawoffice.org.il in map!', contact);
                      return null; // Don't render
                    }
                    return (
                      <div
                        key={contact.id}
                        onClick={() => handleContactSelectForNewEmail(contact)}
                        className="p-3 border border-gray-200 rounded-lg cursor-pointer hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-gradient-to-r from-blue-500 to-purple-600 rounded-full flex items-center justify-center text-white font-semibold">
                            {contact.name?.charAt(0).toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div
                              className="font-semibold text-gray-900 truncate"
                              dir="auto"
                            >
                              {contact.name}
                            </div>
                            <div className="text-sm text-gray-500 truncate" dir="ltr">
                              {(() => {
                                // Debug: log if this contact has @lawoffice.org.il email
                                if (shouldExcludeLawOfficeEmail(contact.email)) {
                                  console.error('❌ [EmailThreadModal] RENDERING CONTACT WITH @lawoffice.org.il (All Contacts tab):', {
                                    name: contact.name,
                                    email: contact.email,
                                    id: contact.id,
                                    lead_number: contact.lead_number
                                  });
                                }
                                return contact.email || 'No email';
                              })()}
                            </div>
                            <div className="text-xs text-gray-400" dir="ltr">
                              Lead: {contact.lead_number}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-gray-200">
              <button
                onClick={() => setShowContactSelector(false)}
                className="w-full btn btn-outline"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Email Modal */}
      {isNewEmailModalOpen && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black bg-opacity-60" onClick={() => setIsNewEmailModalOpen(false)}>
          <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl max-h-[80vh] flex flex-col m-4" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h2 className="text-xl font-semibold">New Email</h2>
              <button
                onClick={() => {
                  setIsNewEmailModalOpen(false);
                  setNewEmailSearchTerm('');
                  setNewEmailSearchResults([]);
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
                  placeholder="Search for a contact or lead..."
                  value={newEmailSearchTerm}
                  onChange={(e) => setNewEmailSearchTerm(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                  autoFocus
                />
                {isNewEmailSearching && (
                  <div className="absolute right-3 top-1/2 transform -translate-y-1/2">
                    <div className="loading loading-spinner loading-sm text-gray-400"></div>
                  </div>
                )}
              </div>
            </div>

            {/* Search Results */}
            <div className="flex-1 overflow-y-auto p-4">
              {!newEmailSearchTerm.trim() ? (
                <div className="text-center py-8 text-gray-500">
                  <svg className="w-12 h-12 mx-auto mb-4 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                  <p className="text-lg font-medium">Search for a contact</p>
                  <p className="text-sm">Type a name, email, phone, or lead number to find a contact</p>
                </div>
              ) : isNewEmailSearching ? (
                <div className="flex items-center justify-center py-8">
                  <div className="loading loading-spinner loading-lg text-blue-600"></div>
                </div>
              ) : newEmailSearchResults.length > 0 ? (
                <div className="space-y-2">
                  {newEmailSearchResults.map((result, index) => {
                    const uniqueKey = result.lead_type === 'legacy'
                      ? `legacy_${result.id}_${result.contactName || result.name}_${index}`
                      : `${result.id}_${result.contactName || result.name}_${index}`;

                    const displayName = result.contactName || result.name || '';
                    const displayEmail = result.email || '';
                    const displayPhone = result.phone || result.mobile || '';

                    return (
                      <button
                        key={uniqueKey}
                        onClick={() => handleNewEmailContactClick(result)}
                        className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors rounded-lg border border-gray-200"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                            <span className="font-semibold text-blue-700">
                              {displayName.charAt(0).toUpperCase()}
                            </span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p
                                className="font-semibold text-gray-900 truncate"
                                dir="auto"
                              >
                                {result.isContact && !result.isMainContact ? 'Contact: ' : ''}{displayName}
                              </p>
                              <span className="text-xs text-gray-500 font-mono" dir="ltr">{result.lead_number}</span>
                            </div>
                            {displayEmail && (
                              <p className="text-sm text-gray-600 truncate" dir="ltr">{displayEmail}</p>
                            )}
                            {displayPhone && (
                              <p className="text-xs text-gray-500 truncate" dir="ltr">{displayPhone}</p>
                            )}
                          </div>
                          <svg className="w-5 h-5 text-blue-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                          </svg>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-500">
                  <p className="text-sm">No contacts found</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lead Contacts Modal */}
      {showContactsModal && createPortal(
        <div className="fixed inset-0 z-[10002] flex items-center justify-center">
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setShowContactsModal(false)}
          />
          <div className="relative z-10 bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">Select Contacts</h3>
                <p className="text-sm text-gray-500">Add contacts from this lead to recipients</p>
              </div>
              <button
                onClick={() => setShowContactsModal(false)}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="px-5 py-4 max-h-[320px] overflow-y-auto">
              {loadingContacts ? (
                <div className="flex items-center justify-center py-8">
                  <span className="loading loading-spinner loading-md text-primary" />
                  <span className="ml-2 text-gray-500">Loading contacts...</span>
                </div>
              ) : modalLeadContacts.length === 0 ? (
                <div className="text-center py-8 text-gray-500">
                  <UserPlusIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
                  <p>No contacts with email found for this lead</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {modalLeadContacts.map(contact => {
                    const isSelected = selectedContactIds.has(contact.id);
                    const alreadyAdded = toRecipients.includes(contact.email!);

                    return (
                      <div
                        key={contact.id}
                        className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all ${alreadyAdded
                            ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                            : isSelected
                              ? 'bg-purple-50 border-purple-300'
                              : 'bg-white border-gray-200 hover:bg-gray-50'
                          }`}
                        onClick={() => !alreadyAdded && toggleContactSelection(contact.id)}
                      >
                        <div className={`w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 ${alreadyAdded
                            ? 'bg-gray-300 border-gray-300'
                            : isSelected
                              ? 'bg-[#4218CC] border-[#4218CC]'
                              : 'border-gray-300'
                          }`}>
                          {(isSelected || alreadyAdded) && <CheckIcon className="w-3 h-3 text-white" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-gray-900 truncate">{contact.name}</span>
                            {contact.isMain && (
                              <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">Main</span>
                            )}
                            {alreadyAdded && (
                              <span className="text-xs bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded">Added</span>
                            )}
                          </div>
                          <p className="text-sm text-gray-500 truncate">{contact.email}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-4 border-t border-gray-200 flex items-center justify-between bg-gray-50">
              <span className="text-sm text-gray-500">
                {selectedContactIds.size > 0
                  ? `${selectedContactIds.size} contact(s) selected`
                  : 'Select contacts to add'}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowContactsModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm text-white"
                  style={{ backgroundColor: '#4218CC' }}
                  onClick={handleAddSelectedContacts}
                  disabled={selectedContactIds.size === 0}
                >
                  Add Selected
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
      <EmailSentSuccessModal
        open={showEmailSentModal}
        onClose={() => setShowEmailSentModal(false)}
        recipient={selectedContact?.email}
      />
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
        leadId={resolveLeadIdForComposeAi(selectedContact)?.leadId ?? null}
        isLegacy={resolveLeadIdForComposeAi(selectedContact)?.isLegacy}
        quickActions={EMAIL_AI_QUICK_ACTIONS}
        onQuickAction={(prompt) => void handleApplyEmailAiChat(prompt)}
        selectionScopeText={emailAiScopeSelection?.text || null}
        onClearSelectionScope={clearEmailAiSelectionScope}
      />
    </div>
  );
};

export default EmailThreadModal; 