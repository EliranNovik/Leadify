import React, { useState, useEffect, useCallback, Fragment, useMemo, useRef } from 'react';
import { ClientTabProps, ClientInteractionsCache } from '../../types/client';
import EmojiPicker from 'emoji-picker-react';
import {
  ChatBubbleLeftRightIcon,
  EnvelopeIcon,
  PhoneIcon,
  ArrowUturnRightIcon,
  ArrowUturnLeftIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  PencilSquareIcon,
  PaperClipIcon,
  XMarkIcon,
  UserIcon,
  PaperAirplaneIcon,
  FaceSmileIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  EllipsisHorizontalIcon,
  SparklesIcon,
  ExclamationTriangleIcon,
  PlayIcon,
  StopIcon,
  SpeakerWaveIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  DocumentTextIcon,
  DocumentCheckIcon,
  LinkIcon,
  UserPlusIcon,
  CheckIcon,
  FlagIcon,
  TrashIcon,
  InboxIcon,
  BuildingOffice2Icon,
  DevicePhoneMobileIcon,
  Bars3BottomLeftIcon,
  Bars3BottomRightIcon,
  BoldIcon,
  UnderlineIcon,
} from '@heroicons/react/24/outline';
import { Paperclip, SendHorizontal } from 'lucide-react';
import { BookmarkIcon as BookmarkIconSolid } from '@heroicons/react/24/solid';
import { FaWhatsapp } from 'react-icons/fa';
import { supabase } from '../../lib/supabase';
import { fetchWhatsAppRowsPaged } from '../../lib/whatsappChatMessages';
import { fetchAiMessageSuggestion } from '../../lib/aiMessageSuggestion';
import { useRealtimeRefresh, type RealtimeChangePayload } from '../../hooks/useRealtimeRefresh';
import { toast } from 'react-hot-toast';
import ContractAiReviewPanel, { type ContractAiReviewMessage } from '../ContractAiReviewPanel';
import { resolveLeadIdForComposeAi, runEmailComposeAiChat } from '../../lib/emailComposeAiChat';
import { LEAD_INTELLIGENCE_DRAFT_EVENT, takeLeadIntelligenceDraft } from '../../lib/leadIntelligence/draftRequest';
import { EMAIL_AI_QUICK_ACTIONS } from '../../lib/aiProfessionalWriting';
import { createPortal } from 'react-dom';
import AISummaryPanel from './AISummaryPanel';
import { ClientTabPageHeader } from './ClientTabPageHeader';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import { useLocation, useNavigate } from 'react-router-dom';
import { buildApiUrl } from '../../lib/api';
// Legacy interactions use employee join (creator_employee / employee_employee) in legacyInteractionsApi for display names
import { fetchLegacyInteractions } from '../../lib/legacyInteractionsApi';
import { buildOutgoingHtmlWithSignature } from '../../lib/emailSignature';
import { convertBodyToHtml, escapeHtml, formatPlainEmailParagraphs, htmlToEmailDraftText, htmlToPlainEmail, isComposeBodyEmpty, plainTextToEditorHtml, plainTextToEditorHtmlWithTypingRange } from '../../lib/emailBodyHtml';
import SchedulerWhatsAppModal from '../SchedulerWhatsAppModal';
import ContactSelectorModal from '../ContactSelectorModal';
import EmailThreadModal from '../EmailThreadModal';
import EmailSentSuccessModal from '../EmailSentSuccessModal';
import { ComposeBodyWithSignature } from '../signature/ComposeSignaturePreview';
import { EditorContent, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Paragraph } from '@tiptap/extension-paragraph';
import { TextAlign } from '@tiptap/extension-text-align';
import { Highlight } from '@tiptap/extension-highlight';
import { TextStyle } from '@tiptap/extension-text-style';
import { FontSize } from '@tiptap/extension-font-size';
import { Underline } from '@tiptap/extension-underline';
import { Link as TiptapLink } from '@tiptap/extension-link';

/** Paragraphs default to dir=auto so Hebrew punctuation sits on the correct side. */
const AutoDirParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      dir: {
        default: 'auto',
        parseHTML: (element) => element.getAttribute('dir') || 'auto',
        renderHTML: (attributes) => ({ dir: attributes.dir || 'auto' }),
      },
    };
  },
});
import { ContractLinkPreview } from '../signature/ContractLinkPreviewExtension';
import { ComposeAttachmentPreviews } from '../signature/ComposeAttachmentPreviews';
import {
  COMPOSE_AI_RAINBOW_STYLE,
  ComposeAiEmptyPrompt,
  ComposeAiRainbow,
  ComposeAiRedoButton,
  isUsableAiDraft,
  useComposeAiTypewriter,
  type ComposeAiTypewriteBodyMeta,
} from '../signature/ComposeAiEmptyPrompt';
import { EmailWritingQualityBar } from '../signature/EmailWritingQualityBar';
import {
  checkEmailWritingQuality,
  emailWritingQualityFixPrompt,
  scopeEmailAiRemarksToSelection,
} from '../../lib/emailWritingQuality';
import { shortenCrmLinksInEmailDraft } from '../../lib/leadFollowupAiApi';
import type { FeeAgreementProof } from '../../lib/feeAgreementPolicy';
import { JumpHighlightExtension } from '../../lib/tiptapJumpHighlightExtension';
import {
  clearAllJumpHighlights,
  setJumpHighlightsInEditor,
} from '../../lib/tiptapFindHighlight';
import { stripSignatureAndQuotedTextPreserveHtml } from '../../lib/graphEmailSync';
import {
  sendEmailViaBackend,
  triggerMailboxSync,
  runMailboxCatchUpSync,
  fetchEmailBodyFromBackend,
  downloadAttachmentFromBackend,
  backfillEmailAttachments,
  getMailboxLoginUrl,
  getMailboxStatus,
} from '../../lib/mailboxApi';
import { useMailboxReconnect } from '../../contexts/MailboxReconnectContext';
import { useAuthContext } from '../../contexts/AuthContext';
import { fetchLeadContacts, searchContactsWithEmail } from '../../lib/contactHelpers';
import type { ContactInfo } from '../../lib/contactHelpers';
import {
  consumeInteractionsCommunicationPreset,
  normalizeLeadIdForCompare,
  peekInteractionsCommunicationPreset,
} from '../../lib/interactionsCommunicationPreset';
import {
  consumeOpenEmailCompose,
  consumeScrollToFlaggedEmail,
  findInteractionIndexForEmailFlag,
  peekOpenEmailCompose,
  FLAG_TYPE_HANDLER_EMAIL,
  type HandlerEmailFlagTarget,
} from '../../lib/handlerEmailFlag';
import { fetchWhatsAppTemplates, type WhatsAppTemplate } from '../../lib/whatsappTemplates';
import {
  isGenericWhatsAppBusinessSender,
  isWabaWhatsAppLine,
  resolveWhatsAppLineIdForMessage,
  threadWhatsAppWabaId,
  whatsAppLineEmployeeName,
  whatsAppLineForMessage,
} from '../../lib/whatsappBusinessLine';
import { useWhatsAppBusinessLines } from '../whatsapp/WhatsAppBusinessLineBadge';
import { preserveWhatsAppLineBreaks } from '../../lib/whatsappOutgoingMessageStyle';
import { stopIntakeAfterEmployeeInteraction } from '../../lib/whatsappIntakeApi';
import { interactionsDevLog, interactionsDevWarn } from '../../lib/interactions/devLog';
import {
  fileAttachmentsForUi,
  formatEmailBodyForTimeline,
  formatPlainBodyForTimeline,
  isOfficeEmail,
  parseEmailAttachmentsFromDb,
  processEmailHtmlWithInlineImages,
  ensureFormattedEmailHtml,
  mergeEmailBodyPreferRicher,
  mergeEmailSidepanelLists,
  isTimelinePrewrapHtml,
  emailBodyPlainTextLength,
  countEmailBreakSignals,
  emailBodyLooksStableForReading,
  emailNeedsFullBody,
  truncateEmailHtmlByChars,
} from './interactionsEmailViewUtils';
import { InteractionsEmailModal, resolveOutgoingSenderLabel, TeamAvatar } from './InteractionsEmailModal';
import {
  TimelineAttachmentPreviews,
  type TimelinePreviewItem,
  type TimelinePreviewKind,
} from './TimelineAttachmentPreviews';
import { lookupEmployeePhotoFromMap, resolveEmployeePhotoUrl } from '../../lib/employeePhotoUrl';
import {
  AI_AGENT_DISPLAY_NAME,
  applyAiAgentEmailNameAliases,
  applyAiAgentPhotoAliases,
  isAiAgentEmail,
  mailboxPartyLabel,
} from '../../lib/aiAgentMailbox';
import { resolveWhatsAppOutgoingSenderUi } from '../../lib/pexWhatsAppChat';
import { COMPOSE_ACTION_BUTTON_CLASS, COMPOSE_ACTION_BUTTON_STYLE, COMPOSE_SEND_BUTTON_CLASS, COMPOSE_CC_TOGGLE_CLASS } from '../signature/ComposeSignaturePreview';
import { EmailMessageActionsDropdown } from './EmailMessageActionsDropdown';
import { WhatsAppMessageActionsDropdown } from './WhatsAppMessageActionsDropdown';
import {
  InteractionTranslateCardShell,
  InteractionTranslateFloatingButton,
  InteractionTranslatePanel,
  InteractionTranslateProvider,
} from './InteractionTranslateButton';
import { EmailMessageComments } from './EmailMessageComments';
import DocumentViewerModal, { type DocumentViewerItem } from '../DocumentViewerModal';
import type { EmailComment } from '../../lib/interactions/emailComments';
import { fetchEmailCommentsByEmailIds } from '../../lib/interactions/emailComments';
import {
  collectClientEmails,
  buildEmailFilterClauses,
  normalizeEmailForFilter,
  fetchLeadEmailsForTimeline,
  fetchEmailBodiesByIds,
  stableEmailRowId,
  dedupeEmailsForSidepanel,
  groupEmailsIntoSubjectConversations,
  displayConversationSubject,
  emailInteractionVisibleOnTimeline,
  EMAIL_LIST_SELECT,
  EMAIL_MODAL_SELECT,
  dedupeTimelineEmailLikeRows,
} from '../../lib/interactions/emailFilters';
import { interactionTimestampMs } from '../../lib/interactions/timelineTimestamp';
import {
  readEmailSidepanelCache,
  writeEmailSidepanelCache,
  subscribeEmailSidepanel,
} from '../../lib/interactions/emailSidepanelCache';
import {
  buildComposeDraft,
  graphMessageIdFromComposeSource,
  resolveEmailDeleteFilter,
} from '../../lib/interactions/emailComposeActions';
import { INTERACTIONS_TIMELINE_INVALIDATE_EVENT } from '../../lib/interactionsTimelineInvalidation';
import {
  processWhatsAppTemplateMessage,
  dedupeWhatsAppTimelineRows,
} from '../../lib/interactions/whatsappTimeline';
import {
  attachWhatsAppReactionBadges,
  parseWhatsAppClientFeedback,
  type WhatsAppClientFeedback,
} from '../../lib/whatsappClientFeedback';
import { WhatsAppFeedbackBadgeCluster } from '../whatsapp/WhatsAppClientFeedbackBanner';
import { replaceEmailTemplateParams } from '../../lib/emailTemplateParams';
import {
  bodyHasContractLink,
  buildClickableContractLinkHtml,
  fetchLeadContractPublicLink,
  labelForContractLink,
  stripLooseContractPreviewText,
} from '../../lib/leadContractLink';
import { cleanMeetingBriefText, hasHebrewText } from '../../lib/meetingSummaryNotesApi';
import {
  interactionRowToConversationFlag,
  conversationFlagKey,
  formatFlaggedAt,
  flagTypeLabel,
  flagTypeBadgeClass,
  flaggedModalViewButtonClass,
  conversationChannelLabel,
  fetchPublicUserId,
  fetchLeadFieldFlagsForLead,
  fetchFlagTypes,
  fetchConversationFlagsForUser,
  setConversationFlagged,
  deleteConversationFlagsForAllUsers,
  deleteLeadFieldFlagsForAllUsers,
  type ConversationFlagTarget,
  type ContentFlagMeta,
  type FlagTypeRow,
} from '../../lib/userContentFlags';
import {
  dispatchPinnedInteractionsChanged,
  displayNameNotEmail,
  fetchLeadPinnedInteractions,
  pinLeadInteraction,
  pinnedInteractionKey,
  previewTextFromInteractionContent,
  resolveLeadPinnedIdentity,
  unpinLeadInteraction,
  PINNED_INTERACTIONS_CHANGED_EVENT,
  SCROLL_TO_PINNED_INTERACTION_EVENT,
  type PinnedInteractionChannel,
} from '../../lib/leadPinnedInteractions';
import {
  fetchRmqMessageFlagsForLead,
  deleteRmqMessageLeadFlag,
  rmqFlaggerDisplayName,
  type RmqMessageLeadFlagWithPreview,
} from '../../lib/rmqMessageLeadFlags';
import FlagTypeFlagButton from '../FlagTypeFlagButton';
import {
  dedupeManualInteractionRecords,
  fetchLeadManualInteractionsMerged,
  generateManualInteractionId,
  insertLeadManualInteraction,
  normalizeManualInteractionId,
  replaceLeadManualInteractions,
} from '../../lib/leadManualInteractions';
import {
  fetchLegacyLeadInteractionRow,
  insertLegacyLeadInteraction,
  isLegacyManualInteractionKind,
  isLegacyTimelineInteractionId,
  legacyInteractionNumericKey,
  legacyInteractionTimelineId,
  mapLegacyDbKindToUiKind,
  parseLegacyInteractionTimelineId,
  stripLegacyDescriptionPrefix,
  updateLegacyLeadInteraction,
} from '../../lib/legacyLeadInteractions';
import {
  isEmailImportFile,
  manualEmailClockFromInputs,
  manualEmailFieldsFromFile,
  parseEmailFile,
  type ManualEmailFromFile,
  type ParsedEmailFile,
} from '../../lib/importedEmailInteraction';

const leadFieldFlagLabel = (key: string): string => {
  const map: Record<string, string> = {
    expert_notes: 'Expert opinion',
    handler_notes: 'Handler opinion',
  };
  return map[key] ?? key.replace(/_/g, ' ');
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

// Get direction for plain text (no HTML)
const getTextDirection = (text?: string | null): 'rtl' | 'ltr' => {
  if (!text) return 'ltr';
  return /[\u0590-\u05FF\u0600-\u06FF]/.test(text) ? 'rtl' : 'ltr';
};

const getMessageDirection = (message: any): 'rtl' | 'ltr' => {
  // Check subject (plain text)
  if (message.subject && /[\u0590-\u05FF]/.test(message.subject)) {
    return 'rtl';
  }
  // Check body_html or bodyPreview (extract visible text only)
  if (message.bodyPreview && containsRTL(message.bodyPreview)) {
    return 'rtl';
  }
  return 'ltr';
};

// Today shows the time only. Any other day shows "14 Nov".
const formatTime = (timestamp: string) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isToday) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const month = date.toLocaleDateString('en-GB', { month: 'short' });
  return `${date.getDate()} ${month}`;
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

interface Attachment {
  id: string;
  name: string;
  contentType: string;
  sizeInBytes: number;
  isInline: boolean;
  contentUrl?: string; // For download
}

type EmailAttachmentDocType =
  | 'PDF'
  | 'Word'
  | 'Excel'
  | 'Image'
  | 'Archive'
  | 'Other';

const EMAIL_ATTACHMENT_DOC_TYPE_ORDER: EmailAttachmentDocType[] = [
  'PDF',
  'Word',
  'Excel',
  'Image',
  'Archive',
  'Other',
];

type LeadEmailAttachmentItem = {
  key: string;
  emailId: string;
  emailSubject: string;
  emailDate: string | null;
  attachment: Attachment & Record<string, any>;
  docType: EmailAttachmentDocType;
};

function classifyEmailAttachmentDocType(
  name?: string | null,
  contentType?: string | null,
): EmailAttachmentDocType {
  const n = String(name || '').toLowerCase();
  const ct = String(contentType || '').toLowerCase();
  const ext = n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : '';

  if (ext === 'pdf' || ct.includes('pdf')) return 'PDF';
  if (
    ['doc', 'docx', 'rtf', 'odt'].includes(ext) ||
    ct.includes('msword') ||
    ct.includes('wordprocessingml') ||
    ct.includes('rtf')
  ) {
    return 'Word';
  }
  if (
    ['xls', 'xlsx', 'csv', 'ods'].includes(ext) ||
    ct.includes('spreadsheet') ||
    ct.includes('excel') ||
    ct === 'text/csv'
  ) {
    return 'Excel';
  }
  if (
    ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'tiff', 'tif'].includes(ext) ||
    ct.startsWith('image/')
  ) {
    return 'Image';
  }
  if (
    ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) ||
    ct.includes('zip') ||
    ct.includes('compressed') ||
    ct.includes('rar')
  ) {
    return 'Archive';
  }
  return 'Other';
}

function formatAttachmentBytes(bytes?: number | null): string {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function emailAttachmentsNeedPersist(raw: unknown): boolean {
  const files = fileAttachmentsForUi(parseEmailAttachmentsFromDb(raw));
  if (files.length === 0) return false;
  return files.some((att: any) => !att?.stored && !att?.storage_path && !emailAttachmentDataUrl(att));
}

function emailAttachmentDataUrl(attachment: any): string | null {
  const bytes = attachment?.contentBytes || attachment?.content_bytes || attachment?.contentBytesBase64;
  if (!bytes) return null;
  if (String(bytes).startsWith('data:')) return String(bytes);
  const mime =
    attachment?.contentType ||
    attachment?.content_type ||
    attachment?.mimeType ||
    'application/octet-stream';
  return `data:${mime};base64,${bytes}`;
}

function emailAttachmentViewerId(emailId: string, attachment: any, idx: number): string {
  const attId = attachment?.id != null ? String(attachment.id) : '';
  const name = String(attachment?.name || `Attachment ${idx + 1}`);
  return attId ? `${emailId}:${attId}` : `${emailId}:${name}:${idx}`;
}

function toAbsoluteAppUrl(path: string): string {
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${path.startsWith('/') ? path : `/${path}`}`;
  }
  return path;
}

function resolveWhatsAppTimelineMediaUrl(mediaRef?: string | null): string | null {
  if (!mediaRef) return null;
  if (mediaRef.startsWith('http') || mediaRef.startsWith('data:') || mediaRef.startsWith('blob:')) {
    return mediaRef;
  }
  if (mediaRef.startsWith('/api/')) return toAbsoluteAppUrl(mediaRef);
  return toAbsoluteAppUrl(buildApiUrl(`/api/whatsapp/media/${mediaRef}`));
}

function whatsappTimelineMediaKind(
  messageType?: string | null,
  filename?: string | null,
  mediaRef?: string | null,
  mimeType?: string | null,
): TimelinePreviewKind {
  const t = String(messageType || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();
  const name = String(filename || mediaRef || '');
  if (t === 'image' || t === 'sticker' || mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|heic)$/i.test(name)) {
    return 'image';
  }
  if (t === 'video' || mime.startsWith('video/') || /\.(mp4|mov|webm|3gp)$/i.test(name)) return 'video';
  if (
    t === 'audio' ||
    t === 'voice' ||
    t === 'ptt' ||
    mime.startsWith('audio/') ||
    /\.(mp3|ogg|wav|m4a|opus|aac)$/i.test(name)
  ) {
    return 'audio';
  }
  if (/\.pdf$/i.test(name) || t.includes('pdf') || mime.includes('pdf')) return 'pdf';
  if (t === 'document' || t === 'file') return 'file';
  return 'file';
}

function emailAttachmentTimelineKind(attachment: any): TimelinePreviewKind {
  const doc = classifyEmailAttachmentDocType(
    attachment?.name || attachment?.filename,
    attachment?.contentType || attachment?.content_type || attachment?.mimeType,
  );
  if (doc === 'Image') return 'image';
  if (doc === 'PDF') return 'pdf';
  return 'file';
}

function findEmailForTimelineRow(row: Interaction, emails: any[]): any | null {
  return (
    emails.find(
      (e) =>
        String(e.id) === String(row.id) ||
        (e.message_id != null && String(e.message_id) === String(row.message_id || row.id)),
    ) || null
  );
}

function buildEmailTimelinePreviewItems(
  row: Interaction,
  emails: any[],
  onOpen: (emailId: string, attachment: any, siblings: any[]) => void,
): TimelinePreviewItem[] {
  const match = findEmailForTimelineRow(row, emails);
  const files = fileAttachmentsForUi(
    parseEmailAttachmentsFromDb(row.attachments ?? match?.attachments),
  );
  return files.map((att, idx) => {
    const kind = emailAttachmentTimelineKind(att);
    const previewUrl = kind === 'image' ? emailAttachmentDataUrl(att) : null;
    const size = formatAttachmentBytes(att.size || att.contentSize);
    return {
      key: emailAttachmentViewerId(String(row.id), att, idx),
      name: String(att.name || att.filename || `Attachment ${idx + 1}`),
      previewUrl,
      kind: previewUrl ? kind : kind === 'pdf' ? 'pdf' : 'file',
      meta: size || undefined,
      onClick: () => onOpen(String(row.id), att, files),
    };
  });
}

function buildWhatsAppTimelinePreviewItems(
  row: Interaction,
  onOpen: (row: Interaction) => void,
): TimelinePreviewItem[] {
  const mediaRef = row.media_url || row.media_id || null;
  const type = String(row.message_type || '').toLowerCase();
  const isMediaType = [
    'image',
    'video',
    'audio',
    'document',
    'sticker',
    'voice',
    'ptt',
    'file',
  ].includes(type);
  if (!mediaRef && !isMediaType) return [];
  const kind = whatsappTimelineMediaKind(
    row.message_type,
    row.media_filename,
    mediaRef,
    row.media_mime_type,
  );
  const name =
    row.media_filename ||
    row.caption ||
    (kind === 'image'
      ? 'Image'
      : kind === 'video'
        ? 'Video'
        : kind === 'audio'
          ? 'Audio'
          : 'Attachment');
  return [
    {
      key: `wa-${row.id}`,
      name,
      previewUrl: resolveWhatsAppTimelineMediaUrl(mediaRef),
      kind,
      onClick: () => onOpen(row),
    },
  ];
}

interface CallLog {
  id: number;
  cdate: string;
  udate?: string;
  direction?: string;
  date?: string;
  time?: string;
  source?: string;
  incomingdid?: string;
  destination?: string;
  status?: string;
  url?: string;
  call_id?: string;
  action?: string;
  duration?: number;
  lead_id?: number;
  lead_interaction_id?: number;
  employee_id?: number;
}

interface Interaction {
  id: string | number;
  /** Graph / provider message id when distinct from row id (email dedupe) */
  message_id?: string | null;
  date: string;
  time: string;
  raw_date: string;
  employee: string;
  direction: 'in' | 'out';
  kind: string;
  length: string;
  content: string;
  observation: string;
  editable: boolean;
  status?: string;
  subject?: string;
  error_message?: string; // Add error message field for WhatsApp failures
  call_log?: CallLog; // Add call log data for call interactions
  recording_url?: string; // Add recording URL for call interactions
  call_duration?: number; // Add call duration for call interactions
  body_html?: string | null;
  body_preview?: string | null;
  body_hydrated?: boolean;
  renderedContent?: string;
  renderedContentFallback?: string;
  contact_id?: number | null; // Contact ID for email, WhatsApp, and manual interactions
  contact_name?: string; // Contact name for manual interactions
  sender_email?: string | null; // Sender email for email interactions
  recipient_list?: string | null; // Recipient list for email interactions
  phone_number?: string | null; // Phone number for WhatsApp interactions
  recipient_name?: string | null; // Recipient name for "To:" display in timeline
  attachments?: any[];
  media_url?: string | null;
  media_id?: string | null;
  message_type?: string | null;
  media_filename?: string | null;
  media_mime_type?: string | null;
  caption?: string | null;
  whatsapp_reactions?: WhatsAppClientFeedback[];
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

const contactMethods = [
  { value: 'email', label: 'E-mail' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'call', label: 'Call' },
  { value: 'sms', label: 'SMS' },
  { value: 'office', label: 'In Office' },
];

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

const normaliseAddressList = (value: string | null | undefined) => {
  if (!value) return [] as string[];
  return value
    .split(/[;,]+/)
    .map(item => item.trim())
    .filter(item => item.length > 0);
};

// Helper function to convert URLs, email addresses, and bold formatting in text to HTML
const renderTextWithLinksAsHtml = (text: string): string => {
  if (!text) return text;
  
  // Escape HTML first to prevent XSS
  const escapeHtml = (str: string) => {
    const map: { [key: string]: string } = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return str.replace(/[&<>"']/g, (m) => map[m]);
  };
  
  // Process links (URLs and emails)
  const processLinks = (input: string): string => {
    const linkRegex = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|mailto:[^\s<>"']+|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})|[a-zA-Z0-9-]+\.[a-zA-Z]{2,}(?:\/[^\s<>"']*)?)/g;
    let result = '';
    let lastIndex = 0;
    let match;
    
    linkRegex.lastIndex = 0;
    
    while ((match = linkRegex.exec(input)) !== null) {
      // Add text before the link
      if (match.index > lastIndex) {
        result += escapeHtml(input.substring(lastIndex, match.index));
      }
      
      // Determine if it's an email or URL
      const matchedText = match[0];
      let href = matchedText;
      let displayText = escapeHtml(matchedText);
      
      if (matchedText.includes('@') && !matchedText.startsWith('http') && !matchedText.startsWith('mailto:')) {
        // It's an email address
        href = `mailto:${matchedText}`;
        displayText = escapeHtml(matchedText);
      } else if (matchedText.startsWith('mailto:')) {
        // Already has mailto: prefix
        href = matchedText;
        displayText = escapeHtml(matchedText.replace(/^mailto:/, ''));
      } else if (!matchedText.startsWith('http://') && !matchedText.startsWith('https://') && !matchedText.startsWith('mailto:')) {
        // It's a URL without protocol
        href = `https://${matchedText}`;
        displayText = escapeHtml(matchedText);
      } else {
        displayText = escapeHtml(matchedText);
      }
      
      const target = href.startsWith('mailto:') ? '' : ' target="_blank" rel="noopener noreferrer"';
      result += `<a href="${escapeHtml(href)}"${target} class="text-blue-600 underline underline-offset-2 hover:text-blue-800" style="color:#2563eb;text-decoration:underline;">${displayText}</a>`;
      
      lastIndex = match.index + match[0].length;
    }
    
    // Add remaining text
    if (lastIndex < input.length) {
      result += escapeHtml(input.substring(lastIndex));
    }
    
    return result || escapeHtml(input);
  };
  
  // Process bold formatting (*text*) and links together
  const processBoldAndLinks = (input: string): string => {
    const boldRegex = /\*([^*]+)\*/g;
    let result = '';
    let lastIndex = 0;
    let match;
    
    boldRegex.lastIndex = 0;
    
    while ((match = boldRegex.exec(input)) !== null) {
      // Add text before the bold (process links in it)
      if (match.index > lastIndex) {
        const beforeText = input.substring(lastIndex, match.index);
        result += processLinks(beforeText);
      }
      
      // Add the bold text (also process links inside bold text)
      const boldContent = match[1];
      const processedBold = processLinks(boldContent);
      result += `<strong>${processedBold}</strong>`;
      
      lastIndex = match.index + match[0].length;
    }
    
    // Add remaining text (process links in it)
    if (lastIndex < input.length) {
      const remainingText = input.substring(lastIndex);
      result += processLinks(remainingText);
    } else if (result === '') {
      // No bold found, process links in the whole text
      return processLinks(input);
    }
    
    return result;
  };
  
  // Start processing with bold formatting
  const result = processBoldAndLinks(text);
  
  // If no formatting found, return escaped original text
  if (result === '') {
    return escapeHtml(text);
  }
  
  return result;
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const replaceTemplateTokens = async (content: string, client: any) => {
  if (!content) return '';
  
  const isLegacyLead = client?.lead_type === 'legacy' || 
                       (client?.id && typeof client.id === 'string' && client.id.startsWith('legacy_'));
  
  // Determine client ID and legacy ID
  let clientId: string | null = null;
  let legacyId: number | null = null;
  
  if (isLegacyLead) {
    if (client?.id) {
      const numeric = parseInt(client.id.toString().replace(/[^0-9]/g, ''), 10);
      legacyId = isNaN(numeric) ? null : numeric;
      clientId = legacyId?.toString() || null;
    }
  } else {
    clientId = client?.id || null;
  }
  
  const context = {
    clientId,
    legacyId,
    clientName: client?.name || null,
    contactName: client?.name || null,
    leadNumber: client?.lead_number || null,
    topic: client?.topic || null,
    leadType: client?.lead_type || null,
  };
  
  return await replaceEmailTemplateParams(content, context);
};

// Build email-to-display-name mapping using users + tenants_employee join (one query when FK exists)
let cachedEmployeeEmailToNameMap: Map<string, string> | null = null;
let employeeEmailToNameMapPromise: Promise<Map<string, string>> | null = null;

const buildEmployeeEmailToNameMap = async (): Promise<Map<string, string>> => {
  if (cachedEmployeeEmailToNameMap) {
    return cachedEmployeeEmailToNameMap;
  }
  if (employeeEmailToNameMapPromise) {
    return employeeEmailToNameMapPromise;
  }

  employeeEmailToNameMapPromise = (async () => {
  const emailToNameMap = new Map<string, string>();
  try {
    const { data: usersWithEmployee, error } = await supabase
      .from('users')
      .select('employee_id, email, tenants_employee!users_employee_id_fkey(display_name)')
      .not('email', 'is', null);
    if (!error && usersWithEmployee?.length) {
      usersWithEmployee.forEach((row: any) => {
        const email = row.email?.toLowerCase();
        const emp = Array.isArray(row.tenants_employee) ? row.tenants_employee[0] : row.tenants_employee;
        const displayName = emp?.display_name;
        if (email) emailToNameMap.set(email, displayName || email);
        if (displayName) {
          const patternEmail = `${displayName.toLowerCase().replace(/\s+/g, '.')}@lawoffice.org.il`;
          emailToNameMap.set(patternEmail, displayName);
        }
      });
      cachedEmployeeEmailToNameMap = applyAiAgentEmailNameAliases(emailToNameMap);
      return cachedEmployeeEmailToNameMap;
    }
    // Fallback: two queries when join/FK not available
    const [employeesResult, usersResult] = await Promise.all([
      supabase.from('tenants_employee').select('id, display_name').not('display_name', 'is', null),
      supabase.from('users').select('employee_id, email').not('email', 'is', null),
    ]);
    if (employeesResult.error || usersResult.error) {
      console.error('Error fetching employees/users for email mapping:', employeesResult.error || usersResult.error);
      cachedEmployeeEmailToNameMap = applyAiAgentEmailNameAliases(emailToNameMap);
      return cachedEmployeeEmailToNameMap;
    }
    const employeeIdToEmail = new Map<number, string>();
    usersResult.data?.forEach((user: any) => {
      if (user.employee_id && user.email) employeeIdToEmail.set(user.employee_id, user.email.toLowerCase());
    });
    employeesResult.data?.forEach((emp: any) => {
      if (!emp.display_name) return;
      const emailFromUsers = employeeIdToEmail.get(emp.id);
      if (emailFromUsers) emailToNameMap.set(emailFromUsers, emp.display_name);
      const patternEmail = `${emp.display_name.toLowerCase().replace(/\s+/g, '.')}@lawoffice.org.il`;
      emailToNameMap.set(patternEmail, emp.display_name);
    });
  } catch (error) {
    console.error('Error building employee email-to-name map:', error);
  }
  cachedEmployeeEmailToNameMap = applyAiAgentEmailNameAliases(emailToNameMap);
  return cachedEmployeeEmailToNameMap;
  })().finally(() => {
    employeeEmailToNameMapPromise = null;
  });

  return employeeEmailToNameMapPromise;
};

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

// Component to handle truncated content with expand/collapse
const TruncatedContent: React.FC<{ 
  content: string; 
  maxCharacters: number;
  direction?: 'rtl' | 'ltr' | 'auto';
  subject?: string;
}> = ({ content, maxCharacters, direction, subject }) => {
  const { truncated: truncatedContent, isTruncated } = truncateEmailHtmlByChars(content, maxCharacters);
  const [isExpanded, setIsExpanded] = useState(false);

  const collapse = (event: React.MouseEvent) => {
    event.stopPropagation();
    setIsExpanded(false);
  };

  const closeButton = (edge: 'top' | 'bottom') => (
    <button
      type="button"
      onClick={collapse}
      className={`inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-900 ${
        edge === 'top' ? 'mb-2' : 'mt-3'
      }`}
      aria-label="Close"
    >
      <XMarkIcon className="h-3.5 w-3.5" />
      Close
    </button>
  );

  return (
    <div 
      className="text-base sm:text-base text-gray-700 break-words mb-4"
      dir="auto"
      style={{ 
        lineHeight: '1.6'
      }}
    >
      {isExpanded && isTruncated && (
        <div className="flex justify-end">{closeButton('top')}</div>
      )}
      {subject && (
        <div 
          className="font-bold text-base sm:text-lg mb-2 text-gray-900"
          dir="auto"
        >
          {subject}
        </div>
      )}
      <div 
        className="email-content max-w-none overflow-visible break-words [&_.timeline-prewrap]:whitespace-normal [&_.email-signature-block]:overflow-x-auto [&_.email-signature-block_table]:!w-auto [&_.email-signature-block_img]:!max-w-none [&_a]:!text-blue-600 [&_a]:!underline [&_a]:underline-offset-2 hover:[&_a]:!text-blue-800"
        style={{ lineHeight: 1.55, maxHeight: 'none', whiteSpace: 'normal' }}
        dir={direction || 'auto'}
        dangerouslySetInnerHTML={{ 
          __html: isExpanded ? content : truncatedContent
        }} 
      />
      {isTruncated && !isExpanded && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsExpanded(true);
          }}
          className="mt-2 text-sm text-blue-600 hover:text-blue-800 font-medium"
        >
          Show more
        </button>
      )}
      {isExpanded && isTruncated && (
        <div className="flex justify-end">{closeButton('bottom')}</div>
      )}
    </div>
  );
};

// Helper to get current user's full name from Supabase
// Join users.employee_id with tenants_employee.id to get display_name
async function fetchCurrentUserFullName() {
  const { data: { user } } = await supabase.auth.getUser();
  if (user && user.id) {
    const { data, error } = await supabase
      .from('users')
      .select(`
        full_name,
        employee_id,
        tenants_employee!employee_id(
          display_name
        )
      `)
      .eq('auth_id', user.id)
      .single();
    if (!error && data) {
      // Return display_name from tenants_employee if available, otherwise full_name
      const employee = Array.isArray(data.tenants_employee) ? data.tenants_employee[0] : data.tenants_employee;
      return employee?.display_name || data.full_name;
    }
  }
  return null;
}

const FETCH_BATCH_SIZE = 500;
const EMAIL_MODAL_LIMIT = 200;

function timelineRowsToModalEmails(rows: Interaction[]): any[] {
  return rows
    .filter((row) => row.kind === 'email' && row.editable !== true)
    .filter((row) => {
      const id = String(row.id ?? '');
      return !id.startsWith('manual_') && !id.startsWith('legacy_pending_');
    })
    .map((row) => {
      const senderEmail = row.sender_email || '';
      const isFromOffice = isOfficeEmail(senderEmail);
      const fullHtml = row.body_html ? ensureFormattedEmailHtml(row.body_html) : '';
      const previewSource = row.body_preview || row.content || '';
      const formattedPreview = previewSource ? ensureFormattedEmailHtml(previewSource) : '';
      const confirmedFull = fullHtml && !emailNeedsFullBody({
        body_html: fullHtml,
        body_preview: row.body_preview || '',
      });
      return {
        id: stableEmailRowId(row) || String(row.id),
        db_id: row.db_id ?? (typeof row.id === 'number' || /^\d+$/.test(String(row.id || '')) ? row.id : null),
        message_id: row.message_id ?? null,
        subject: row.subject,
        from: senderEmail,
        to: row.recipient_list || '',
        date: row.raw_date,
        sent_at: row.raw_date,
        body_html: confirmedFull ? fullHtml : null,
        bodyPreview: confirmedFull ? fullHtml : formattedPreview,
        body_preview: formattedPreview || null,
        direction: isFromOffice || row.direction === 'out' ? 'outgoing' : 'incoming',
        attachments: [],
        contact_id: row.contact_id ?? null,
        sender_name: row.employee || null,
        sender_display_name: row.direction === 'out' ? row.employee : null,
      };
    });
}

/** True when a realtime row belongs to the open lead (by id, or by a known email address). */
function interactionPayloadMatchesLead(
  payload: RealtimeChangePayload,
  lead: { id: string; emails: Set<string> },
  opts?: { leadsTable?: boolean },
): boolean {
  const row = (payload?.new ?? payload?.old) as Record<string, unknown> | null | undefined;
  if (!row) return false;
  const leadIdRaw = lead.id;
  const leadIdStripped = leadIdRaw.replace(/^legacy_/, '').toLowerCase();
  if (!leadIdStripped) return false;

  if (opts?.leadsTable) {
    const id = row.id != null ? String(row.id).toLowerCase() : '';
    return id === leadIdStripped || id === leadIdRaw.toLowerCase();
  }

  const linked = [row.lead_id, row.legacy_id, row.client_id]
    .filter((value) => value != null && String(value).trim() !== '')
    .map((value) => String(value).toLowerCase());
  if (linked.length > 0) {
    return linked.some((value) => value === leadIdStripped || value === leadIdRaw.toLowerCase());
  }

  const blob = [row.sender_email, row.recipient_list, row.email, row.source, row.destination]
    .filter((value) => value != null && String(value).trim() !== '')
    .join(' ')
    .toLowerCase();
  if (!blob || lead.emails.size === 0) return false;
  for (const email of lead.emails) {
    if (email && blob.includes(email)) return true;
  }
  return false;
}

/** Survives Strict Mode remounts — prevents duplicate full timeline fetches per lead. */
const interactionsFetchInFlight = new Map<string, Promise<void>>();

/** Full DB timeline merge completed for this lead in the current browser session (survives tab remount). */
const serverTimelineHydratedClients = new Set<string>();

/** Last lead id that finished (or started) a timeline fetch — avoids remount refetch loops. */
let moduleLastInteractionsLeadId: string | null = null;

function countTimelineChannelRows(interactions: Interaction[], kind: 'whatsapp' | 'email'): number {
  return interactions.filter((row) => {
    if (row.kind !== kind) return false;
    const id = row.id != null ? String(row.id) : '';
    if (kind === 'email' && id.startsWith('manual_')) return false;
    return true;
  }).length;
}

/** Timeline is "rich" enough to show immediately (has real emails). Incomplete caches cause a late reorder. */
function timelineHasEmailRows(items: Interaction[]): boolean {
  return countTimelineChannelRows(items, 'email') > 0;
}

/** Don't replace a populated channel with an empty fetch; never keep a fatter duplicate-heavy snapshot. */
function shouldKeepExistingTimeline(prev: Interaction[], next: Interaction[]): boolean {
  const prevWa = countTimelineChannelRows(prev, 'whatsapp');
  const nextWa = countTimelineChannelRows(next, 'whatsapp');
  if (prevWa > 0 && nextWa === 0) return true;
  if (nextWa > 0 && nextWa < prevWa) return false;

  const prevEmail = countTimelineChannelRows(prev, 'email');
  const nextEmail = countTimelineChannelRows(next, 'email');
  if (prevEmail > 0 && nextEmail === 0) return true;

  return false;
}

function isOptimisticEmailRow(row: Interaction): boolean {
  const id = String(row.id ?? '');
  const messageId = String(row.message_id ?? '');
  return (
    row.kind === 'email' &&
    (id.startsWith('temp_') || messageId.startsWith('temp_') || id.startsWith('optimistic_'))
  );
}

function mergeEmailInteractionPreferRicher(incoming: Interaction, existing: Interaction): Interaction {
  const incomingHtml = incoming.body_html || incoming.content || '';
  const existingHtml = existing.body_html || existing.content || '';
  const merged = mergeEmailBodyPreferRicher(
    { ...incoming, body_html: incomingHtml },
    { ...existing, body_html: existingHtml },
  );
  const html = merged.body_html || incoming.content;
  return {
    ...incoming,
    content: html,
    body_html: html,
    renderedContent: existing.renderedContent || incoming.renderedContent,
    renderedContentFallback: existing.renderedContentFallback || incoming.renderedContentFallback,
  };
}

function reconcileOptimisticEmailRows(prev: Interaction[], next: Interaction[]): Interaction[] {
  const temps = prev.filter(isOptimisticEmailRow);
  const usedTempIds = new Set<string>();

  const merged = next.map((row) => {
    if (row.kind !== 'email') return row;
    const existing =
      prev.find(
        (p) =>
          p.kind === 'email' &&
          (String(p.id) === String(row.id) ||
            (p.message_id && row.message_id && String(p.message_id) === String(row.message_id))),
      ) || null;
    if (existing && !isOptimisticEmailRow(existing)) {
      return mergeEmailInteractionPreferRicher(row, existing);
    }

    const temp = temps.find((t) => {
      if (usedTempIds.has(String(t.id))) return false;
      if (t.direction !== row.direction) return false;
      if ((t.subject || '') !== (row.subject || '')) return false;
      const tempTime = new Date(t.raw_date).getTime();
      const rowTime = new Date(row.raw_date).getTime();
      return Number.isFinite(tempTime) && Number.isFinite(rowTime) && Math.abs(tempTime - rowTime) < 3 * 60 * 1000;
    });
    if (temp) {
      usedTempIds.add(String(temp.id));
      return mergeEmailInteractionPreferRicher(row, temp);
    }
    return existing ? mergeEmailInteractionPreferRicher(row, existing) : row;
  });

  const leftover = temps.filter((t) => !usedTempIds.has(String(t.id)));
  if (leftover.length === 0) return merged;
  return sortInteractionsByDate([...leftover, ...merged]);
}

function runInteractionsFetchOnce(key: string, run: () => Promise<void>): Promise<void> {
  const existing = interactionsFetchInFlight.get(key);
  if (existing) return existing;
  const promise = run().finally(() => {
    interactionsFetchInFlight.delete(key);
  });
  interactionsFetchInFlight.set(key, promise);
  return promise;
}

let cachedEmployeePhoneMap: Map<string, string> | null = null;
let cachedEmployeePhotoMap: Map<string, string> | null = null;
let employeeMapsLoadPromise: Promise<void> | null = null;

function readInitialInteractionsFromStorage(
  clientId: string | number | null | undefined,
  interactionsCache: ClientInteractionsCache | null | undefined,
  clientManualInteractions?: unknown
): Interaction[] {
  if (!clientId) return [];

  let fromSession: Interaction[] = [];
  try {
    const persisted = sessionStorage.getItem(`interactions_${clientId}`);
    if (persisted) {
      const parsed = JSON.parse(persisted);
      if (Array.isArray(parsed) && parsed.length > 0) {
        fromSession = parsed;
      }
    }
  } catch {
    /* ignore */
  }

  const fromCache =
    interactionsCache && interactionsCache.leadId === clientId
      ? ((interactionsCache.interactions || []) as Interaction[])
      : [];

  const isLegacyClientId =
    clientId != null && String(clientId).startsWith('legacy_');
  const fromProp =
    !isLegacyClientId && Array.isArray(clientManualInteractions)
      ? (clientManualInteractions as Interaction[])
      : [];

  let best: Interaction[] = [];
  if (fromSession.length > 0 && fromCache.length > 0) {
    best = fromSession.length >= fromCache.length ? fromSession : fromCache;
  } else if (fromSession.length > 0) {
    best = fromSession;
  } else if (fromCache.length > 0) {
    best = fromCache;
  }

  if (best.length > 0) return best;
  return fromProp;
}

function sortInteractionsByDate(items: Interaction[]): Interaction[] {
  return [...items].sort((a, b) => interactionTimestampMs(b) - interactionTimestampMs(a));
}

type TimelineDirectionFilter = 'all' | 'incoming' | 'outgoing';
type TimelineSortMode = 'newest' | 'oldest' | 'email' | 'whatsapp' | 'call' | 'sms' | 'office';

function interactionMatchesChannel(kind: string, channel: TimelineSortMode): boolean {
  switch (channel) {
    case 'email':
      return kind === 'email' || kind === 'email_manual';
    case 'whatsapp':
      return kind === 'whatsapp' || kind === 'whatsapp_manual';
    case 'call':
      return kind === 'call' || kind === 'call_log';
    case 'sms':
      return kind === 'sms';
    case 'office':
      return kind === 'office';
    default:
      return true;
  }
}

const TIMELINE_SORT_OPTIONS: Array<{ value: TimelineSortMode; label: string }> = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'email', label: 'Emails' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'call', label: 'Calls' },
  { value: 'sms', label: 'SMS' },
  { value: 'office', label: 'Office' },
];

function interactionSearchHaystack(row: Interaction): string {
  const stripHtml = (value?: string | null) =>
    String(value || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  return [
    row.subject,
    stripHtml(row.content),
    stripHtml(row.body_html),
    stripHtml(row.body_preview),
    stripHtml(row.renderedContent),
    row.observation,
    row.employee,
    row.contact_name,
    row.recipient_name,
    row.sender_email,
    row.recipient_list,
    row.phone_number,
    row.caption,
    row.kind,
    row.status,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function interactionMatchesSearch(row: Interaction, query: string): boolean {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = interactionSearchHaystack(row);
  return terms.every((term) => haystack.includes(term));
}

/** Lightweight map for instant paint from client.manual_interactions before network fetch completes. */
function mapManualInteractionsQuick(
  rows: any[],
  clientName: string,
  userFullName: string | null
): Interaction[] {
  return rows.map((i) => ({
    ...i,
    employee:
      i.direction === 'out'
        ? i.employee || userFullName || 'You'
        : i.contact_name || clientName,
    recipient_name:
      i.recipient_name ||
      (i.direction === 'out' ? i.contact_name || clientName : userFullName || 'You'),
    raw_date: i.raw_date || new Date().toISOString(),
  }));
}

const CLIENT_INITIALS_AVATAR_BACKGROUNDS = [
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

function hashStringForAvatar(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getClientInitialsAvatarBg(stableKey: string): string {
  const idx = hashStringForAvatar(stableKey.trim() || '?') % CLIENT_INITIALS_AVATAR_BACKGROUNDS.length;
  return CLIENT_INITIALS_AVATAR_BACKGROUNDS[idx];
}

const COMPOSE_LABELED_BUTTON_CLASS =
  'inline-flex h-11 items-center gap-1.5 rounded-full border-0 bg-white px-3 text-sm font-medium text-gray-600 shadow-sm transition-all hover:scale-105 hover:bg-white hover:shadow disabled:opacity-40';

const COMPOSE_LABELED_BUTTON_STYLE: React.CSSProperties = {
  backgroundColor: '#ffffff',
  color: '#4B5563',
  height: 44,
};

const COMPOSE_FONT_SIZES = ['12px', '14px', '16px', '18px', '22px'] as const;
const HIGHLIGHT_YELLOW = '#fef08a';

const COMPOSE_FORMAT_BTN_CLASS =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-gray-600 transition hover:bg-white disabled:opacity-40';
const COMPOSE_FORMAT_BTN_ACTIVE_CLASS =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#4218CC] text-white transition disabled:opacity-40';

const MEETING_SUMMARY_TITLE_EN = 'Meeting Summary';
const MEETING_SUMMARY_TITLE_HE = 'סיכום פגישה';
const meetingSummaryTitle = (summary: string) =>
  hasHebrewText(summary) ? MEETING_SUMMARY_TITLE_HE : MEETING_SUMMARY_TITLE_EN;
const bodyHasMeetingSummaryBlock = (text: string) => {
  const plain = String(text || '').replace(/\u0332/g, '');
  return plain.includes(MEETING_SUMMARY_TITLE_EN) || plain.includes(MEETING_SUMMARY_TITLE_HE);
};

// Helper component to handle employee avatar with image error fallback
const EmployeeAvatar: React.FC<{ photo: string | null; name: string; initials: string; avatarBg: string }> = ({ photo, name, initials, avatarBg }) => {
  const [imageError, setImageError] = React.useState(false);
  
  if (photo && !imageError) {
    return (
      <img
        src={photo}
        alt={name}
        className="w-11 h-11 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-full object-cover shadow-md"
        onError={() => setImageError(true)}
      />
    );
  }
  
  return (
    <div className={`w-11 h-11 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-full flex items-center justify-center font-bold shadow-md ${avatarBg} text-white text-base sm:text-lg`}>
      {initials}
    </div>
  );
};

const InteractionsTab: React.FC<ClientTabProps> = ({
  client,
  onClientUpdate,
  interactionsCache,
  onInteractionsCacheUpdate,
  onInteractionCountUpdate,
  onFlaggedConversationCountUpdate,
  onSwitchClientTab,
  allEmployees: allEmployeesProp = [],
}) => {
  const debugInteractionsRenderStart = performance.now();
  // #region agent log
  const debugInteractionsSlowLogs = useRef(0);
  useEffect(() => {
    const ms = Math.round(performance.now() - debugInteractionsRenderStart);
    const first = debugInteractionsSlowLogs.current === 0;
    if ((first || ms > 80) && debugInteractionsSlowLogs.current < 8) {
      debugInteractionsSlowLogs.current += 1;
      fetch('http://127.0.0.1:7749/ingest/9c9678ba-e2f1-4674-912c-04bfd28cdf03',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'c66c1d'},body:JSON.stringify({sessionId:'c66c1d',hypothesisId:'H14',location:'InteractionsTab.tsx:render',message:'interactions render slow',data:{ms,path:window.location.pathname},timestamp:Date.now()})}).catch(()=>{});
    }
  });
  // #endregion
  const { showReconnectModal } = useMailboxReconnect();
  
  if (!client) {
    return <div className="flex justify-center items-center h-32"><span className="loading loading-spinner loading-md text-primary"></span></div>;
  }
  
  // Determine if this is a legacy lead
  const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
  const stopIntakeBecauseEmployeeInteracted = () => {
    void stopIntakeAfterEmployeeInteraction({
      leadId: isLegacyLead ? null : client.id,
      phone: client.phone || client.mobile || null,
      email: client.email || null,
    });
  };
  
  // Prefer a rich cached timeline (with emails). Incomplete session/manual-only snapshots cause a
  // late reorder when emails arrive ~1s later — hold spinner until the full server merge instead.
  const [interactions, setInteractions] = useState<Interaction[]>(() => {
    const initial = readInitialInteractionsFromStorage(
      client?.id,
      interactionsCache,
      (client as any)?.manual_interactions,
    );
    if (initial.length === 0) return [];
    // Only paint immediately when the cache already includes emails (settled timeline).
    if (timelineHasEmailRows(initial)) return initial;
    return [];
  });
  const [timelineAwaitingEmails, setTimelineAwaitingEmails] = useState(() => {
    const initial = readInitialInteractionsFromStorage(
      client?.id,
      interactionsCache,
      (client as any)?.manual_interactions,
    );
    // No data yet, or data without emails → wait for full merge before treating timeline as settled
    return initial.length === 0 || !timelineHasEmailRows(initial);
  });
  
  // Apply parent cache only when it is strictly more complete than local state (never downgrade
  // after a manual add that updated sessionStorage but not yet the parent's cache).
  useEffect(() => {
    if (!interactionsCache || interactionsCache.leadId !== client?.id) return;
    if (interactionsCache.hydratedFromServer === false) return;
    const cachedInteractions = (interactionsCache.interactions || []) as Interaction[];
    // Never inject WhatsApp/manual-only caches — that paints then reshuffles when emails arrive.
    if (!timelineHasEmailRows(cachedInteractions)) return;

    setInteractions((prev) => {
      if (cachedInteractions.length === 0) return prev;
      if (prev.length === 0) return cachedInteractions;
      if (cachedInteractions.length > prev.length) return cachedInteractions;
      return prev;
    });
  }, [interactionsCache, client?.id]);
  
  // Track if we've updated the count on initial load for the current client
  const hasUpdatedInitialCountRef = useRef<string | null>(null);
  /** True after a full DB merge — gates sessionStorage persist and incomplete cache use */
  const timelineHydratedFromServerRef = useRef(false);
  
  const previousHydrationClientIdRef = useRef<string | null>(null);

  // Holds the latest silent timeline reload so the realtime subscription can call it regardless of
  // where fetchInteractions is declared below.
  const fetchInteractionsRef = useRef<((opts?: { bypassCache?: boolean; quiet?: boolean }) => Promise<void> | void) | null>(null);
  const fetchEmailsForModalRef = useRef<(() => Promise<void> | void) | null>(null);
  /** Lead id + known addresses so realtime events can be matched without a server-side filter. */
  const liveLeadMatchRef = useRef<{ id: string; emails: Set<string> }>({
    id: String(client?.id ?? ''),
    emails: new Set<string>(),
  });
  liveLeadMatchRef.current.id = String(client?.id ?? '');
  const emailModalOpenLiveRef = useRef(false);

  const refreshInteractionsLive = () => {
    void fetchInteractionsRef.current?.({ bypassCache: true, quiet: true });
    if (emailModalOpenLiveRef.current) {
      void fetchEmailsForModalRef.current?.();
    }
  };

  // Live updates: new email, WhatsApp, call, or manual interaction for this lead is merged
  // in place. No full-page spinner and no manual refresh.
  useRealtimeRefresh({
    channelName: `interactions-tab-${client?.id ?? 'none'}`,
    enabled: !!client?.id,
    debounceMs: 500,
    tables: [
      { table: 'emails', event: '*', match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current) },
      { table: 'whatsapp_messages', event: '*', match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current) },
      { table: 'lead_manual_interactions', event: '*', match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current) },
      { table: 'leads_leadinteractions', event: '*', match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current) },
      { table: 'call_logs', event: '*', match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current) },
      {
        table: 'leads',
        event: 'UPDATE',
        match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current, { leadsTable: true }),
      },
    ],
    onChange: refreshInteractionsLive,
  });

  // Reset hydration only when switching to a different lead (not on tab remount).
  useEffect(() => {
    const id = client?.id?.toString() ?? null;
    if (client?.id && hasUpdatedInitialCountRef.current !== client.id) {
      hasUpdatedInitialCountRef.current = null;
    }
    if (id !== previousHydrationClientIdRef.current) {
      if (previousHydrationClientIdRef.current) {
        serverTimelineHydratedClients.delete(previousHydrationClientIdRef.current);
      }
      timelineHydratedFromServerRef.current = false;
      previousHydrationClientIdRef.current = id;
      const initial = readInitialInteractionsFromStorage(
        client?.id,
        interactionsCache,
        (client as any)?.manual_interactions,
      );
      const awaiting = initial.length === 0 || !timelineHasEmailRows(initial);
      setTimelineAwaitingEmails(awaiting);
      setInteractionsLoading(awaiting);
      if (awaiting) {
        setInteractions(timelineHasEmailRows(initial) ? initial : []);
      } else if (timelineHasEmailRows(initial)) {
        setInteractions(initial);
      }
    }
  }, [client?.id]);
  
  // Update count on initial mount if interactions were loaded from sessionStorage or cache
  useEffect(() => {
    if (!client?.id) return;
    if (hasUpdatedInitialCountRef.current === client.id) return; // Already updated for this client
    
    if (interactions.length > 0 && onInteractionCountUpdate) {
      // Check if these interactions are from sessionStorage (initial load)
      try {
        const persistedKey = `interactions_${client.id}`;
        const persisted = sessionStorage.getItem(persistedKey);
        if (persisted) {
          try {
            const parsed = JSON.parse(persisted);
            if (Array.isArray(parsed) && parsed.length === interactions.length) {
              // These are from sessionStorage, update count
              interactionsDevLog(`✅ Updating count from initial sessionStorage load: ${interactions.length}`);
              onInteractionCountUpdate(interactions.length);
              hasUpdatedInitialCountRef.current = client.id;
              return;
            }
          } catch (e) {
            // Continue to update count
          }
        }
        
        // Also check cache
        if (interactionsCache && interactionsCache.leadId === client.id) {
          const cachedCount = interactionsCache.count ?? interactions.length;
          interactionsDevLog(`✅ Updating count from initial cache load: ${cachedCount}`);
          onInteractionCountUpdate(cachedCount);
          hasUpdatedInitialCountRef.current = client.id;
          return;
        }
        
        // Fallback: update count from interactions length
        interactionsDevLog(`✅ Updating count from initial interactions: ${interactions.length}`);
        onInteractionCountUpdate(interactions.length);
        hasUpdatedInitialCountRef.current = client.id;
      } catch (e) {
        // sessionStorage not available, but still update count
        if (onInteractionCountUpdate && interactions.length > 0) {
          onInteractionCountUpdate(interactions.length);
          hasUpdatedInitialCountRef.current = client.id;
        }
      }
    }
  }, [interactions.length, client?.id, onInteractionCountUpdate, interactionsCache]);
  
  // Persist interactions to sessionStorage only after a full server merge (avoids saving
  // phase-1 quick timelines that omit emails/WhatsApp and block later refetches).
  useEffect(() => {
    if (!client?.id) {
      interactionsClientIdRef.current = null;
      return;
    }
    if (interactions.length > 0) {
      interactionsClientIdRef.current = client.id.toString();
    }
    if (!timelineHydratedFromServerRef.current || interactions.length === 0) {
      return;
    }
    try {
      const persistedKey = `interactions_${client.id}`;
      sessionStorage.setItem(persistedKey, JSON.stringify(interactions));
    } catch (e) {
      const isQuota = e instanceof DOMException && e.name === 'QuotaExceededError';
      if (isQuota) interactionsDevWarn('SessionStorage full; skipping persist of interactions for this client.');
      else interactionsDevWarn('Failed to persist interactions to sessionStorage:', e);
    }
  }, [interactions, client?.id]);

  // Latest interactions for fetch merge (avoids race: in-flight fetch completes after optimistic manual save)
  const interactionsRef = useRef<Interaction[]>([]);
  useEffect(() => {
    interactionsRef.current = interactions;
  }, [interactions]);
  
  const [employeePhoneMap, setEmployeePhoneMap] = useState<Map<string, string>>(new Map()); // phone/ext -> display_name
  const [employeePhotoMap, setEmployeePhotoMap] = useState<Map<string, string>>(new Map()); // display_name -> photo_url
  
  // Use employees from prop (loaded in parent) or fallback to local state
  const [allEmployees, setAllEmployees] = useState<any[]>(allEmployeesProp);
  
  // Update local employees state when prop changes (employees are loaded in parent)
  useEffect(() => {
    if (allEmployeesProp && allEmployeesProp.length > 0) {
      setAllEmployees(allEmployeesProp);
    }
  }, [allEmployeesProp]);

  // Helper function to get employee display name from ID (similar to RolesTab)
  const getEmployeeDisplayName = useMemo(() => {
    return (employeeId: string | number | null | undefined, employees: any[] = allEmployees) => {
      if (!employeeId || employeeId === '---' || employeeId === null || employeeId === undefined) return '---';

      // Convert employeeId to number for comparison
      const idAsNumber = typeof employeeId === 'string' ? parseInt(employeeId, 10) : Number(employeeId);

      if (isNaN(idAsNumber)) {
        // If not a number, assume it's already a display name
        return String(employeeId);
      }

      // Find employee by ID - try both string and number comparison
      const employee = employees.find((emp: any) => {
        const empId = typeof emp.id === 'string' ? parseInt(emp.id, 10) : Number(emp.id);
        return !isNaN(empId) && empId === idAsNumber;
      });

      if (employee && employee.display_name) {
        return employee.display_name;
      }

      return '---';
    };
  }, [allEmployees]);
  const [editIndex, setEditIndex] = useState<number|null>(null);
  const [editData, setEditData] = useState({ date: '', time: '', content: '', observation: '', length: '', direction: 'out' as 'in' | 'out' });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [contactDrawerOpen, setContactDrawerOpen] = useState(false);
  const [emailDropActive, setEmailDropActive] = useState(false);
  const [importingEmailFile, setImportingEmailFile] = useState(false);
  const [emailImportQueue, setEmailImportQueue] = useState<Array<{
    fileName: string;
    parsed: ParsedEmailFile;
    fields: ManualEmailFromFile;
  }>>([]);
  const [emailImportDate, setEmailImportDate] = useState('');
  const [emailImportTime, setEmailImportTime] = useState('');
  const [savingEmailImport, setSavingEmailImport] = useState(false);
  const emailDropDepthRef = useRef(0);
  const emailFileInputRef = useRef<HTMLInputElement | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [newContact, setNewContact] = useState({
    method: 'email',
    date: '',
    time: '',
    length: '',
    content: '',
    observation: '',
    direction: 'out', // 'out' = we contacted client, 'in' = client contacted us
    contact_id: null as number | null,
    contact_name: '', // For display
  });
  const [manualInteractionContacts, setManualInteractionContacts] = useState<Array<{ id: number; name: string; email?: string | null; phone?: string | null; mobile?: string | null }>>([]);
  const { user, userFullName } = useAuthContext();
  const userId = user?.id ?? null;
  const userEmail = user?.email ?? null;
  const [publicUserId, setPublicUserId] = useState<string | null>(null);
  /** conversationFlagKey → metadata (own flags only; RLS). */
  const [conversationFlagMeta, setConversationFlagMeta] = useState<Map<string, ContentFlagMeta>>(
    () => new Map()
  );
  /** lead_field_key → metadata (own flags; RLS). */
  const [leadFieldFlagMeta, setLeadFieldFlagMeta] = useState<Map<string, ContentFlagMeta>>(() => new Map());
  const [flagTypes, setFlagTypes] = useState<FlagTypeRow[]>([]);
  const [flaggedItemsModalOpen, setFlaggedItemsModalOpen] = useState(false);
  const [attachmentsModalOpen, setAttachmentsModalOpen] = useState(false);
  const [attachmentViewerOpen, setAttachmentViewerOpen] = useState(false);
  const [attachmentViewerDocs, setAttachmentViewerDocs] = useState<DocumentViewerItem[]>([]);
  const [attachmentViewerIndex, setAttachmentViewerIndex] = useState(0);
  const attachmentViewerBlobUrlsRef = useRef<string[]>([]);
  const attachmentViewerGenerationRef = useRef(0);
  const [pendingFlagDelete, setPendingFlagDelete] = useState<
    | null
    | { kind: 'lead_field'; leadFieldKey: string; label: string }
    | { kind: 'conversation'; row: any; label: string }
    | { kind: 'rmq'; flagId: string; label: string }
  >(null);
  /** RMQ chat messages flagged to this lead (all users). */
  const [rmqLeadMessageFlags, setRmqLeadMessageFlags] = useState<RmqMessageLeadFlagWithPreview[]>([]);

  const [pinnedInteractionKeys, setPinnedInteractionKeys] = useState<Set<string>>(() => new Set());

  // Allow ClientHeader (and other components) to open the exact same modal instance.
  useEffect(() => {
    const handler = () => setFlaggedItemsModalOpen(true);
    window.addEventListener('rmq:open-flagged-conversations', handler as EventListener);
    return () => {
      window.removeEventListener('rmq:open-flagged-conversations', handler as EventListener);
    };
  }, []);

  const leadPinnedIdentity = useMemo(() => resolveLeadPinnedIdentity(client), [client.id, client.lead_type]);

  const refreshPinnedInteractionKeys = useCallback(async () => {
    if (!leadPinnedIdentity) {
      setPinnedInteractionKeys(new Set());
      return;
    }
    const rows = await fetchLeadPinnedInteractions(supabase, leadPinnedIdentity);
    setPinnedInteractionKeys(
      new Set(rows.map((row) => pinnedInteractionKey(row.channel, row.external_id))),
    );
  }, [leadPinnedIdentity]);

  useEffect(() => {
    void refreshPinnedInteractionKeys();
  }, [refreshPinnedInteractionKeys]);

  useEffect(() => {
    const handler = () => {
      void refreshPinnedInteractionKeys();
    };
    window.addEventListener(PINNED_INTERACTIONS_CHANGED_EVENT, handler as EventListener);
    return () => {
      window.removeEventListener(PINNED_INTERACTIONS_CHANGED_EVENT, handler as EventListener);
    };
  }, [refreshPinnedInteractionKeys]);
  const [mailboxStatus, setMailboxStatus] = useState<{ connected: boolean; mailbox?: string | null; lastSyncedAt?: string | null }>({
    connected: false,
    mailbox: null,
    lastSyncedAt: null,
  });
  const [isMailboxLoading, setIsMailboxLoading] = useState(false);
  const [mailboxError, setMailboxError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setPublicUserId(null);
      return;
    }
    let cancelled = false;
    void fetchPublicUserId(supabase, userId).then((id) => {
      if (!cancelled) setPublicUserId(id);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (!publicUserId || !client?.id) {
      setLeadFieldFlagMeta(new Map());
      return;
    }
    const isLegacyByType = client.lead_type === 'legacy' || String(client.id).startsWith('legacy_');
    const rawId = String(client.id);
    const legacyId = isLegacyByType ? Number.parseInt(rawId.replace(/^legacy_/, ''), 10) : null;
    const newUuid = !isLegacyByType && client.id != null ? String(client.id) : null;

    let cancelled = false;
    void fetchLeadFieldFlagsForLead(supabase, publicUserId, {
      newLeadId: newUuid || undefined,
      legacyLeadId: legacyId != null && !Number.isNaN(legacyId) ? legacyId : undefined,
      allUsers: true,
    }).then((map) => {
      if (!cancelled) setLeadFieldFlagMeta(map);
    });
    return () => {
      cancelled = true;
    };
  }, [publicUserId, client?.id, client?.lead_type]);

  useEffect(() => {
    if (!client?.id) {
      setRmqLeadMessageFlags([]);
      return;
    }
    const raw = String(client.id);
    const isLegacy =
      client.lead_type === 'legacy' ||
      raw.startsWith('legacy_') ||
      (raw !== '' && !raw.includes('-') && /^\d+$/.test(raw));
    const legacyId = isLegacy ? Number.parseInt(raw.replace(/^legacy_/, ''), 10) : null;
    const newUuid = !isLegacy && raw.includes('-') ? raw : null;
    let cancelled = false;
    void fetchRmqMessageFlagsForLead(supabase, {
      newLeadId: newUuid || undefined,
      legacyLeadId: legacyId != null && !Number.isNaN(legacyId) ? legacyId : undefined,
    }).then(rows => {
      if (!cancelled) setRmqLeadMessageFlags(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [client?.id, client?.lead_type]);

  const goToFlaggedExpertOpinion = () => {
    setFlaggedItemsModalOpen(false);
    onSwitchClientTab?.('expert');
    window.setTimeout(() => {
      document.getElementById('expert-opinion-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 400);
  };

  const goToFlaggedHandlerOpinion = () => {
    setFlaggedItemsModalOpen(false);
    onSwitchClientTab?.('expert');
    window.setTimeout(() => {
      document.getElementById('handler-opinion-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 400);
  };

  const openRmqFlaggedMessage = useCallback((rmqRow: RmqMessageLeadFlagWithPreview) => {
    setFlaggedItemsModalOpen(false);
    window.dispatchEvent(
      new CustomEvent('rmq:open-conversation-message', {
        detail: { conversationId: rmqRow.conversation_id, messageId: rmqRow.message_id },
      })
    );
  }, []);

  const deleteLeadFieldFlag = useCallback(
    async (leadFieldKey: string) => {
      try {
        if (!publicUserId) {
          toast.error('Please sign in to manage flags.');
          return;
        }
        const rawId = String(client.id);
        const legacyId = isLegacyLead ? Number.parseInt(rawId.replace(/^legacy_/, ''), 10) : undefined;
        const newLeadId = !isLegacyLead ? String(client.id) : undefined;
        const { error } = await deleteLeadFieldFlagsForAllUsers(
          supabase,
          { newLeadId, legacyLeadId: legacyId != null && !Number.isNaN(legacyId) ? legacyId : undefined },
          leadFieldKey
        );
        if (error) throw error;
        setLeadFieldFlagMeta((prev) => {
          const next = new Map(prev);
          next.delete(leadFieldKey);
          return next;
        });
        toast.success('Flag deleted');
      } catch (e) {
        console.error('deleteLeadFieldFlag failed', e);
        toast.error('Failed to delete flag');
      }
    },
    [publicUserId, client?.id, isLegacyLead]
  );

  const deleteConversationFlag = useCallback(
    async (row: any) => {
      try {
        if (!publicUserId) {
          toast.error('Please sign in to manage flags.');
          return;
        }
        const t = interactionRowToConversationFlag(row, isLegacyLead);
        if (!t) return;
        const { error } = await deleteConversationFlagsForAllUsers(supabase, t);
        if (error) throw error;
        const key = conversationFlagKey(t);
        setConversationFlagMeta((prev) => {
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
        toast.success('Flag deleted');
      } catch (e) {
        console.error('deleteConversationFlag failed', e);
        toast.error('Failed to delete flag');
      }
    },
    [publicUserId, isLegacyLead]
  );

  useEffect(() => {
    let cancelled = false;
    void fetchFlagTypes(supabase).then((rows) => {
      if (!cancelled) setFlagTypes(rows);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const location = useLocation();
  const navigate = useNavigate();
  const [emails, setEmails] = useState<any[]>([]);
  const emailsRef = useRef<any[]>([]);
  emailsRef.current = emails;
  const emailBodyHydrateFailedRef = useRef<Set<string>>(new Set());
  const clientRef = useRef(client);
  clientRef.current = client;
  const fetchEmailsForModalSeqRef = useRef(0);
  const [emailsLoading, setEmailsLoading] = useState(false);
  const [emailSearchQuery, setEmailSearchQuery] = useState('');
  const [interactionsLoading, setInteractionsLoading] = useState(
    () => {
      const initial = readInitialInteractionsFromStorage(
        client?.id,
        interactionsCache,
        (client as any)?.manual_interactions,
      );
      // Show spinner until we have a settled timeline that already includes emails
      return initial.length === 0 || !timelineHasEmailRows(initial);
    }
  );
  const [showCompose, setShowCompose] = useState(false);
  const [showEmailSentModal, setShowEmailSentModal] = useState(false);
  const [composeSideFilter, setComposeSideFilter] = useState<'all' | 'incoming' | 'outgoing'>('incoming');
  const [composeSideSearch, setComposeSideSearch] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  /** When set, send uses Outlook createReply so the message stays on this conversation. */
  const [composeReplyTarget, setComposeReplyTarget] = useState<{
    messageId: string;
    mode: 'reply' | 'replyAll';
  } | null>(null);
  const [composeBody, setComposeBodyState] = useState('');
  const [composeBodyIsRTL, setComposeBodyIsRTL] = useState(false);
  const composeEditorRef = useRef<ReturnType<typeof useEditor>>(null);
  const syncingComposeEditorRef = useRef(false);
  const composeDirUserOverrideRef = useRef(false);
  const [, setComposeEditorUiTick] = useState(0);
  const bumpComposeEditorUi = useCallback(() => setComposeEditorUiTick(n => n + 1), []);
  const [composeToRecipients, setComposeToRecipients] = useState<string[]>([]);
  const [composeCcRecipients, setComposeCcRecipients] = useState<string[]>([]);
  const [showComposeCcField, setShowComposeCcField] = useState(false);
  const [composeToInput, setComposeToInput] = useState('');
  const [composeCcInput, setComposeCcInput] = useState('');
  const [composeRecipientError, setComposeRecipientError] = useState<string | null>(null);
  
  // Employee autocomplete state for compose
  const [composeEmployees, setComposeEmployees] = useState<Array<{ email: string; name: string }>>([]);
  const [composeToSuggestions, setComposeToSuggestions] = useState<
    Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>
  >([]);
  const [composeCcSuggestions, setComposeCcSuggestions] = useState<
    Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>
  >([]);
  const [showComposeToSuggestions, setShowComposeToSuggestions] = useState(false);
  const [showComposeCcSuggestions, setShowComposeCcSuggestions] = useState(false);
  const composeToSuggestionsRef = useRef<HTMLDivElement>(null);
  const composeCcSuggestionsRef = useRef<HTMLDivElement>(null);
  const composeRecipientSearchSeqRef = useRef(0);
  const composeRecipientSearchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!showCompose) setShowComposeCcField(false);
  }, [showCompose]);

  useEffect(() => {
    if (!showCompose || !client?.id) {
      setComposeMeetingSummary('');
      return;
    }
    let cancelled = false;
    const loadMeetingSummary = async () => {
      const isLegacy = client.lead_type === 'legacy' || String(client.id).startsWith('legacy_');
      const query = supabase
        .from('meetings')
        .select('meeting_summary_notes, meeting_brief')
        .order('meeting_date', { ascending: false })
        .limit(1);
      const { data, error } = isLegacy
        ? await query.eq('legacy_lead_id', String(client.id).replace(/^legacy_/i, ''))
        : await query.eq('client_id', client.id);
      if (cancelled) return;
      if (error || !data?.[0]) {
        setComposeMeetingSummary('');
        return;
      }
      const text =
        String(data[0].meeting_summary_notes ?? '').trim() ||
        String(data[0].meeting_brief ?? '').trim();
      setComposeMeetingSummary(cleanMeetingBriefText(text));
    };
    void loadMeetingSummary();
    return () => {
      cancelled = true;
    };
  }, [showCompose, client?.id, client?.lead_type]);
  
  // State for lead contacts (all contacts associated with the client)
  const [leadContacts, setLeadContacts] = useState<ContactInfo[]>([]);

  useEffect(() => {
    const emails = new Set<string>();
    const add = (value?: string | null) => {
      const normalized = String(value || '').trim().toLowerCase();
      if (normalized.includes('@')) emails.add(normalized);
    };
    add(client?.email);
    add((client as { secondary_email?: string | null })?.secondary_email);
    for (const contact of leadContacts) add(contact.email);
    liveLeadMatchRef.current = { id: String(client?.id ?? ''), emails };
  }, [client?.id, client?.email, leadContacts]);
  const leadContactsRef = useRef<ContactInfo[]>([]);
  useEffect(() => {
    leadContactsRef.current = leadContacts;
  }, [leadContacts]);
  const [selectedContactId, setSelectedContactId] = useState<number | null>(null);
  const [showComposeLinkForm, setShowComposeLinkForm] = useState(false);
  const [mobileComposeToolsOpen, setMobileComposeToolsOpen] = useState(false);
  const mobileComposeToolsRef = useRef<HTMLDivElement>(null);
  const [composeMoreMenuOpen, setComposeMoreMenuOpen] = useState(false);
  const [composeMoreMenuPos, setComposeMoreMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const composeMoreMenuRef = useRef<HTMLDivElement>(null);
  const composeMoreMenuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!mobileComposeToolsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!mobileComposeToolsRef.current?.contains(event.target as Node)) {
        setMobileComposeToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [mobileComposeToolsOpen]);
  useEffect(() => {
    if (!composeMoreMenuOpen) return;
    const syncPos = () => {
      const btn = composeMoreMenuButtonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      setComposeMoreMenuPos({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 240)),
        bottom: Math.max(8, window.innerHeight - rect.top + 8),
      });
    };
    syncPos();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (composeMoreMenuRef.current?.contains(target)) return;
      if (composeMoreMenuButtonRef.current?.contains(target)) return;
      setComposeMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setComposeMoreMenuOpen(false);
    };
    window.addEventListener('resize', syncPos);
    window.addEventListener('scroll', syncPos, true);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', syncPos);
      window.removeEventListener('scroll', syncPos, true);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [composeMoreMenuOpen]);
  const [composeLinkLabel, setComposeLinkLabel] = useState('');
  const [composeLinkUrl, setComposeLinkUrl] = useState('');
  const [insertingComposeContractLink, setInsertingComposeContractLink] = useState(false);
  const [composeMeetingSummary, setComposeMeetingSummary] = useState('');
  
  // Lead contacts modal state
  const [showComposeContactsModal, setShowComposeContactsModal] = useState(false);
  const [composeLeadContacts, setComposeLeadContacts] = useState<ContactInfo[]>([]);
  const [composeSelectedContactIds, setComposeSelectedContactIds] = useState<Set<number>>(new Set());
  const [loadingComposeContacts, setLoadingComposeContacts] = useState(false);
  
  const [composeTemplates, setComposeTemplates] = useState<EmailTemplate[]>([]);
  const [composeTemplateSearch, setComposeTemplateSearch] = useState('');
  const [composeTemplateDropdownOpen, setComposeTemplateDropdownOpen] = useState(false);
  const [selectedComposeTemplateId, setSelectedComposeTemplateId] = useState<number | null>(null);
  const composeTemplateDropdownRef = useRef<HTMLDivElement | null>(null);
  
  // Template filters
  const [composeTemplateLanguageFilter, setComposeTemplateLanguageFilter] = useState<string | null>(null);
  const [composeTemplatePlacementFilter, setComposeTemplatePlacementFilter] = useState<number | null>(null);
  const [availableLanguages, setAvailableLanguages] = useState<Array<{ id: string; name: string }>>([]);
  const [availablePlacements, setAvailablePlacements] = useState<Array<{ id: number; name: string }>>([]);
  const [sending, setSending] = useState(false);
  const composeEditor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: false, paragraph: false }),
      AutoDirParagraph,
      Underline,
      TextStyle,
      FontSize,
      Highlight.configure({ multicolor: true }),
      ComposeAiRainbow,
      JumpHighlightExtension,
      TextAlign.configure({ types: ['paragraph'] }),
      TiptapLink.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          class: 'text-[#4218CC] underline',
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      ContractLinkPreview,
      Placeholder.configure({ placeholder: 'Type your message...' }),
    ],
    content: '',
    editorProps: {
      attributes: {
        class:
          'interactions-compose-editor min-h-[240px] outline-none text-[15px] leading-relaxed text-gray-900',
        dir: 'auto',
      },
    },
    onUpdate: ({ editor: next }) => {
      if (syncingComposeEditorRef.current) return;
      const html = next.getHTML();
      setComposeBodyState(html);
      if (!composeDirUserOverrideRef.current) {
        const plain = htmlToPlainEmail(html);
        // Use last non-empty line so Enter / blank paragraphs don't flip direction.
        const lines = plain.split(/\n/);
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
          setComposeBodyIsRTL(hebrew > 0 && hebrew >= latin);
        }
      }
      bumpComposeEditorUi();
    },
    onSelectionUpdate: () => bumpComposeEditorUi(),
    onTransaction: () => bumpComposeEditorUi(),
  });
  composeEditorRef.current = composeEditor;

  useEffect(() => {
    const ed = composeEditor;
    if (!ed) return;
    const dom = ed.view.dom as HTMLElement;
    // Keep plaintext bidi so each paragraph places punctuation correctly.
    dom.setAttribute('dir', 'auto');
    dom.style.direction = '';
    dom.style.textAlign = '';
    dom.style.unicodeBidi = 'plaintext';
  }, [composeEditor]);

  const setComposeParagraphDir = useCallback(
    (dir: 'ltr' | 'rtl') => {
      composeDirUserOverrideRef.current = true;
      setComposeBodyIsRTL(dir === 'rtl');
      composeEditor
        ?.chain()
        .focus()
        .updateAttributes('paragraph', { dir })
        .unsetTextAlign()
        .run();
    },
    [composeEditor],
  );

  const setComposeBody = useCallback((
    next: string | ((prev: string) => string),
    meta?: ComposeAiTypewriteBodyMeta,
  ) => {
    setComposeBodyState(prev => {
      const raw = typeof next === 'function' ? next(prev) : next;
      // On finalize (no typing meta), re-apply CRM link shortening so bare URLs /
      // markdown become clickable anchors or contract preview cards again.
      const prepared =
        typeof meta?.typingFrom === 'number' ||
        /<(?:p|div|table|ul|ol|h[1-6])\b/i.test(raw)
          ? raw
          : shortenCrmLinksInEmailDraft(raw);
      const html =
        typeof meta?.typingFrom === 'number'
          ? plainTextToEditorHtmlWithTypingRange(prepared, meta.typingFrom)
          : plainTextToEditorHtml(prepared);
      const ed = composeEditorRef.current;
      if (ed) {
        syncingComposeEditorRef.current = true;
        ed.commands.setContent(html || '');
        syncingComposeEditorRef.current = false;
      }
      return html;
    });
  }, []);

  useEffect(() => {
    composeEditor?.setEditable(!sending);
  }, [composeEditor, sending]);

  const composeBodyEmpty = isComposeBodyEmpty(composeBody);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const isEmailModalOpenRef = useRef(false);
  isEmailModalOpenRef.current = isEmailModalOpen;
  emailModalOpenLiveRef.current = isEmailModalOpen;
  const [composeAttachments, setComposeAttachments] = useState<{ name: string; contentType: string; contentBytes: string }[]>([]);
  const [downloadingAttachments, setDownloadingAttachments] = useState<Record<string, boolean>>({});
  const [activeEmailId, setActiveEmailId] = useState<string | null>(null);
  const [selectedEmailForView, setSelectedEmailForView] = useState<any | null>(null);
  /** Refs mirror state for async fetch completion — fetchEmailsForModal's useCallback must not read stale selectedEmailForView/activeEmailId from closure */
  const activeEmailIdRef = useRef<string | null>(null);
  const selectedEmailForViewRef = useRef<any | null>(null);
  activeEmailIdRef.current = activeEmailId;
  selectedEmailForViewRef.current = selectedEmailForView;
  const [activeInteraction, setActiveInteraction] = useState<Interaction | null>(null);
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);
  const [isWhatsAppOpen, setIsWhatsAppOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [showEmailDetail, setShowEmailDetail] = useState(false);
  const [showContactSelector, setShowContactSelector] = useState(false);
  const [showContactSelectorForEmail, setShowContactSelectorForEmail] = useState(false);
  const contactActionsRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const [showFloatingContactButtons, setShowFloatingContactButtons] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [selectedContactForWhatsApp, setSelectedContactForWhatsApp] = useState<{
    contact: ContactInfo;
    leadId: string | number;
    leadType: 'legacy' | 'new';
  } | null>(null);
  // Use a ref to store the contact immediately (before state updates)
  const selectedContactForWhatsAppRef = useRef<{
    contact: ContactInfo;
    leadId: string | number;
    leadType: 'legacy' | 'new';
  } | null>(null);
  const [selectedContactForEmail, setSelectedContactForEmail] = useState<{
    contact: ContactInfo;
    leadId: string | number;
    leadType: 'legacy' | 'new';
  } | null>(null);
  const selectedContactForEmailRef = useRef(selectedContactForEmail);
  selectedContactForEmailRef.current = selectedContactForEmail;
  const [whatsAppInput, setWhatsAppInput] = useState("");
  const [currentUserFullName, setCurrentUserFullName] = useState<string | null>(null);
  const userFullNameLoadedRef = useRef(false);

  // Track optimistic updates for manual interactions to prevent overwrites
  const optimisticUpdatesRef = useRef<Map<string | number, {
    date: string;
    time: string;
    raw_date: string;
  }>>(new Map());
  const [bodyFocused, setBodyFocused] = useState(false);
  const [footerHeight, setFooterHeight] = useState(72);
  const [composeOverlayOpen, setComposeOverlayOpen] = useState(false);
  const quillRef = useRef<ReactQuill>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeWhatsAppId, setActiveWhatsAppId] = useState<string | null>(null);
  const [selectedMedia, setSelectedMedia] = useState<{url: string, type: 'image' | 'video', caption?: string} | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  
  // AI suggestions state for email compose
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
  const formattedLastSync = useMemo(() => {
    if (!mailboxStatus.lastSyncedAt) return null;
    try {
      return new Date(mailboxStatus.lastSyncedAt).toLocaleString();
    } catch (error) {
      return null;
    }
  }, [mailboxStatus.lastSyncedAt]);

  const refreshMailboxStatus = useCallback(async () => {
    if (!userId) {
      setMailboxStatus({ connected: false, mailbox: null, lastSyncedAt: null });
      return;
    }
    try {
      setIsMailboxLoading(true);
      setMailboxError(null);
      const status = await getMailboxStatus(userId);
      // Only update status if we got a valid response
      // Don't set connected to false on errors - keep previous state to avoid false negatives
      if (status !== null && status !== undefined) {
      setMailboxStatus({
        connected: Boolean(status?.connected),
        mailbox: status?.mailbox || status?.displayName || null,
        lastSyncedAt: status?.lastSyncedAt || status?.last_synced_at || null,
      });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load mailbox status';
      setMailboxError(message);
      console.error('Mailbox status error:', error);
      // Don't set connected to false on error - might be a transient network issue
      // Only set to false if we explicitly get a 401 or "not connected" response
      const statusCode = (error as any).statusCode;
      if (statusCode === 401 || message.toLowerCase().includes('not connected')) {
        setMailboxStatus(prev => ({ ...prev, connected: false }));
      }
    } finally {
      setIsMailboxLoading(false);
    }
  }, [userId]);

  // Mobile detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Reset email detail view when modal closes
  useEffect(() => {
    if (!isEmailModalOpen) {
      setShowEmailDetail(false);
      setSelectedEmailForView(null);
    }
  }, [isEmailModalOpen]);

  const mailboxStatusRequestedRef = useRef(false);
  const isMountedRef = useRef(true);
  useEffect(() => {
    // Reset to true on mount
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Refresh mailbox status when client changes (to ensure fresh status for each lead)
  useEffect(() => {
    if (client?.id && userId) {
      // Reset the ref when client changes so status can be refreshed
      mailboxStatusRequestedRef.current = false;
      // Refresh status when switching between leads
      refreshMailboxStatus();
    }
  }, [client?.id, userId, refreshMailboxStatus]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('msal') === 'success') {
      const connectedMailbox = params.get('mailbox');
      toast.success(connectedMailbox ? `Mailbox ${connectedMailbox} connected` : 'Mailbox connected');
      params.delete('msal');
      params.delete('mailbox');
      const newSearch = params.toString();
      const newUrl = `${location.pathname}${newSearch ? `?${newSearch}` : ''}`;
      window.history.replaceState({}, '', newUrl);
      mailboxStatusRequestedRef.current = false;
      refreshMailboxStatus();

      if (userId) {
        void runMailboxCatchUpSync(userId).catch((e) => {
          console.warn('Post-mailbox-connect: subscription or sync failed', e);
        });
      }
    }
  }, [location.pathname, location.search, refreshMailboxStatus, userId]);

  const handleMailboxConnect = useCallback(async () => {
    if (!userId) {
      toast.error('Please sign in to connect your mailbox.');
      return;
    }
    try {
      setIsMailboxLoading(true);
      const redirectTo = `${window.location.origin}${location.pathname}${location.search}`;
      const url = await getMailboxLoginUrl(userId, redirectTo);
      const popup = window.open(url, '_blank', 'width=640,height=780');
      if (!popup) {
        window.location.href = url;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to initiate mailbox connection';
      toast.error(message);
      console.error('Mailbox connect error:', error);
    } finally {
      setIsMailboxLoading(false);
    }
  }, [userId, location.pathname]);

  const filteredComposeTemplates = useMemo(() => {
    let filtered = composeTemplates;
    
    // Filter by language
    if (composeTemplateLanguageFilter) {
      filtered = filtered.filter(template => template.languageId === composeTemplateLanguageFilter);
    }
    
    // Filter by placement
    if (composeTemplatePlacementFilter !== null) {
      filtered = filtered.filter(template => template.placementId === composeTemplatePlacementFilter);
    }
    
    // Filter by search query
    const query = composeTemplateSearch.trim().toLowerCase();
    if (query) {
      filtered = filtered.filter(template => template.name.toLowerCase().includes(query));
    }
    
    return filtered;
  }, [composeTemplates, composeTemplateSearch, composeTemplateLanguageFilter, composeTemplatePlacementFilter]);

  const pushComposeRecipient = (list: string[], address: string) => {
    const normalized = address.trim();
    if (!normalized) return;
    if (!emailRegex.test(normalized)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!list.some(item => item.toLowerCase() === normalized.toLowerCase())) {
      list.push(normalized);
    }
  };

  const addComposeRecipient = (type: 'to' | 'cc', rawValue: string) => {
    const value = rawValue.trim().replace(/[;,]+$/, '');
    if (!value) return;
    try {
      if (type === 'to') {
        const updated = [...composeToRecipients];
        pushComposeRecipient(updated, value);
        setComposeToRecipients(updated);
        setComposeToInput('');
        setShowComposeToSuggestions(false);
        setComposeToSuggestions([]);
      } else {
        const updated = [...composeCcRecipients];
        pushComposeRecipient(updated, value);
        setComposeCcRecipients(updated);
        setComposeCcInput('');
        setShowComposeCcSuggestions(false);
        setComposeCcSuggestions([]);
      }
      setComposeRecipientError(null);
    } catch (error) {
      setComposeRecipientError((error as Error).message);
    }
  };

  const removeComposeRecipient = (type: 'to' | 'cc', email: string) => {
    if (type === 'to') {
      setComposeToRecipients(prev => prev.filter(item => item !== email));
    } else {
      setComposeCcRecipients(prev => prev.filter(item => item !== email));
    }
  };

  const getComposeSelectedEmails = useCallback(
    () => [...composeToRecipients, ...composeCcRecipients],
    [composeToRecipients, composeCcRecipients],
  );

  /** Instant local matches (this lead + team) while the DB search catches up. */
  const searchComposeRecipientsLocal = useCallback(
    (
      searchText: string,
    ): Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }> => {
      if (!searchText || searchText.trim().length < 1) return [];

      const searchLower = searchText.trim().toLowerCase();
      const selected = new Set(getComposeSelectedEmails().map((email) => email.toLowerCase()));
      const matchesQuery = (name: string, email: string) =>
        name.toLowerCase().includes(searchLower) || email.toLowerCase().includes(searchLower);
      const currentLeadNumber =
        client?.lead_number != null ? String(client.lead_number).trim() || null : null;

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

      pushContact(client?.email, client?.name);
      for (const contact of leadContacts) {
        pushContact(contact.email, contact.name);
      }

      const teamResults = composeEmployees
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
      client?.email,
      client?.lead_number,
      client?.name,
      composeEmployees,
      getComposeSelectedEmails,
      leadContacts,
    ],
  );

  const applyComposeRecipientSuggestions = useCallback(
    (
      type: 'to' | 'cc',
      results: Array<{ email: string; name: string; kind: 'contact' | 'team'; leadNumber?: string | null }>,
    ) => {
      if (type === 'to') {
        setComposeToSuggestions(results);
        setShowComposeToSuggestions(results.length > 0);
      } else {
        setComposeCcSuggestions(results);
        setShowComposeCcSuggestions(results.length > 0);
      }
    },
    [],
  );

  const runComposeRecipientSearch = useCallback(
    (searchText: string, type: 'to' | 'cc') => {
      const trimmed = searchText.trim();
      if (!trimmed) {
        applyComposeRecipientSuggestions(type, []);
        return;
      }

      // Show local hits immediately
      const local = searchComposeRecipientsLocal(trimmed);
      applyComposeRecipientSuggestions(type, local);

      if (composeRecipientSearchTimerRef.current) {
        window.clearTimeout(composeRecipientSearchTimerRef.current);
      }
      const seq = ++composeRecipientSearchSeqRef.current;
      composeRecipientSearchTimerRef.current = window.setTimeout(() => {
        void (async () => {
          const selected = getComposeSelectedEmails();
          const dbHits = await searchContactsWithEmail(trimmed, {
            limit: 10,
            excludeEmails: selected,
          });
          if (seq !== composeRecipientSearchSeqRef.current) return;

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
          // Keep team matches that the DB search would not return
          for (const row of local.filter((item) => item.kind === 'team')) {
            const key = row.email.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(row);
          }
          applyComposeRecipientSuggestions(type, merged.slice(0, 10));
        })();
      }, 220);
    },
    [
      applyComposeRecipientSuggestions,
      getComposeSelectedEmails,
      searchComposeRecipientsLocal,
    ],
  );

  const handleComposeRecipientKeyDown = (type: 'to' | 'cc') => (event: React.KeyboardEvent<HTMLInputElement>) => {
    const value = type === 'to' ? composeToInput : composeCcInput;
    const suggestions = type === 'to' ? composeToSuggestions : composeCcSuggestions;
    const showSuggestions = type === 'to' ? showComposeToSuggestions : showComposeCcSuggestions;
    
    if (event.key === 'ArrowDown' && showSuggestions && suggestions.length > 0) {
      event.preventDefault();
      // Select first suggestion
      const firstSuggestion = suggestions[0];
      if (firstSuggestion) {
        addComposeRecipient(type, firstSuggestion.email);
      }
      return;
    }
    
    if (event.key === 'Escape') {
      if (type === 'to') {
        setShowComposeToSuggestions(false);
      } else {
        setShowComposeCcSuggestions(false);
      }
      return;
    }
    
    const keys = ['Enter', ',', ';'];
    if (keys.includes(event.key)) {
      event.preventDefault();
      if (value.trim()) {
        addComposeRecipient(type, value);
      }
    } else if (event.key === 'Backspace' && !value) {
      if (type === 'to' && composeToRecipients.length > 0) {
        setComposeToRecipients(prev => prev.slice(0, -1));
      }
      if (type === 'cc' && composeCcRecipients.length > 0) {
        setComposeCcRecipients(prev => prev.slice(0, -1));
      }
    }
  };

  const renderComposeRecipients = (type: 'to' | 'cc') => {
    const items = type === 'to' ? composeToRecipients : composeCcRecipients;
    const value = type === 'to' ? composeToInput : composeCcInput;
    const setValue = type === 'to' ? setComposeToInput : setComposeCcInput;
    const placeholder = type === 'to' ? 'Add recipient and press Enter' : 'Add CC and press Enter';
    const suggestions = type === 'to' ? composeToSuggestions : composeCcSuggestions;
    const showSuggestions = type === 'to' ? showComposeToSuggestions : showComposeCcSuggestions;
    const suggestionsRef = type === 'to' ? composeToSuggestionsRef : composeCcSuggestionsRef;

    return (
      <div className="relative">
        <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-0 py-2">
          {items.map(email => (
            <span key={`${type}-${email}`} className="bg-primary/10 text-primary px-2 py-1 rounded-full text-sm flex items-center gap-1">
              {email}
              <button
                type="button"
                onClick={() => removeComposeRecipient(type, email)}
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
              if (composeRecipientError) {
                setComposeRecipientError(null);
              }
              
              runComposeRecipientSearch(newValue, type);
            }}
            onFocus={() => {
              if (value.trim().length > 0) {
                runComposeRecipientSearch(value, type);
              }
            }}
            onBlur={() => {
              // Delay hiding to allow clicking on suggestions
              setTimeout(() => {
                if (type === 'to') {
                  setShowComposeToSuggestions(false);
                } else {
                  setShowComposeCcSuggestions(false);
                }
              }, 200);
            }}
            onKeyDown={handleComposeRecipientKeyDown(type)}
            placeholder={placeholder}
          />
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => addComposeRecipient(type, value)}
            disabled={!value.trim()}
          >
            <PlusIcon className="w-3 h-3" />
          </button>
          {type === 'to' && !showComposeCcField && composeCcRecipients.length === 0 && (
            <button
              type="button"
              className={`${COMPOSE_CC_TOGGLE_CLASS} ml-auto`}
              onClick={() => setShowComposeCcField(true)}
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
                    addComposeRecipient(type, suggestion.email);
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

  const handleCancelComposeLink = () => {
    setShowComposeLinkForm(false);
    setComposeLinkLabel('');
    setComposeLinkUrl('');
  };

  const handleInsertComposeLink = () => {
    const formattedUrl = normaliseUrl(composeLinkUrl);
    if (!formattedUrl) {
      toast.error('Please provide a valid URL (including the domain).');
      return;
    }

    const label = composeLinkLabel.trim();
    const linkLine = label
      ? `<a href="${formattedUrl.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`
      : formattedUrl;
    const editor = composeEditorRef.current;
    if (editor) {
      editor.chain().focus().insertContent(`<p>${linkLine}</p>`).run();
    } else {
      setComposeBody(prev => {
        const existing = prev || '';
        const trimmedExisting = existing.replace(/\s*$/, '');
        return trimmedExisting ? `${trimmedExisting}\n\n${linkLine}` : linkLine;
      });
    }

    handleCancelComposeLink();
  };

  const handleInsertComposeMeetingSummary = () => {
    const text = composeMeetingSummary.trim();
    if (!text) {
      toast.error('No meeting summary is saved for this client.');
      return;
    }
    if (bodyHasMeetingSummaryBlock(composeBody)) {
      toast('Meeting summary is already in the email.');
      return;
    }
    const title = meetingSummaryTitle(text);
    const summaryHtml = `<p><strong>${escapeHtml(title)}</strong></p>${text
      .split(/\n{2,}/)
      .map(para => `<p>${escapeHtml(para).replace(/\n/g, '<br>')}</p>`)
      .join('')}`;
    cancelComposeAiTypewrite();
    const editor = composeEditorRef.current;
    if (editor) {
      editor.chain().focus().insertContent(summaryHtml).run();
    } else {
      setComposeBody(prev => `${prev || ''}${summaryHtml}`);
    }
  };

  const handleInsertComposeAgreementLink = async () => {
    if (!client || insertingComposeContractLink) return;
    if (bodyHasContractLink(composeBody)) {
      toast('Agreement link is already in the email.');
      return;
    }
    setInsertingComposeContractLink(true);
    try {
      const link = await fetchLeadContractPublicLink(
        String(client.id),
        client.lead_type === 'legacy' || String(client.id).startsWith('legacy_'),
      );
      if (!link) {
        toast.error('No agreement or contract link is available for this client.');
        return;
      }
      const linkLine = buildClickableContractLinkHtml(
        link.url,
        link.signed,
        client.lead_number ? String(client.lead_number) : '',
      );
      const editor = composeEditorRef.current;
      if (editor) {
        const cleaned = stripLooseContractPreviewText(editor.getHTML());
        if (cleaned !== editor.getHTML()) {
          editor.commands.setContent(cleaned || '');
        }
        const inserted = editor
          .chain()
          .focus()
          .insertContractLinkPreview({
            href: link.url,
            signed: link.signed,
            leadNumber: client.lead_number ? String(client.lead_number) : '',
          })
          .run();
        if (!inserted || !bodyHasContractLink(editor.getHTML())) {
          editor.commands.setContent(
            `${stripLooseContractPreviewText(editor.getHTML())}${linkLine}`,
          );
        }
      } else {
        setComposeBody(prev => {
          const existing = prev || '';
          const trimmedExisting = existing.replace(/\s*$/, '');
          return trimmedExisting ? `${trimmedExisting}\n\n${linkLine}` : linkLine;
        });
      }
      toast.success(`${labelForContractLink(link.signed)} added`);
    } catch (error) {
      console.error('Failed to insert agreement link:', error);
      toast.error('Failed to add the agreement link.');
    } finally {
      setInsertingComposeContractLink(false);
    }
  };

  // Handle opening compose contacts modal
  const handleOpenComposeContactsModal = async () => {
    if (!client) return;
    
    setShowComposeContactsModal(true);
    setLoadingComposeContacts(true);
    setComposeSelectedContactIds(new Set());
    
    try {
      const isLegacyLead = typeof client.id === 'string' && client.id.startsWith('legacy_');
      const contacts = await fetchLeadContacts(client.id, isLegacyLead);
      
      // Filter only contacts with valid emails
      const contactsWithEmail = contacts.filter(c => c.email && c.email.trim());
      setComposeLeadContacts(contactsWithEmail);
    } catch (error) {
      console.error('Error fetching lead contacts:', error);
      toast.error('Failed to load contacts');
      setComposeLeadContacts([]);
    } finally {
      setLoadingComposeContacts(false);
    }
  };
  
  // Toggle compose contact selection
  const toggleComposeContactSelection = (contactId: number) => {
    setComposeSelectedContactIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(contactId)) {
        newSet.delete(contactId);
      } else {
        newSet.add(contactId);
      }
      return newSet;
    });
  };
  
  // Add selected compose contacts to recipients
  const handleAddSelectedComposeContacts = () => {
    const selectedContacts = composeLeadContacts.filter(c => composeSelectedContactIds.has(c.id));
    const newRecipients = selectedContacts
      .map(c => c.email!)
      .filter(email => email && !composeToRecipients.includes(email));
    
    if (newRecipients.length > 0) {
      setComposeToRecipients(prev => [...prev, ...newRecipients]);
      toast.success(`Added ${newRecipients.length} contact(s) to recipients`);
    }
    
    setShowComposeContactsModal(false);
    setComposeSelectedContactIds(new Set());
  };

  // Helper function to check if text contains Hebrew
  const containsHebrew = (text: string): boolean => {
    return /[\u0590-\u05FF]/.test(text);
  };

  const { typewrite: typewriteComposeAi, cancel: cancelComposeAiTypewrite } = useComposeAiTypewriter(
    setComposeBody,
    setComposeBodyIsRTL,
  );

  const playComposeAiTypewrite = useCallback(
    (nextBody: string) => {
      // Keep [label](url) / bare URLs so typewrite + plainTextToEditorHtml restore clickable links.
      const previous = htmlToEmailDraftText(composeBody);
      const nextDraft = formatPlainEmailParagraphs(
        /<a\s+[^>]*href=/i.test(nextBody) || /data-contract-preview/i.test(nextBody)
          ? htmlToEmailDraftText(nextBody)
          : nextBody,
      );
      composeDirUserOverrideRef.current = false;
      typewriteComposeAi(nextDraft, {
        from: previous,
        onActiveChange: setComposeAiTypewriting,
        onDone: () => setAiDraftActive(true),
      });
    },
    [composeBody, typewriteComposeAi],
  );

  // Helper function to check if language is Hebrew
  const isHebrewLanguage = (languageId: string | null, languageName: string | null): boolean => {
    if (!languageId && !languageName) return false;
    const langId = languageId?.toString().toLowerCase() || '';
    const langName = languageName?.toString().toLowerCase() || '';
    return langId.includes('he') || langName.includes('hebrew') || langName.includes('עברית');
  };

  const handleComposeTemplateSelect = async (template: EmailTemplate) => {
    setSelectedComposeTemplateId(template.id);
    const templatedBody = await replaceTemplateTokens(template.content, client);
    const finalBody = templatedBody || template.content || template.rawContent;
    
    if (template.subject && template.subject.trim()) {
      const templatedSubject = await replaceTemplateTokens(template.subject, client);
      setComposeSubject(templatedSubject || template.subject);
    }
    
    setComposeBody(finalBody);
    
    // Check if template is Hebrew based on language or content
    const isHebrew = isHebrewLanguage(template.languageId, template.languageName) || containsHebrew(finalBody);
    composeDirUserOverrideRef.current = false;
    setComposeBodyIsRTL(isHebrew);
    
    setComposeTemplateSearch(template.name);
    setComposeTemplateDropdownOpen(false);
  };

  // Debug selectedFile state changes
  useEffect(() => {
    interactionsDevLog('📁 selectedFile state changed:', selectedFile);
  }, [selectedFile]);
  const [showAiSummary, setShowAiSummary] = useState(false);
  const lastEmailRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // 1. Add state for WhatsApp messages from DB
  const [whatsAppMessages, setWhatsAppMessages] = useState<any[]>([]);
  
  // WhatsApp templates state
  const [whatsAppTemplates, setWhatsAppTemplates] = useState<WhatsAppTemplate[]>([]);
  const whatsAppLines = useWhatsAppBusinessLines();
  
  // Emoji picker state
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  
  // Audio playback state for call recordings
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [audioRef, setAudioRef] = useState<HTMLAudioElement | null>(null);

  // Audio playback functions
  const handlePlayRecording = async (recordingUrl: string, callId: string) => {
    let hasShownError = false; // Flag to prevent duplicate toast notifications
    
    try {
      
      // Stop current audio if playing
      if (audioRef && !audioRef.paused) {
        audioRef.pause();
        audioRef.currentTime = 0;
      }

      // Validate and clean the recording URL
      let cleanUrl = recordingUrl;
      
      // Check if URL is absolute (handle both encoded and unencoded URLs)
      let decodedUrl = recordingUrl;
      try {
        // Try to decode the URL first
        decodedUrl = decodeURIComponent(recordingUrl);
      } catch (error) {
        // If decoding fails, use the original URL
        decodedUrl = recordingUrl;
      }
      const isAbsolute = decodedUrl.startsWith('http://') || decodedUrl.startsWith('https://');
      
      if (!isAbsolute) {
        console.error('Invalid recording URL:', recordingUrl);
        toast.error('Invalid recording URL');
        return;
      }

      // For 1com URLs, extract call ID and use our proxy endpoint
      if (decodedUrl.includes('pbx6webserver.1com.co.il')) {
        try {
          // Extract call ID from the URL
          const urlParams = new URL(decodedUrl).searchParams;
          const callId = urlParams.get('id');
          const tenant = urlParams.get('tenant');
          
          if (!callId) {
            console.error('Could not extract call ID from URL:', decodedUrl);
            toast.error('Invalid recording URL format');
            return;
          }
          
          // Use our backend proxy to avoid CORS issues
          const backendUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
          cleanUrl = `${backendUrl}/api/call-recording/${callId}${tenant ? `?tenant=${tenant}` : ''}`;
        } catch (error) {
          console.error('Error parsing 1com URL:', error);
          toast.error('Failed to parse recording URL');
          return;
        }
      }

      // First, check if this is a 2024 recording that might not be available
      const isOldRecording = callId.startsWith('pbx24-') || decodedUrl.includes('pbx24-');
      if (isOldRecording) {
        // Make a GET request to check if the recording is available
        try {
          const checkResponse = await fetch(cleanUrl);
          if (!checkResponse.ok) {
            const errorData = await checkResponse.json().catch(() => null);
            if (errorData?.isOldRecording) {
              if (!hasShownError) {
                hasShownError = true;
                toast.error('This recording is from 2024 and may no longer be accessible. 1com typically archives older recordings.');
              }
              return;
            }
          } else {
            // Check if the response is actually audio
            const contentType = checkResponse.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              // The backend returned JSON instead of audio, likely an error
              const errorData = await checkResponse.json().catch(() => null);
              if (errorData?.isOldRecording) {
                if (!hasShownError) {
                  hasShownError = true;
                  toast.error('This recording is from 2024 and may no longer be accessible. 1com typically archives older recordings.');
                }
                return;
              }
            }
          }
        } catch (checkError) {
          // Continue with normal playback attempt
        }
      }

      // Create new audio element
      const audio = new Audio(cleanUrl);
      setAudioRef(audio);
      setPlayingAudioId(callId);

      audio.onended = () => {
        setPlayingAudioId(null);
        setAudioRef(null);
      };

      audio.onerror = (error) => {
        console.error('Audio playback error:', error);
        console.error('Failed URL:', cleanUrl);
        if (!hasShownError) {
          hasShownError = true;
          // Check if this is a 2024 recording for a more specific error message
          if (isOldRecording) {
            toast.error('This recording is from 2024 and may no longer be accessible. 1com typically archives older recordings.');
          } else {
            toast.error('Recording is not available');
          }
        }
        setPlayingAudioId(null);
        setAudioRef(null);
      };


      await audio.play();
    } catch (error) {
      console.error('Error playing recording:', error);
      if (!hasShownError) {
        hasShownError = true;
        toast.error('Recording is not available');
      }
      setPlayingAudioId(null);
      setAudioRef(null);
    }
  };

  const handleStopRecording = () => {
    if (audioRef && !audioRef.paused) {
      audioRef.pause();
      audioRef.currentTime = 0;
    }
    setPlayingAudioId(null);
    setAudioRef(null);
  };
  // Add state for WhatsApp error messages
  const [whatsAppError, setWhatsAppError] = useState<string | null>(null);
  
  // Debug: Log when whatsAppError changes
  useEffect(() => {
    interactionsDevLog('🔍 WhatsApp error state changed:', whatsAppError);
  }, [whatsAppError]);

  // Find the index of the last email in the sorted interactions - memoized to prevent recalculation
  const INITIAL_VISIBLE_INTERACTIONS = 5;
  const [visibleInteractionsCount, setVisibleInteractionsCount] = useState(INITIAL_VISIBLE_INTERACTIONS);
  const [timelineDirectionFilter, setTimelineDirectionFilter] = useState<TimelineDirectionFilter>('all');
  const [timelineSortMode, setTimelineSortMode] = useState<TimelineSortMode>('newest');
  const [timelineSearchQuery, setTimelineSearchQuery] = useState('');
  const [timelineSortMenuOpen, setTimelineSortMenuOpen] = useState(false);
  const timelineSortMenuRef = useRef<HTMLDivElement>(null);
  const [timelineDirectionMenuOpen, setTimelineDirectionMenuOpen] = useState(false);
  const timelineDirectionMenuRef = useRef<HTMLDivElement>(null);
  const [mobileHeaderToolsSortOpen, setMobileHeaderToolsSortOpen] = useState(false);

  const sortedInteractions = useMemo(() => {
    const filtered = interactions.filter((interaction: any) =>
      emailInteractionVisibleOnTimeline(interaction),
    );
    let next = attachWhatsAppReactionBadges(
      dedupeWhatsAppTimelineRows(dedupeTimelineEmailLikeRows(filtered)),
    );

    if (timelineDirectionFilter === 'incoming') {
      next = next.filter((row) => row.direction === 'in');
    } else if (timelineDirectionFilter === 'outgoing') {
      next = next.filter((row) => row.direction === 'out');
    }

    if (
      timelineSortMode === 'email' ||
      timelineSortMode === 'whatsapp' ||
      timelineSortMode === 'call' ||
      timelineSortMode === 'sms' ||
      timelineSortMode === 'office'
    ) {
      next = next.filter((row) => interactionMatchesChannel(row.kind, timelineSortMode));
    }

    if (timelineSearchQuery.trim()) {
      next = next.filter((row) => interactionMatchesSearch(row, timelineSearchQuery));
    }

    const byDate = sortInteractionsByDate(next);
    return timelineSortMode === 'oldest' ? [...byDate].reverse() : byDate;
  }, [interactions, timelineDirectionFilter, timelineSortMode, timelineSearchQuery]);

  useEffect(() => {
    setVisibleInteractionsCount(INITIAL_VISIBLE_INTERACTIONS);
  }, [client.id, timelineDirectionFilter, timelineSortMode, timelineSearchQuery]);

  useEffect(() => {
    if (!timelineSortMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!timelineSortMenuRef.current?.contains(event.target as Node)) {
        setTimelineSortMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTimelineSortMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [timelineSortMenuOpen]);

  useEffect(() => {
    if (!timelineDirectionMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!timelineDirectionMenuRef.current?.contains(event.target as Node)) {
        setTimelineDirectionMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTimelineDirectionMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [timelineDirectionMenuOpen]);

  const visibleInteractions = useMemo(
    () => sortedInteractions.slice(0, visibleInteractionsCount),
    [sortedInteractions, visibleInteractionsCount]
  );

  // Show fixed contact FABs once the top contact actions scroll out of view
  useEffect(() => {
    const el = contactActionsRef.current;
    if (!el) {
      setShowFloatingContactButtons(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setShowFloatingContactButtons(!entry.isIntersecting);
      },
      { threshold: 0, rootMargin: '0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [interactionsLoading, sortedInteractions.length]);

  const hasMoreInteractions = sortedInteractions.length > visibleInteractionsCount;
  const threadWabaId = useMemo(
    () => threadWhatsAppWabaId(sortedInteractions.filter((row) => row.kind === 'whatsapp')),
    [sortedInteractions],
  );

  useEffect(() => {
    const el = loadMoreSentinelRef.current;
    if (!el || !hasMoreInteractions) return;
    const scrollRoot = document.querySelector('main');
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleInteractionsCount((prev) =>
          Math.min(prev + INITIAL_VISIBLE_INTERACTIONS, sortedInteractions.length),
        );
      },
      { root: scrollRoot instanceof HTMLElement ? scrollRoot : null, rootMargin: '240px 0px', threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMoreInteractions, sortedInteractions.length, visibleInteractionsCount]);

  useEffect(() => {
    const main = document.querySelector('main');
    const scrollEl = main instanceof HTMLElement ? main : null;
    const onScroll = () => {
      const top = scrollEl ? scrollEl.scrollTop : window.scrollY;
      setShowScrollTop(top > 320);
    };
    onScroll();
    const target: HTMLElement | Window = scrollEl || window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, []);

  const scrollInteractionsToTop = () => {
    const main = document.querySelector('main');
    if (main instanceof HTMLElement) {
      main.scrollTo({ top: 0, behavior: 'smooth' });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const renderedInteractions = useMemo(
    () =>
      visibleInteractions.map((row) => {
        if (row.kind === 'whatsapp' && row.direction === 'out' && whatsAppTemplates.length > 0) {
          const processedContent = processWhatsAppTemplateMessage(
            {
              id: row.id,
              message: row.content,
              direction: row.direction,
              template_id: (row as any).template_id,
            },
            whatsAppTemplates
          );
          if (processedContent !== row.content) {
            return { ...row, content: processedContent };
          }
          return row;
        }

        if (row.kind !== 'email') {
          return row;
        }

        const originalContent =
          typeof row.content === 'string' ? row.content : row.content != null ? String(row.content) : '';

        // Format once for stable line breaks (idempotent for already-wrapped bodies).
        const sanitizedBase = ensureFormattedEmailHtml(originalContent);

        let sanitizedWithoutSubject = sanitizedBase;
        if (row.subject) {
          try {
            // Only remove subject if it appears at the very beginning of the content
            const subjectPattern = new RegExp(`^${escapeRegExp(row.subject)}\\s*:?\\s*[\\-–—]*`, 'i');
            const withoutSubjectSource = originalContent.replace(subjectPattern, '').trim();
            if (withoutSubjectSource && withoutSubjectSource !== originalContent) {
              const sanitizedCandidate = ensureFormattedEmailHtml(withoutSubjectSource);
              if (sanitizedCandidate) {
                sanitizedWithoutSubject = sanitizedCandidate;
              }
            }
          } catch (error) {
            interactionsDevWarn('Failed to strip subject prefix from email content', error);
          }
        }

        return {
          ...row,
          renderedContent: sanitizedWithoutSubject || sanitizedBase,
          renderedContentFallback: sanitizedBase,
        };
      }),
    [visibleInteractions, whatsAppTemplates] // Include templates in dependencies
  );
  const lastEmailIdx = useMemo(() => 
    sortedInteractions.map(row => row.kind).lastIndexOf('email'),
    [sortedInteractions]
  );

  // Debug: Log renderedInteractions to see what's being rendered
  useEffect(() => {
    const whatsappCount = renderedInteractions.filter((r: any) => r?.kind === 'whatsapp').length;
    const totalCount = renderedInteractions.length;
    interactionsDevLog(`🔍 Rendered interactions: ${totalCount} total, ${whatsappCount} WhatsApp messages`);
    if (whatsappCount > 0) {
      interactionsDevLog('✅ WhatsApp messages in renderedInteractions:', renderedInteractions.filter((r: any) => r?.kind === 'whatsapp').slice(0, 3));
    }
  }, [renderedInteractions]);

  useEffect(() => {
    if (!publicUserId || !sortedInteractions.length) {
      setConversationFlagMeta(new Map());
      return;
    }
    const targets = sortedInteractions
      .map((row) => interactionRowToConversationFlag(row, isLegacyLead))
      .filter((t): t is ConversationFlagTarget => t != null);
    const externalIds = targets.map((t) => t.external_id);
    let cancelled = false;
    void fetchConversationFlagsForUser(supabase, publicUserId, externalIds, { allUsers: true }).then((map) => {
      if (!cancelled) setConversationFlagMeta(map);
    });
    return () => {
      cancelled = true;
    };
  }, [publicUserId, sortedInteractions, isLegacyLead]);

  const flaggedTimelineRows = useMemo(() => {
    return sortedInteractions.filter((row) => {
      const t = interactionRowToConversationFlag(row, isLegacyLead);
      if (!t) return false;
      return conversationFlagMeta.has(conversationFlagKey(t));
    });
  }, [sortedInteractions, isLegacyLead, conversationFlagMeta]);

  const flaggedInteractionCount = flaggedTimelineRows.length;
  const flaggedLeadFieldCount = leadFieldFlagMeta.size;
  const totalFlaggedCount = flaggedInteractionCount + flaggedLeadFieldCount;
  /** Includes RMQ message flags (ClientHeader badge adds the same count via RPC — keep modal + tab button in sync). */
  const totalFlaggedCountWithRmq = totalFlaggedCount + rmqLeadMessageFlags.length;

  const leadEmailAttachments = useMemo(() => {
    const items: LeadEmailAttachmentItem[] = [];
    const seen = new Set<string>();

    for (const email of emails) {
      const emailId = email?.id != null ? String(email.id) : '';
      if (!emailId) continue;
      const fileAtt = fileAttachmentsForUi(parseEmailAttachmentsFromDb(email.attachments));
      for (let idx = 0; idx < fileAtt.length; idx++) {
        const att = fileAtt[idx];
        if (!att) continue;
        const attId = att.id != null ? String(att.id) : '';
        const attName = String(att.name || `Attachment ${idx + 1}`);
        const dedupeKey = attId
          ? `${emailId}:${attId}`
          : `${emailId}:${attName}:${att.sizeInBytes || att.size || 0}:${idx}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push({
          key: dedupeKey,
          emailId,
          emailSubject: String(email.subject || '(no subject)'),
          emailDate: email.date || email.sent_at || null,
          attachment: {
            ...att,
            id: attId,
            name: attName,
            contentType: att.contentType || att.content_type || att.mimeType || '',
            sizeInBytes: Number(att.sizeInBytes || att.size || 0),
            isInline: false,
          },
          docType: classifyEmailAttachmentDocType(
            attName,
            att.contentType || att.content_type || att.mimeType,
          ),
        });
      }
    }

    items.sort((a, b) => {
      const da = a.emailDate ? new Date(a.emailDate).getTime() : 0;
      const db = b.emailDate ? new Date(b.emailDate).getTime() : 0;
      return db - da;
    });
    return items;
  }, [emails]);

  const leadEmailAttachmentsByType = useMemo(() => {
    const groups = new Map<EmailAttachmentDocType, LeadEmailAttachmentItem[]>();
    for (const type of EMAIL_ATTACHMENT_DOC_TYPE_ORDER) groups.set(type, []);
    for (const item of leadEmailAttachments) {
      groups.get(item.docType)!.push(item);
    }
    return EMAIL_ATTACHMENT_DOC_TYPE_ORDER.map((type) => ({
      type,
      items: groups.get(type) || [],
    })).filter((g) => g.items.length > 0);
  }, [leadEmailAttachments]);

  const totalLeadEmailAttachmentCount = leadEmailAttachments.length;

  useEffect(() => {
    onFlaggedConversationCountUpdate?.(totalFlaggedCount);
  }, [totalFlaggedCount, onFlaggedConversationCountUpdate]);

  const scrollToFlaggedRow = useCallback(
    (row: Interaction) => {
      const idx = sortedInteractions.findIndex((r) => r.id === row.id && r.kind === row.kind);
      if (idx < 0) return;
      setVisibleInteractionsCount((prev) => Math.max(prev, idx + 1));
      setFlaggedItemsModalOpen(false);
      const t = interactionRowToConversationFlag(row, isLegacyLead);
      if (!t) return;
      const key = conversationFlagKey(t);
      const selector = `[data-interaction-flag-key="${encodeURIComponent(key)}"]`;
      window.setTimeout(() => {
        const el = document.querySelector(selector);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 350);
    },
    [sortedInteractions, isLegacyLead]
  );

  const pinTargetFromRow = useCallback((row: Interaction): { channel: PinnedInteractionChannel; externalId: string } | null => {
    if (row.editable) return null;
    const sid = String(row.id ?? '').trim();
    if (!sid || sid.includes('optimistic_')) return null;
    if (row.kind === 'email') return { channel: 'email', externalId: sid };
    if (row.kind === 'whatsapp') return { channel: 'whatsapp', externalId: sid };
    return null;
  }, []);

  const isRowPinned = useCallback(
    (row: Interaction) => {
      const target = pinTargetFromRow(row);
      if (!target) return false;
      return pinnedInteractionKeys.has(pinnedInteractionKey(target.channel, target.externalId));
    },
    [pinTargetFromRow, pinnedInteractionKeys],
  );

  const togglePinnedInteraction = useCallback(
    async (row: Interaction) => {
      const target = pinTargetFromRow(row);
      if (!target || !leadPinnedIdentity) {
        toast.error('This message cannot be saved.');
        return;
      }
      if (!publicUserId) {
        toast.error('Please sign in to save interactions.');
        return;
      }
      const key = pinnedInteractionKey(target.channel, target.externalId);
      const already = pinnedInteractionKeys.has(key);
      if (already) {
        const { error } = await unpinLeadInteraction(
          supabase,
          leadPinnedIdentity,
          target.channel,
          target.externalId,
        );
        if (error) {
          toast.error(error);
          return;
        }
        setPinnedInteractionKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        dispatchPinnedInteractionsChanged(client.id);
        toast.success('Removed from saved interactions');
        return;
      }
      const preview = previewTextFromInteractionContent(
        extractVisibleText(row.body_html) ||
          extractVisibleText(row.content) ||
          row.body_preview ||
          row.content,
      );
      const partyName = displayNameNotEmail(
        row.employee || row.contact_name,
        client.name,
      );
      const { error } = await pinLeadInteraction(supabase, leadPinnedIdentity, {
        channel: target.channel,
        externalId: target.externalId,
        subject: row.subject?.trim() || null,
        preview,
        direction: row.direction === 'in' || row.direction === 'out' ? row.direction : null,
        partyName,
        occurredAt: row.raw_date || null,
        pinnedBy: publicUserId,
        pinnedByName: userFullName || userEmail || null,
      });
      if (error) {
        toast.error(error);
        return;
      }
      setPinnedInteractionKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      dispatchPinnedInteractionsChanged(client.id);
      toast.success('Saved to lead interactions');
    },
    [
      pinTargetFromRow,
      leadPinnedIdentity,
      publicUserId,
      pinnedInteractionKeys,
      client.id,
      userFullName,
      userEmail,
    ],
  );

  const scrollToPinnedTarget = useCallback(
    (channel: PinnedInteractionChannel, externalId: string) => {
      const idx = sortedInteractions.findIndex((row) => {
        const target = pinTargetFromRow(row);
        return target?.channel === channel && target.externalId === externalId;
      });
      if (idx >= 0) {
        setVisibleInteractionsCount((prev) => Math.max(prev, idx + 1));
      }
      const key = pinnedInteractionKey(channel, externalId);
      const selector = `[data-interaction-flag-key="${encodeURIComponent(key)}"]`;
      window.setTimeout(() => {
        const el = document.querySelector(selector);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 350);
    },
    [sortedInteractions, pinTargetFromRow],
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ channel?: string; externalId?: string }>).detail;
      if (detail?.channel !== 'email' && detail?.channel !== 'whatsapp') return;
      if (!detail.externalId) return;
      scrollToPinnedTarget(detail.channel, detail.externalId);
    };
    window.addEventListener(SCROLL_TO_PINNED_INTERACTION_EVENT, handler as EventListener);
    return () => {
      window.removeEventListener(SCROLL_TO_PINNED_INTERACTION_EVENT, handler as EventListener);
    };
  }, [scrollToPinnedTarget]);

  const addConversationFlag = useCallback(
    async (target: ConversationFlagTarget, flagTypeId: number) => {
      if (!publicUserId) {
        toast.error('Please sign in to flag items.');
        return;
      }
      const key = conversationFlagKey(target);
      let leadRef: { newLeadId?: string | null; legacyLeadId?: number | null } | undefined;
      if (isLegacyLead) {
        const legacyId = Number(String(client?.id ?? '').replace(/^legacy_/, ''));
        if (Number.isFinite(legacyId)) {
          leadRef = { legacyLeadId: legacyId, newLeadId: null };
        }
      } else if (client?.id) {
        leadRef = { newLeadId: String(client.id), legacyLeadId: null };
      }
      const { error } = await setConversationFlagged(
        supabase,
        publicUserId,
        target,
        true,
        flagTypeId,
        leadRef
      );
      if (error) {
        toast.error(error.message);
        return;
      }
      setConversationFlagMeta((prev) => {
        const next = new Map(prev);
        next.set(key, { createdAt: new Date().toISOString(), flagTypeId });
        return next;
      });
    },
    [publicUserId, isLegacyLead, client?.id]
  );

  const removeConversationFlag = useCallback(
    async (target: ConversationFlagTarget) => {
      if (!publicUserId) {
        toast.error('Please sign in to flag items.');
        return;
      }
      const key = conversationFlagKey(target);
      const { error } = await setConversationFlagged(supabase, publicUserId, target, false);
      if (error) {
        toast.error(error.message);
        return;
      }
      setConversationFlagMeta((prev) => {
        const next = new Map(prev);
        next.delete(key);
        return next;
      });
    },
    [publicUserId]
  );

  // --- Add: handler for clicking an interaction to jump to message in modal ---
  const handleInteractionClick = async (row: Interaction, idx: number) => {
    const rowIdStr = row.id != null ? String(row.id) : '';
    const isManualTimelineRow = rowIdStr.startsWith('manual_');

    // Legacy email interactions (email_manual) should open edit drawer, not email modal
    if (row.kind === 'email_manual') {
      // Treat as manual interaction - open edit drawer
      openEditDrawer(idx);
      return;
    }
    
    // Legacy WhatsApp interactions (whatsapp_manual) should open edit drawer, not WhatsApp modal
    if (row.kind === 'whatsapp_manual') {
      // Treat as manual interaction - open edit drawer
      openEditDrawer(idx);
      return;
    }

    // Manual emails are stored as kind "email" with id manual_* (editable may be missing from JSON)
    if (row.kind === 'email' && (isManualTimelineRow || row.editable === true)) {
      openEditDrawer(idx);
      return;
    }

    // Manual WhatsApp entries can match the same pattern
    if (row.kind === 'whatsapp' && (isManualTimelineRow || row.editable === true)) {
      openEditDrawer(idx);
      return;
    }
    
    // Synced Graph emails only (not manual timeline rows)
    if (row.kind === 'email' && row.editable !== true) {
      // For actual sent/received emails (not manual), open email modal
      // Ensure contacts are loaded first
      let contacts = leadContacts;
      if (contacts.length === 0) {
        try {
          const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
          const normalizedLeadId = isLegacyLead 
            ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
            : client.id;
          
          contacts = await fetchLeadContacts(normalizedLeadId, isLegacyLead);
          setLeadContacts(contacts);
        } catch (error) {
          console.error('Error fetching contacts for email click:', error);
        }
      }
      
      // Find the contact associated with this email
      let contactToSelect: ContactInfo | null = null;
      const emailContactId = (row as any).contact_id;
      const senderEmail = (row as any).sender_email?.toLowerCase().trim();
      const recipientList = (row as any).recipient_list?.toLowerCase() || '';
      
      // First, try to find by contact_id if available (STRICT MATCH)
      if (emailContactId !== null && emailContactId !== undefined && contacts.length > 0) {
        contactToSelect = contacts.find(c => c.id === Number(emailContactId)) || null;
      }
      
      // If not found by contact_id, try to match by email address (for old emails without contact_id)
      if (!contactToSelect && contacts.length > 0) {
        // Split recipient list to check each recipient individually
        const recipients = recipientList.split(/[,;]/).map((r: string) => r.trim().toLowerCase()).filter((r: string) => r);
        
        const isOutgoing = row.direction === 'out';
        
        // For outgoing emails, prioritize matching recipients
        // For incoming emails, prioritize matching sender
        if (isOutgoing && recipients.length > 0) {
          // Outgoing email: match by recipient
          for (const contact of contacts) {
            const contactEmail = contact.email?.toLowerCase().trim();
            if (contactEmail && recipients.includes(contactEmail)) {
              contactToSelect = contact;
              break;
            }
          }
        } else if (!isOutgoing && senderEmail) {
          // Incoming email: match by sender
          for (const contact of contacts) {
            const contactEmail = contact.email?.toLowerCase().trim();
            if (contactEmail && senderEmail === contactEmail) {
              contactToSelect = contact;
              break;
            }
          }
        }
        
        // Fallback: try reverse matching if primary match didn't work
        if (!contactToSelect) {
          for (const contact of contacts) {
            const contactEmail = contact.email?.toLowerCase().trim();
            if (contactEmail) {
              if (isOutgoing && senderEmail === contactEmail) {
                // Outgoing but sender matches (less likely but possible)
                contactToSelect = contact;
                break;
              } else if (!isOutgoing && recipients.includes(contactEmail)) {
                // Incoming but recipient matches (less likely but possible)
                contactToSelect = contact;
                break;
              }
            }
          }
        }
      }
      
      // If still no contact found, use the main contact as fallback
      if (!contactToSelect && contacts.length > 0) {
        contactToSelect = contacts.find(c => c.isMain) || contacts[0] || null;
      }
      
      // Set the selected contact if found (BEFORE opening modal)
      const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead 
        ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
        : client.id;
      
      if (contactToSelect) {
        
        // Set the contact state first
        setSelectedContactForEmail({
          contact: contactToSelect,
          leadId,
          leadType: isLegacyLead ? 'legacy' : 'new'
        });
        
        // Wait longer for state to update, then open modal
        await new Promise(resolve => setTimeout(resolve, 200));
      } else {
        interactionsDevWarn('⚠️ No contact found for email, clearing selected contact and opening modal without filter', {
          emailId: row.id,
          emailContactId: emailContactId,
          senderEmail,
          recipientList,
          contactsCount: contacts.length,
          contacts: contacts.map(c => ({ id: c.id, name: c.name, email: c.email }))
        });
        // Clear any previously selected contact
        setSelectedContactForEmail(null);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      
      // Find the email in the emails list and set it as selected
      // We'll set it after emails are loaded
      setActiveEmailId(row.id.toString());

      // Now open the modal — selection happens in fetchEmailsForModal using activeEmailIdRef
      // (avoids stale `emails` closure from retries here)
      setIsEmailModalOpen(true);
    } else if (row.kind === 'whatsapp' && row.editable !== true) {
      // For actual sent/received WhatsApp messages (not manual), open WhatsApp modal
      // Ensure contacts are loaded first
      let contacts = leadContacts;
      if (contacts.length === 0) {
        try {
          const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
          const normalizedLeadId = isLegacyLead 
            ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
            : client.id;
          
          contacts = await fetchLeadContacts(normalizedLeadId, isLegacyLead);
          setLeadContacts(contacts);
        } catch (error) {
          console.error('Error fetching contacts for WhatsApp click:', error);
        }
      }
      
      // Find the contact associated with this WhatsApp message
      let contactToSelect: ContactInfo | null = null;
      const whatsappContactId = (row as any).contact_id;
      const phoneNumber = (row as any).phone_number;
      
      // First, try to find by contact_id if available (STRICT MATCH)
      if (whatsappContactId !== null && whatsappContactId !== undefined && contacts.length > 0) {
        contactToSelect = contacts.find(c => c.id === Number(whatsappContactId)) || null;
      }
      
      // If not found by contact_id, try to match by phone number
      if (!contactToSelect && phoneNumber && contacts.length > 0) {
        // Normalize phone number (remove spaces, dashes, etc.)
        const normalizePhone = (phone: string) => phone.replace(/[\s\-\(\)]/g, '').replace(/^\+/, '');
        const normalizedPhone = normalizePhone(phoneNumber);
        
        for (const contact of contacts) {
          const contactPhone = contact.phone ? normalizePhone(contact.phone) : null;
          const contactMobile = contact.mobile ? normalizePhone(contact.mobile) : null;
          
          // Try exact match first
          if (contactPhone === normalizedPhone || contactMobile === normalizedPhone) {
            contactToSelect = contact;
            break;
          }
          
          // Try last 4 digits match (fallback)
          if (normalizedPhone.length >= 4) {
            const last4 = normalizedPhone.slice(-4);
            if ((contactPhone && contactPhone.slice(-4) === last4) || 
                (contactMobile && contactMobile.slice(-4) === last4)) {
              contactToSelect = contact;
              break;
            }
          }
        }
      }
      
      // If still no contact found, use the main contact as fallback
      if (!contactToSelect && contacts.length > 0) {
        contactToSelect = contacts.find(c => c.isMain) || contacts[0] || null;
      }
      
      // Set the contact if found
      const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
      const leadId = isLegacyLead 
        ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
        : client.id;
      
      if (contactToSelect) {
        const contactData = {
          contact: contactToSelect,
          leadId,
          leadType: isLegacyLead ? 'legacy' : 'new' as 'legacy' | 'new'
        };
        selectedContactForWhatsAppRef.current = contactData;
        setSelectedContactForWhatsApp(contactData);
        // Wait a bit for state to update, then open modal
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setIsWhatsAppOpen(true);
            setActiveWhatsAppId(row.id.toString());
          });
        });
      } else {
        interactionsDevWarn('⚠️ No contact found for WhatsApp message, opening without contact filter');
        // Clear any previously selected contact
        setSelectedContactForWhatsApp(null);
        selectedContactForWhatsAppRef.current = null;
        setIsWhatsAppOpen(true);
        setActiveWhatsAppId(row.id.toString());
      }
    } else if (row.editable) {
      // Manual interactions - open edit drawer
      openEditDrawer(idx);
    } else {
      // Other interactions (calls, etc.) - open edit drawer as well
      openEditDrawer(idx);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('focus') === 'email' && lastEmailIdx !== -1) {
      // Open the email modal for the last email
      setIsEmailModalOpen(true);
      setActiveEmailId(sortedInteractions[lastEmailIdx].id.toString());
      // Scroll to the last email
      setTimeout(() => {
        lastEmailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
    }
  }, [location.search, lastEmailIdx, sortedInteractions]); // Now safe to include these memoized values

  // Handle email modal opening from localStorage flag
  useEffect(() => {
    if (localStorage.getItem('openEmailModal') === 'true') {
      // Wait for interactions to be loaded and emails to be available
      if (interactions.length > 0 && emails.length > 0) {
        if (lastEmailIdx !== -1) {
          setIsEmailModalOpen(true);
          setActiveEmailId(sortedInteractions[lastEmailIdx].id.toString());
          setTimeout(() => {
            lastEmailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 100);
        }
        localStorage.removeItem('openEmailModal');
      } else {
        // If emails aren't loaded yet, wait a bit and try again
        const timeoutId = setTimeout(() => {
          if (localStorage.getItem('openEmailModal') === 'true') {
            if (interactions.length > 0 && emails.length > 0 && lastEmailIdx !== -1) {
              setIsEmailModalOpen(true);
              setActiveEmailId(sortedInteractions[lastEmailIdx].id.toString());
              setTimeout(() => {
                lastEmailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }, 100);
            }
            localStorage.removeItem('openEmailModal');
          }
        }, 2000); // Wait 2 seconds for emails to load
        
        return () => clearTimeout(timeoutId);
      }
    }
  }, [client.id, interactions.length, emails.length, lastEmailIdx, sortedInteractions]); // Include necessary dependencies

  // Modal emails: upgrade bodies in place. Do NOT inject brand-new email rows here during the
  // initial settle — that was reshuffling the timeline ~1s after enter. New rows come from
  // fetchInteractions' full merge (or a later quiet refresh).
  useEffect(() => {
    if (!client?.id || emails.length === 0) return;
    if (timelineAwaitingEmails) return;
    if (!timelineHydratedFromServerRef.current) return;

    setInteractions((prev) => {
      let changed = false;
      const next = prev.map((row) => {
        if (row.kind !== 'email') return row;
        const match =
          emails.find(
            (e) =>
              String(e.id) === String(row.id) ||
              (e.message_id != null &&
                String(e.message_id) === String((row as any).message_id || row.id)),
          ) || null;
        if (!match) return row;
        const incomingAtts = parseEmailAttachmentsFromDb(match.attachments);
        const currentAtts = parseEmailAttachmentsFromDb(row.attachments);
        const shouldCopyAtts =
          fileAttachmentsForUi(incomingAtts).length > fileAttachmentsForUi(currentAtts).length;
        const incoming = ensureFormattedEmailHtml(
          match.body_html || match.bodyPreview || match.body_preview || '',
        );
        if (!incoming) {
          if (!shouldCopyAtts) return row;
          changed = true;
          return { ...row, attachments: incomingAtts };
        }
        const currentLen = emailBodyPlainTextLength(row.content);
        const incomingLen = emailBodyPlainTextLength(incoming);
        const currentBreaks = countEmailBreakSignals(row.content);
        const incomingBreaks = countEmailBreakSignals(incoming);
        const currentDensity = currentBreaks / Math.max(currentLen, 1);
        const incomingDensity = incomingBreaks / Math.max(incomingLen, 1);
        const incomingIsFullBody = Boolean(match.body_html) && !emailNeedsFullBody(match);
        if (
          !incomingIsFullBody &&
          currentBreaks >= 2 &&
          (incomingBreaks < currentBreaks || incomingDensity < currentDensity * 0.45)
        ) {
          if (!shouldCopyAtts) return row;
          changed = true;
          return { ...row, attachments: incomingAtts };
        }
        const shouldUpgrade =
          (incomingIsFullBody && incomingLen > currentLen) ||
          incomingLen > currentLen + 40 ||
          (isTimelinePrewrapHtml(incoming) && !isTimelinePrewrapHtml(String(row.content || '')));
        if (!shouldUpgrade && !shouldCopyAtts) return row;
        changed = true;
        return {
          ...row,
          ...(shouldUpgrade
            ? {
                content: incoming,
                body_html: match.body_html || incoming,
                body_preview: match.body_preview || match.bodyPreview || incoming,
              }
            : {}),
          ...(shouldCopyAtts ? { attachments: incomingAtts } : {}),
        };
      });

      return changed ? next : prev;
    });
  }, [emails, client?.id, timelineAwaitingEmails]);

  // Handle WhatsApp modal opening from localStorage flag
  useEffect(() => {
    if (localStorage.getItem('openWhatsAppModal') === 'true') {
      // Wait for interactions to be loaded
      if (interactions.length > 0) {
        setIsWhatsAppOpen(true);
        localStorage.removeItem('openWhatsAppModal');
      } else {
        // If interactions aren't loaded yet, wait a bit and try again
        const timeoutId = setTimeout(() => {
          if (localStorage.getItem('openWhatsAppModal') === 'true') {
            if (interactions.length > 0) {
              setIsWhatsAppOpen(true);
            }
            localStorage.removeItem('openWhatsAppModal');
          }
        }, 2000); // Wait 2 seconds for interactions to load
        
        return () => clearTimeout(timeoutId);
      }
    }
  }, [client.id, interactions.length]); // Include interactions.length since we need to check it

  const communicationPresetAppliedRef = useRef(false);

  useEffect(() => {
    communicationPresetAppliedRef.current = false;
  }, [client.id]);

  // Open email modal from collection report (or other pages) with pre-selected contacts
  useEffect(() => {
    if (!client?.id || communicationPresetAppliedRef.current) return;

    const preset = peekInteractionsCommunicationPreset();
    if (!preset || preset.mode !== 'email') return;

    const currentLeadId = isLegacyLead
      ? String(client.id).replace(/^legacy_/, '')
      : String(client.id);
    const presetLeadId = normalizeLeadIdForCompare(preset.primary.leadId, preset.primary.leadType);
    if (currentLeadId !== presetLeadId) return;

    consumeInteractionsCommunicationPreset();
    communicationPresetAppliedRef.current = true;

    setSelectedContactForEmail(preset.primary);
    const recipients: string[] = [];
    const allSelections = [preset.primary, ...(preset.additionalContacts || [])];
    for (const sel of allSelections) {
      const email = sel.contact.email?.trim();
      if (!email) continue;
      try {
        pushComposeRecipient(recipients, email);
      } catch {
        // skip invalid addresses
      }
    }
    if (recipients.length > 0) {
      setComposeToRecipients(recipients);
    }
    setShowContactSelectorForEmail(false);
    setIsEmailModalOpen(true);
  }, [client.id, isLegacyLead, pushComposeRecipient]);




  // Close WhatsApp modal when client changes
  useEffect(() => {
    setIsWhatsAppOpen(false);
    // Clear any stale flags when client changes
    localStorage.removeItem('openWhatsAppModal');
    localStorage.removeItem('whatsAppFromCalendar');
  }, [client.id]);

  // Handle click outside to close emoji picker
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (isEmojiPickerOpen) {
        const target = event.target as HTMLElement;
        if (!target.closest('.emoji-picker-container') && !target.closest('button[type="button"]')) {
          setIsEmojiPickerOpen(false);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isEmojiPickerOpen]);

  // Handle WhatsApp modal close and navigation back to Calendar
  const handleWhatsAppClose = () => {
    setIsWhatsAppOpen(false);
    setWhatsAppInput('');
    setSelectedFile(null);
    setSelectedMedia(null);
    setActiveWhatsAppId(null);
    setWhatsAppError(null); // Clear any error messages when closing
    selectedContactForWhatsAppRef.current = null; // Clear the ref
    
    // Check if WhatsApp was opened from Calendar
    if (localStorage.getItem('whatsAppFromCalendar') === 'true') {
      localStorage.removeItem('whatsAppFromCalendar');
      navigate('/calendar');
    }
  };

  // 2. Fetch WhatsApp messages from DB when WhatsApp modal opens or client changes
  useEffect(() => {
    async function fetchWhatsAppMessages() {
      if (!client?.id) return;

      const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
      const data = isLegacyLead
        ? await fetchWhatsAppRowsPaged(supabase, {
            legacyId: parseInt(client.id.replace('legacy_', ''), 10),
          })
        : await fetchWhatsAppRowsPaged(supabase, { leadId: String(client.id) });
      setWhatsAppMessages(data);
    }
    if (isWhatsAppOpen) {
      fetchWhatsAppMessages();
    }
  }, [isWhatsAppOpen, client.id]);

  // 3. Periodically check for new inbound / status updates while the modal is open
  useEffect(() => {
    if (!isWhatsAppOpen || !client?.id) return;

    const interval = setInterval(async () => {
      const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
      const data = isLegacyLead
        ? await fetchWhatsAppRowsPaged(supabase, {
            legacyId: parseInt(client.id.replace('legacy_', ''), 10),
          })
        : await fetchWhatsAppRowsPaged(supabase, { leadId: String(client.id) });
      setWhatsAppMessages(data);
    }, 5000);

    return () => clearInterval(interval);
  }, [isWhatsAppOpen, client.id]);

  // 3. On send, save to DB and refetch messages
  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whatsAppInput.trim()) return;

    // Clear any previous errors
    setWhatsAppError(null);

    // Check if client has phone number
    interactionsDevLog('🔍 Checking phone numbers:', { phone: client.phone, mobile: client.mobile });
    if (!client.phone && !client.mobile) {
      interactionsDevLog('❌ No phone number found, setting error');
      setWhatsAppError('❌ No phone number available for this client. Please add a phone number first.');
      // Add a small delay to ensure the error is displayed
      setTimeout(() => {
        interactionsDevLog('🔍 Error should be visible now');
      }, 100);
      return;
    }

    // Validate phone number format
    const phoneNumber = client.phone || client.mobile;
    interactionsDevLog('🔍 Phone number to use:', phoneNumber);
    if (!phoneNumber || phoneNumber.trim() === '') {
      interactionsDevLog('❌ Phone number is empty, setting error');
      setWhatsAppError('❌ No phone number available for this client. Please add a phone number first.');
      return;
    }
    
    const now = new Date();
    let senderName = 'You';
    let whatsappStatus = 'sent';
    let errorMessage = null;
    
    try {
      // Get current user's full name from users table with employee join
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.id) {
        const { data: userRow, error: userLookupError } = await supabase
          .from('users')
          .select(`
            full_name,
            email,
            employee_id,
            tenants_employee!employee_id(
              display_name
            )
          `)
          .eq('auth_id', user.id)
          .single();
        if (!userLookupError && userRow) {
          // Use display_name from tenants_employee if available, otherwise full_name
          const employee = Array.isArray(userRow.tenants_employee) ? userRow.tenants_employee[0] : userRow.tenants_employee;
          senderName = employee?.display_name || userRow.full_name || userRow.email || 'You';
        }
      }
      
      // Try to send via WhatsApp API first
      const response = await fetch(buildApiUrl('/api/whatsapp/send-message'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          leadId: client.id,
          message: whatsAppInput.trim(),
          phoneNumber: client.phone || client.mobile,
          sender_name: senderName
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        let errorMessage = '';
        if (result.code === 'RE_ENGAGEMENT_REQUIRED') {
          errorMessage = '⚠️ WhatsApp 24-Hour Rule: You can only send template messages after 24 hours of customer inactivity. The customer needs to reply first to reset the timer.';
        } else if (result.error?.includes('phone') || result.error?.includes('invalid') || result.error?.includes('format')) {
          errorMessage = '❌ Invalid phone number format. Please check the client\'s phone number.';
        } else if (result.error?.includes('not found') || result.error?.includes('404')) {
          errorMessage = '❌ Phone number not found or not registered on WhatsApp.';
        } else {
          errorMessage = `❌ WhatsApp API Error: ${result.error || 'Unknown error'}`;
        }
        
        setWhatsAppError(errorMessage);
        return; // Don't save to database if API call failed
      }
      
      // Message sent successfully via WhatsApp API - backend will save to database
      interactionsDevLog('✅ WhatsApp message sent successfully, backend will save to database');
      
      setWhatsAppInput('');
      
      // Refetch messages - handle both new and legacy leads
      const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
      let query = supabase.from('whatsapp_messages').select('*');
      if (isLegacyLead) {
        const legacyId = parseInt(client.id.replace('legacy_', ''));
        query = query.eq('legacy_id', legacyId);
      } else {
        query = query.eq('lead_id', client.id);
      }
      
      const { data, error } = await query.order('sent_at', { ascending: true });
      if (!error && data) {
        setWhatsAppMessages(data);
      }
      
      // Stage evaluation is handled automatically by database triggers
      
      // Optionally, update interactions timeline
      if (onClientUpdate) await onClientUpdate();
      
      // Clear any previous errors and show success
      setWhatsAppError(null);
      
    } catch (err) {
      console.error('Unexpected error sending WhatsApp message:', err);
      setWhatsAppError('Unexpected error sending WhatsApp message: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  };

  // Helper function to render WhatsApp-style message status
  const renderMessageStatus = (status?: string, errorMessage?: string) => {
    if (!status) return null;
    
    const baseClasses = "w-7 h-7";
    
    switch (status) {
      case 'sent':
        return (
          <svg className={baseClasses} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        );
      case 'pending':
        return (
          <svg className={`${baseClasses} text-gray-400 animate-pulse`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        );
      case 'delivered':
        return (
          <svg className={`${baseClasses} text-gray-500`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l4 4L11 8" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l4 4L17 8" />
          </svg>
        );
      case 'read':
        return (
          <svg className={`${baseClasses} text-black`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l4 4L11 8" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l4 4L17 8" />
          </svg>
        );
      case 'failed':
        return (
          <div className="relative group">
            <svg className={`${baseClasses} text-red-500`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            {errorMessage && (
              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-3 py-2 bg-red-600 text-white text-xs rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 max-w-xs">
                {errorMessage}
                <div className="absolute top-full left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-red-600"></div>
              </div>
            )}
          </div>
        );
      default:
        return null;
    }
  };

  // Handle file selection for WhatsApp
  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    interactionsDevLog('📁 File selected:', file);
    if (file) {
      interactionsDevLog('📁 File details:', {
        name: file.name,
        size: file.size,
        type: file.type
      });
      setSelectedFile(file);
    }
  };

  // Handle emoji selection
  const handleEmojiClick = (emojiObject: any) => {
    const emoji = emojiObject.emoji;
    setWhatsAppInput(prev => prev + emoji);
    setIsEmojiPickerOpen(false);
  };

  // Helper function to detect if message contains only emojis
  const isEmojiOnly = (text: string): boolean => {
    // Simple approach: check if the text length is very short and contains emoji-like characters
    const cleanText = text.trim();
    if (cleanText.length === 0) return false;
    
    // Check if the message is very short (likely emoji-only) and contains non-ASCII characters
    const hasNonAscii = /[^\x00-\x7F]/.test(cleanText);
    const isShort = cleanText.length <= 5; // Most emojis are 1-3 characters
    
    return hasNonAscii && isShort;
  };

  // Send media message via WhatsApp
  const handleSendMedia = async () => {
    if (!selectedFile || !client) {
      interactionsDevLog('❌ Cannot send media - missing file or client:', { selectedFile, client });
      return;
    }

    interactionsDevLog('📤 Starting to send media:', {
      fileName: selectedFile.name,
      fileSize: selectedFile.size,
      fileType: selectedFile.type,
      clientId: client.id,
      clientName: client.name
    });

    // Clear any previous errors
    setWhatsAppError(null);

    // Check if client has phone number
    interactionsDevLog('🔍 Media: Checking phone numbers:', { phone: client.phone, mobile: client.mobile });
    if (!client.phone && !client.mobile) {
      interactionsDevLog('❌ Media: No phone number found, setting error');
      setWhatsAppError('❌ No phone number available for this client. Please add a phone number first.');
      // Add a small delay to ensure the error is displayed
      setTimeout(() => {
        interactionsDevLog('🔍 Media: Error should be visible now');
      }, 100);
      return;
    }

    setUploadingMedia(true);
    let whatsappStatus = 'sent';
    let errorMessage = null;
    
    try {
      // Create FormData for file upload
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('leadId', client.id);
      if (client.phone || client.mobile) {
        formData.append('phoneNumber', String(client.phone || client.mobile));
      }

      // Upload media to WhatsApp
      const uploadResponse = await fetch(buildApiUrl('/api/whatsapp/upload-media'), {
        method: 'POST',
        body: formData,
      });

      const uploadResult = await uploadResponse.json();

      if (!uploadResponse.ok) {
        errorMessage = uploadResult.error || 'Failed to upload media';
        whatsappStatus = 'failed';
        throw new Error(errorMessage);
      }

      // Send media message
      const mediaType = selectedFile.type.startsWith('image/') ? 'image' : 'document';
      const senderName = currentUserFullName || 'You';
      const response = await fetch(buildApiUrl('/api/whatsapp/send-media'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          leadId: client.id,
          mediaUrl: uploadResult.mediaId,
          mediaType: mediaType,
          caption: whatsAppInput.trim() || undefined,
          phoneNumber: client.phone || client.mobile,
          sender_name: senderName
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        if (result.code === 'RE_ENGAGEMENT_REQUIRED') {
          errorMessage = '⚠️ WhatsApp 24-Hour Rule: You can only send template messages after 24 hours of customer inactivity.';
          whatsappStatus = 'failed';
        } else if (result.error?.includes('phone') || result.error?.includes('invalid') || result.error?.includes('format')) {
          errorMessage = '❌ Invalid phone number format. Please check the client\'s phone number.';
          whatsappStatus = 'failed';
        } else if (result.error?.includes('not found') || result.error?.includes('404')) {
          errorMessage = '❌ Phone number not found or not registered on WhatsApp.';
          whatsappStatus = 'failed';
        } else {
          errorMessage = result.error || 'Failed to send media';
          whatsappStatus = 'failed';
        }
        throw new Error(errorMessage);
      }

      // Media sent successfully - clear any previous errors
      setWhatsAppError(null);
      
    } catch (apiError) {
      // API call failed - don't save to database
      console.error('WhatsApp Media API Error:', apiError);
      const errorMessage = apiError instanceof Error ? apiError.message : 'Unknown API error';
      setWhatsAppError('Failed to send media: ' + errorMessage);
      setUploadingMedia(false);
      return; // Don't save to database if API call failed
    }

    // Media sent successfully - backend will save to database
    interactionsDevLog('✅ WhatsApp media sent successfully, backend will save to database');
    
    setWhatsAppInput('');
    setSelectedFile(null);
    setUploadingMedia(false);
    
    // Refetch messages to update the display
    const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
    let query = supabase.from('whatsapp_messages').select('*');
    if (isLegacyLead) {
      const legacyId = parseInt(client.id.replace('legacy_', ''));
      query = query.eq('legacy_id', legacyId);
    } else {
      query = query.eq('lead_id', client.id);
    }
    
    const { data, error } = await query.order('sent_at', { ascending: true });
    if (!error && data) {
      setWhatsAppMessages(data);
    }
    
    // Stage evaluation is handled automatically by database triggers
    
    // Optionally, update interactions timeline
    if (onClientUpdate) await onClientUpdate();
  };

  // 4. Use whatsAppMessages for chat display
  // Replace whatsAppChatMessages with whatsAppMessages in the modal rendering
  // 5. In the timeline, merge WhatsApp messages from DB with other interactions
  // In fetchAndCombineInteractions, fetch WhatsApp messages from DB and merge with manual_interactions and emails
  // Guard to prevent multiple simultaneous fetches
  const isFetchingInteractionsRef = useRef(false);
  /** Incremented when `client.id` changes so in-flight fetches cannot overwrite the next lead's timeline */
  const interactionsFetchGenerationRef = useRef(0);

  const fetchInteractions = useCallback(
    async (options?: { bypassCache?: boolean; quiet?: boolean }) => {
      // Don't fetch if no client
      if (!client?.id) {
        interactionsDevLog('⚠️ InteractionsTab: No client ID, skipping fetch');
        setInteractions([]);
        setEmails([]);
        setInteractionsLoading(false);
        return;
      }
      
      // Prevent multiple simultaneous fetches
      if (isFetchingInteractionsRef.current && !options?.bypassCache) {
        interactionsDevLog('⚠️ InteractionsTab: Already fetching, skipping duplicate request');
        return;
      }
      
      isFetchingInteractionsRef.current = true;
      const skipLoadingSpinner = Boolean(options?.quiet);
      const fetchGenerationAtStart = interactionsFetchGenerationRef.current;

      if (options?.bypassCache) {
        serverTimelineHydratedClients.delete(String(client.id));
      }

      const startTime = performance.now();
      interactionsDevLog('🚀 Starting InteractionsTab fetch...');
      const hasLocalTimeline = timelineHasEmailRows(interactionsRef.current);
      const clientKey = String(client.id);

      if (isMountedRef.current && !skipLoadingSpinner && !hasLocalTimeline) {
        setInteractionsLoading(true);
        setTimelineAwaitingEmails(true);
      }
      try {
        const contactsForFetch = leadContactsRef.current;
        const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
        const legacyId = isLegacyLead ? parseInt(client.id.replace('legacy_', '')) : null;

        const resolveUserFullName = async (): Promise<string | null> => {
          if (currentUserFullName) return currentUserFullName;
          if (userFullNameLoadedRef.current) return currentUserFullName;
          const { data: { user } } = await supabase.auth.getUser();
          if (!user?.id) return null;
          const { data, error } = await supabase
            .from('users')
            .select(`
              full_name,
              employee_id,
              tenants_employee!employee_id(
                display_name
              )
            `)
            .eq('auth_id', user.id)
            .single();
          if (error || !data) return null;
          const employee = Array.isArray(data.tenants_employee)
            ? data.tenants_employee[0]
            : data.tenants_employee;
          const name = employee?.display_name || data.full_name;
          if (isMountedRef.current && name) {
            setCurrentUserFullName(name);
            userFullNameLoadedRef.current = true;
          }
          return name || null;
        };

        const fetchManualInteractionsSource = async (): Promise<any[]> => {
          // Legacy manuals live in leads_leadinteractions (fetchLegacyInteractions), not leads.manual_interactions JSON
          if (isLegacyLead) {
            return [];
          }

          let jsonSource = client.manual_interactions || [];
          if (client.id) {
            try {
              const { data: latestClientData, error: fetchError } = await supabase
                .from('leads')
                .select('manual_interactions')
                .eq('id', client.id)
                .single();
              if (!fetchError && latestClientData?.manual_interactions) {
                jsonSource = latestClientData.manual_interactions;
              }
              return await fetchLeadManualInteractionsMerged(client.id, jsonSource);
            } catch (err) {
              interactionsDevWarn('[InteractionsTab] manual interactions merge fetch failed:', err);
              return dedupeManualInteractionRecords(jsonSource);
            }
          }
          return dedupeManualInteractionRecords(jsonSource);
        };

        // Start slow sources immediately (emails / calls / legacy) so they overlap with phase 1.
        const slowSourcesPromise = Promise.all([
          client?.id ? (async () => {
            try {
              let query = supabase
                .from('call_logs')
                .select(`
                  id,
                  cdate,
                  time,
                  source,
                  destination,
                  status,
                  duration,
                  url,
                  direction,
                  tenants_employee!employee_id (
                    display_name,
                    photo_url
                  )
                `)
                .limit(FETCH_BATCH_SIZE);
              if (isLegacyLead) {
                if (legacyId === null || legacyId === undefined) {
                  return { data: [], error: null };
                }
                query = query.eq('lead_id', legacyId);
              } else {
                query = query.eq('client_id', client.id);
              }
              const { data, error } = await query.order('cdate', { ascending: false });
              return { data, error };
            } catch (error) {
              return { data: [], error };
            }
          })() : Promise.resolve({ data: [], error: null }),

          // Legacy interactions: fetchLegacyInteractions uses tenants_employee join for creator/employee display names
          isLegacyLead && client?.id ? (async () => {
            try {
              const interactions = await fetchLegacyInteractions(client.id, client.name);
              return interactions.slice(0, FETCH_BATCH_SIZE);
            } catch (error) {
              return [];
            }
          })() : Promise.resolve([]),

          client?.id
            ? (async () => {
                // Collect all email addresses for this client (including contacts)
                // This ensures emails are shown in all leads where any of these email addresses match
                const clientEmails = collectClientEmails(client);
                // Also add emails from contacts if available
                const allEmails = [...clientEmails];
                if (contactsForFetch.length > 0) {
                  contactsForFetch.forEach((contact) => {
                    if (contact.email) {
                      const normalized = normalizeEmailForFilter(contact.email);
                      if (normalized && !allEmails.includes(normalized)) {
                        allEmails.push(normalized);
                      }
                    }
                  });
                }
                
                // Build query that matches by lead ID OR email addresses
                // This ensures emails are shown in all leads where the email address matches
                // IMPORTANT: Always include client_id/legacy_id matching to ensure system-sent emails appear
                const emailFilters = buildEmailFilterClauses({
                  clientId: !isLegacyLead ? String(client.id) : null,
                  legacyId: isLegacyLead ? legacyId : null,
                  emails: allEmails,
                });

                interactionsDevLog('📧 InteractionsTab email query:', {
                  isLegacyLead,
                  clientId: !isLegacyLead ? client.id : null,
                  legacyId: isLegacyLead ? legacyId : null,
                  emailFiltersCount: emailFilters.length,
                  emailFilters,
                });

                const { data, error } = await fetchLeadEmailsForTimeline(supabase, {
                  isLegacyLead,
                  legacyId,
                  clientId: client.id,
                  emailFilters,
                  limit: EMAIL_MODAL_LIMIT,
                  select: EMAIL_LIST_SELECT,
                  matchByAddress: true,
                  contactIds: contactsForFetch.map((c: any) => c?.id),
                });
                
                // Debug: Log results
                interactionsDevLog('📧 InteractionsTab email query results:', {
                  count: data?.length || 0,
                  emails: data?.map((e: any) => ({
                    id: e.id,
                    message_id: e.message_id,
                    client_id: e.client_id,
                    legacy_id: e.legacy_id,
                    subject: e.subject,
                    direction: e.direction,
                  })) || [],
                });

                return { data: data || [], error };
              })()
            : Promise.resolve({ data: [], error: null })
        ]);

        // Phase 1: fastest sources — paint timeline before slow call logs / legacy / emails finish
        const [userFullName, manualInteractionsSource, whatsAppResult] = await Promise.all([
          resolveUserFullName(),
          fetchManualInteractionsSource(),
          client?.id
            ? (async () => {
                try {
                  let query = supabase
                    .from('whatsapp_messages')
                    .select(
                      'id, sent_at, sender_name, direction, message, whatsapp_status, error_message, contact_id, lead_id, legacy_id, phone_number, template_id, media_url, media_id, message_type, media_filename, media_mime_type, caption, whatsapp_message_id, business_phone_number_id'
                    )
                    .limit(FETCH_BATCH_SIZE);
                  if (isLegacyLead) {
                    if (legacyId === null) {
                      return { data: [], error: null };
                    }
                    query = query.eq('legacy_id', legacyId);
                  } else {
                    query = query.eq('lead_id', client.id);
                  }
                  let { data, error } = await query.order('sent_at', { ascending: false });
                  if (!error && (data?.length ?? 0) === 0) {
                    const contactIds = contactsForFetch
                      .map((c: any) => Number(c?.id))
                      .filter((id: number) => Number.isFinite(id) && id > 0)
                      .slice(0, 20);
                    if (contactIds.length) {
                      const byContact = await supabase
                        .from('whatsapp_messages')
                        .select(
                          'id, sent_at, sender_name, direction, message, whatsapp_status, error_message, contact_id, lead_id, legacy_id, phone_number, template_id, media_url, media_id, message_type, media_filename, media_mime_type, caption, whatsapp_message_id, business_phone_number_id'
                        )
                        .in('contact_id', contactIds)
                        .limit(FETCH_BATCH_SIZE)
                        .order('sent_at', { ascending: false });
                      data = (byContact.data || []).filter((row: any) => {
                        if (isLegacyLead) {
                          return Number(row.legacy_id) === Number(legacyId);
                        }
                        return String(row.lead_id || '') === String(client.id);
                      });
                      error = byContact.error;
                    }
                  }
                  return { data: data || [], error };
                } catch (err) {
                  return { data: [], error: err };
                }
              })()
            : Promise.resolve({ data: [], error: null }),
        ]);

        // Phase-1 WhatsApp/manual paint removed: it caused a ~1s timeline reorder when emails
        // arrived in the full merge below. Spinner stays until merged is set.

        const [callLogsResult, legacyResult, emailsResult] = await slowSourcesPromise;

        // Process results from parallel queries
        if (emailsResult.error) {
          console.error('❌ Failed to fetch emails for interactions tab:', emailsResult.error);
        }

        // Log WhatsApp query results for debugging
        if (whatsAppResult.error) {
          console.error('❌ Failed to fetch WhatsApp messages for interactions tab:', whatsAppResult.error);
        } else {
          interactionsDevLog(`✅ Fetched ${whatsAppResult.data?.length || 0} WhatsApp messages for interactions tab`);
        }

        const [whatsAppDbMessages, callLogInteractions, legacyInteractions] = [
          // Process WhatsApp messages
          attachWhatsAppReactionBadges(
          dedupeWhatsAppTimelineRows(
          (whatsAppResult.data || []).map((msg: any) => {
            // Ensure sent_at exists and is valid
            const sentAt = msg.sent_at || msg.created_at || new Date().toISOString();
            const sentAtDate = new Date(sentAt);
            
            // Skip messages with invalid dates
            if (isNaN(sentAtDate.getTime())) {
              interactionsDevWarn('⚠️ WhatsApp message has invalid sent_at:', { id: msg.id, sent_at: msg.sent_at });
              return null;
            }
            
            const processedContent = processWhatsAppTemplateMessage(msg, whatsAppTemplates);
            
            // Log if template processing occurred
            if (msg.message !== processedContent && msg.direction === 'out') {
              interactionsDevLog(`✅ Template processed for message ${msg.id}:`, {
                original: msg.message?.substring(0, 50),
                processed: processedContent?.substring(0, 50),
                template_id: msg.template_id
              });
            }
            
            const lookedUpSender = (allEmployees || []).find((emp: any) => {
              if (!emp?.display_name || !msg.sender_name) return false;
              return String(emp.display_name).trim().toLowerCase() === String(msg.sender_name).trim().toLowerCase();
            });
            const employeeName =
              msg.direction === 'out'
                ? resolveWhatsAppOutgoingSenderUi(msg, lookedUpSender?.id).label || msg.sender_name || 'You'
                : msg.sender_name || 'You';

            return {
              id: msg.id,
              date: sentAtDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
              time: sentAtDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
              raw_date: sentAt,
              employee: employeeName,
              direction: msg.direction || 'in',
              kind: 'whatsapp',
              length: '',
              content: processedContent,
              observation: msg.error_message || '',
              editable: false,
              status: msg.whatsapp_status || 'sent',
              error_message: msg.error_message,
              contact_id: msg.contact_id || null,
              lead_id: msg.lead_id || null,
              legacy_id: msg.legacy_id || null,
              phone_number: msg.phone_number || null,
              template_id: msg.template_id || null,
              media_url: msg.media_url || null,
              media_id: msg.media_id || null,
              message_type: msg.message_type || null,
              media_filename: msg.media_filename || null,
              media_mime_type: msg.media_mime_type || null,
              caption: msg.caption || null,
              whatsapp_message_id: msg.whatsapp_message_id || null,
              business_phone_number_id: msg.business_phone_number_id || null,
            };
          }).filter((msg: any) => msg !== null),
          ),
          ),

          // Process call logs
          callLogsResult.data?.map((callLog: any) => {
            const callDate = new Date(callLog.cdate);
            const callTime = callLog.time || '00:00';
            const direction = callLog.direction?.toLowerCase().includes('incoming') ? 'in' : 'out';
            
            // Normalize phone number helper (shared for both employee and client matching)
            const normalizePhone = (p: string): string => {
              if (!p) return '';
              let cleaned = p.replace(/[^\d]/g, '');
              if (cleaned.startsWith('00972')) {
                cleaned = '0' + cleaned.substring(5);
              } else if (cleaned.startsWith('972')) {
                cleaned = '0' + cleaned.substring(3);
              } else if (cleaned.startsWith('00') && cleaned.length > 10) {
                const withoutPrefix = cleaned.substring(2);
                if (withoutPrefix.length >= 9 && !withoutPrefix.startsWith('0')) {
                  cleaned = '0' + withoutPrefix;
                } else {
                  cleaned = withoutPrefix;
                }
              }
              return cleaned;
            };
            
            // Helper to match by extension to employee (phone_ext or mobile_ext)
            // Simple extension matching: if we see "849", check if "849" exists in phone_ext or mobile_ext
            const matchExtensionToEmployee = (ext: string): string | null => {
              if (!ext || !employeePhoneMap || employeePhoneMap.size === 0) return null;
              
              const trimmed = String(ext).trim();
              
              // Simple direct match: check if extension exists in map (from phone_ext or mobile_ext)
              if (employeePhoneMap.has(trimmed)) {
                return employeePhoneMap.get(trimmed) || null;
              }
              
              // If extension has a dash (e.g., "849-decker"), try just the numeric part
              if (trimmed.includes('-')) {
                const numericPart = trimmed.split('-')[0].trim();
                if (numericPart && employeePhoneMap.has(numericPart)) {
                  return employeePhoneMap.get(numericPart) || null;
                }
              }
              
              // Also try numeric-only version (remove any non-digits)
              const numericOnly = trimmed.replace(/[^\d]/g, '');
              if (numericOnly && numericOnly !== trimmed && employeePhoneMap.has(numericOnly)) {
                return employeePhoneMap.get(numericOnly) || null;
              }
              
              return null;
            };
            
            // Helper to match phone/mobile number to client
            const matchPhoneNumberToClient = (phone: string): string | null => {
              if (!phone) return null;
              const normalized = normalizePhone(phone);
              if (!normalized || normalized.length < 9) return null; // Need at least 9 digits for phone number
              
              // Check against client phone/mobile
              const clientPhone = client.phone ? normalizePhone(client.phone) : '';
              const clientMobile = client.mobile ? normalizePhone(client.mobile) : '';
              
              // Exact matches
              if (normalized === clientPhone || normalized === clientMobile) {
                return client.name;
              }
              
              // Partial matches (last 7-9 digits)
              if (normalized.length >= 9) {
                const last9 = normalized.slice(-9);
                const last7 = normalized.slice(-7);
                
                if (clientPhone && (clientPhone.slice(-9) === last9 || clientPhone.slice(-7) === last7)) {
                  return client.name;
                }
                if (clientMobile && (clientMobile.slice(-9) === last9 || clientMobile.slice(-7) === last7)) {
                  return client.name;
                }
              }
              
              return null;
            };
            
            // Helper to match phone/mobile number to employee (fallback if not client)
            const matchPhoneNumberToEmployee = (phone: string): string | null => {
              if (!phone) return null;
              const trimmed = phone.trim();
              const normalized = normalizePhone(trimmed);
              
              // Try exact match first
              if (employeePhoneMap.has(trimmed)) {
                return employeePhoneMap.get(trimmed) || null;
              }
              if (normalized && employeePhoneMap.has(normalized)) {
                return employeePhoneMap.get(normalized) || null;
              }
              
              // Try partial match (last 7-9 digits)
              if (normalized && normalized.length >= 9) {
                const last9 = normalized.slice(-9);
                if (employeePhoneMap.has(last9)) {
                  return employeePhoneMap.get(last9) || null;
                }
                const last7 = normalized.slice(-7);
                if (employeePhoneMap.has(last7)) {
                  return employeePhoneMap.get(last7) || null;
                }
              }
              
              return null;
            };
            
            // Helper to match phone number to contact by last 4 digits
            const matchPhoneNumberToContact = (phone: string): string | null => {
              if (!phone || contactsForFetch.length === 0) return null;
              
              const normalized = normalizePhone(phone);
              if (!normalized || normalized.length < 4) return null; // Need at least 4 digits
              
              const last4 = normalized.slice(-4);
              
              // Try to match against all contacts' phone and mobile numbers
              for (const contact of contactsForFetch) {
                if (contact.phone) {
                  const contactPhoneNormalized = normalizePhone(contact.phone);
                  if (contactPhoneNormalized && contactPhoneNormalized.slice(-4) === last4) {
                    return contact.name;
                  }
                }
                if (contact.mobile) {
                  const contactMobileNormalized = normalizePhone(contact.mobile);
                  if (contactMobileNormalized && contactMobileNormalized.slice(-4) === last4) {
                    return contact.name;
                  }
                }
              }
              
              return null;
            };
            
            // Determine employee name:
            // - For outbound calls: employee who made the call (source)
            // - For inbound calls: employee who received the call (destination)
            let employeeName: string | null = null;
            
            // Debug: log for first few calls
            const callLogsArray = callLogsResult?.data || [];
            const isDebugCall = callLogsArray.indexOf(callLog) < 2;
            
            // First, try to get employee name from the JOIN
            if (callLog.tenants_employee) {
              const employee = Array.isArray(callLog.tenants_employee) ? callLog.tenants_employee[0] : callLog.tenants_employee;
              if (employee?.display_name) {
                employeeName = employee.display_name;
                if (isDebugCall) {
                  interactionsDevLog(`✅ Employee name from JOIN for call ${callLog.id}: "${employeeName}"`);
                }
              } else if (isDebugCall) {
                interactionsDevLog(`⚠️ JOIN has employee but no display_name for call ${callLog.id}:`, employee);
              }
            } else {
              // JOIN didn't provide employee - this is where we need phone matching
              // Log this for debugging
              if (isDebugCall) {
                interactionsDevLog(`⚠️ No JOIN employee data for call ${callLog.id}, will try phone matching. Source: "${callLog.source}", Destination: "${callLog.destination}", Direction: "${direction}", Map ready: ${employeePhoneMap.size > 0 ? 'YES' : 'NO'}`);
              }
            }
            
            // If JOIN didn't provide employee name, try matching extensions first (simple direct match)
            if (!employeeName) {
              if (isDebugCall) {
                interactionsDevLog(`🔍 Starting extension/phone matching for call ${callLog.id}. Map size: ${employeePhoneMap.size}`);
                interactionsDevLog(`🔍 Source: "${callLog.source}", Destination: "${callLog.destination}", Direction: "${direction}"`);
              }
              
              // Determine which field to check based on direction
              // For outbound: source is the employee extension
              // For inbound: destination is the employee extension
              const primaryField = direction === 'out' ? callLog.source : callLog.destination;
              const secondaryField = direction === 'out' ? callLog.destination : callLog.source;
              
              // Try primary field first (most likely to be the employee extension)
              if (primaryField) {
                const cleaned = String(primaryField).trim();
                
                // If it's a short number (2-4 digits), it's likely an extension - match directly
                if (/^\d+$/.test(cleaned) && cleaned.length >= 2 && cleaned.length <= 4) {
                  employeeName = matchExtensionToEmployee(cleaned);
                  if (employeeName && isDebugCall) {
                    interactionsDevLog(`✅ Matched extension "${cleaned}" to employee "${employeeName}"`);
                  }
                }
                // If it has a dash (e.g., "849-decker"), try just the numeric part
                else if (cleaned.includes('-')) {
                  const numericPart = cleaned.split('-')[0].trim();
                  if (/^\d+$/.test(numericPart) && numericPart.length >= 2 && numericPart.length <= 4) {
                    employeeName = matchExtensionToEmployee(numericPart);
                    if (employeeName && isDebugCall) {
                      interactionsDevLog(`✅ Matched extension "${numericPart}" (from "${cleaned}") to employee "${employeeName}"`);
                    }
                  }
                }
                
                // If extension matching didn't work, try as phone number (for longer numbers)
                if (!employeeName && cleaned.length > 4) {
                  employeeName = matchPhoneNumberToEmployee(cleaned);
                  if (employeeName && isDebugCall) {
                    interactionsDevLog(`✅ Matched phone "${cleaned}" to employee "${employeeName}"`);
                  }
                }
              }
              
              // If primary field didn't match, try secondary field as fallback
              if (!employeeName && secondaryField) {
                const cleaned = String(secondaryField).trim();
                
                // Try extension matching for short numbers
                if (/^\d+$/.test(cleaned) && cleaned.length >= 2 && cleaned.length <= 4) {
                  employeeName = matchExtensionToEmployee(cleaned);
                  if (employeeName && isDebugCall) {
                    interactionsDevLog(`✅ Matched extension "${cleaned}" (secondary) to employee "${employeeName}"`);
                  }
                }
                // Try phone matching for longer numbers
                else if (!employeeName && cleaned.length > 4) {
                  employeeName = matchPhoneNumberToEmployee(cleaned);
                  if (employeeName && isDebugCall) {
                    interactionsDevLog(`✅ Matched phone "${cleaned}" (secondary) to employee "${employeeName}"`);
                  }
                }
              }
            }
            
            // Final fallback for employee name - show "Unknown" if we can't match
            if (!employeeName) {
              if (isDebugCall) {
                interactionsDevLog(`❌ Could not match employee for call ${callLog.id}. Source: "${callLog.source}", Destination: "${callLog.destination}", Map size: ${employeePhoneMap.size}`);
              }
              employeeName = 'Unknown';
            } else if (isDebugCall) {
              interactionsDevLog(`✅ Final employee name for call ${callLog.id}: "${employeeName}"`);
            }
            
            // Determine recipient name for "To:" field:
            // - For outbound calls: destination (client we called) - this is the recipient
            // - For inbound calls: destination (employee who received the call) - this is the recipient
            const recipientPhone = direction === 'out' ? callLog.destination : callLog.destination;
            let recipientName: string | null = null;
            
            if (recipientPhone) {
              // First try to match phone/mobile number to client
              if (recipientPhone.length > 4) {
                recipientName = matchPhoneNumberToClient(recipientPhone);
              }
              
              // If not a client, try matching to employee (fallback)
              if (!recipientName) {
                // Try extension match first
                if (recipientPhone.length >= 2 && recipientPhone.length <= 4) {
                  recipientName = matchExtensionToEmployee(recipientPhone);
                }
                // Then try phone number match
                if (!recipientName && recipientPhone.length > 4) {
                  recipientName = matchPhoneNumberToEmployee(recipientPhone);
                }
              }
              
              // If still no match, try matching to lead contacts by last 4 digits
              if (!recipientName && recipientPhone.length >= 4) {
                recipientName = matchPhoneNumberToContact(recipientPhone);
                if (recipientName && isDebugCall) {
                  interactionsDevLog(`✅ Matched recipient phone "${recipientPhone}" to contact "${recipientName}" by last 4 digits`);
                }
              }
              
              // If still no match, show the phone number
              if (!recipientName) {
                recipientName = recipientPhone;
              }
            }
            
            const duration = callLog.duration ? `${Math.floor(callLog.duration / 60)}:${(callLog.duration % 60).toString().padStart(2, '0')}` : '0:00';
            
            let content = '';
            if (callLog.source && callLog.destination) {
              content = `From: ${callLog.source}, To: ${callLog.destination}`;
            } else if (callLog.source) {
              content = `From: ${callLog.source}`;
            } else if (callLog.destination) {
              content = `To: ${callLog.destination}`;
            } else {
              content = 'Call logged';
            }
            
            return {
              id: `call_${callLog.id}`,
              date: callDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
              time: callTime,
              raw_date: new Date(
                interactionTimestampMs({
                  kind: 'call',
                  date: callDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
                  time: callTime,
                  raw_date: callLog.cdate,
                }) || Date.parse(callLog.cdate) || Date.now(),
              ).toISOString(),
              employee: employeeName,
              direction: direction,
              kind: 'call',
              length: duration,
              content: content,
              observation: '',
              editable: false,
              status: callLog.status,
              call_log: callLog,
              recording_url: callLog.url,
              call_duration: callLog.duration,
              employee_data: callLog.tenants_employee,
              recipient_name: recipientName || null, // Store the recipient name for display in "To:" field
            };
          }) || [],

          // Process legacy interactions
          // Note: We used to filter out calls here to avoid duplicates with call_logs table,
          // but this was also filtering out manual call interactions saved to leads_leadinteractions.
          // Now we keep all legacy interactions and rely on deduplication logic elsewhere.
          (() => {
            const legacyInteractions = Array.isArray(legacyResult) ? legacyResult : [];
            const clientLeadId = isLegacyLead ? legacyId : client.id;
            interactionsDevLog(`📊 [InteractionsTab] Legacy interactions from fetchLegacyInteractions for lead ${clientLeadId}:`, {
              leadId: clientLeadId,
              legacyResultType: Array.isArray(legacyResult) ? 'array' : typeof legacyResult,
              legacyInteractionsCount: legacyInteractions.length,
              legacyInteractionIds: legacyInteractions.slice(0, 20).map((i: any) => i.id)
            });
            return legacyInteractions;
          })()
        ];

        // Manual interactions — already fetched in phase 1 (manualInteractionsSource)
        const manualInteractions = manualInteractionsSource.map((i: any) => {
          // CRITICAL: Check if we have an optimistic update for this interaction
          // If so, use the optimistic values (from editData) instead of database values
          const interactionId = i.id;
          const optimisticUpdate = optimisticUpdatesRef.current.get(interactionId) || 
                                   optimisticUpdatesRef.current.get(Number(interactionId));
          
          // If we have an optimistic update, use those values (they're from editData, the source of truth)
          if (optimisticUpdate) {
            interactionsDevLog('🔄 [InteractionsTab] Using optimistic update for manual interaction:', {
              id: interactionId,
              optimistic: optimisticUpdate,
              database: { date: i.date, time: i.time, raw_date: i.raw_date }
            });
            // Override with optimistic values
            i.date = optimisticUpdate.date;
            i.time = optimisticUpdate.time;
            i.raw_date = optimisticUpdate.raw_date;
          }
          
          // Use recipient_name if already set (from when interaction was saved)
          // Otherwise, calculate it based on direction
          let recipientName = i.recipient_name;
          
          if (!recipientName) {
            // Fallback: calculate recipient_name based on direction
            if (i.direction === 'out') {
              // Outgoing: we contacted client/contact - recipient is contact/client
              recipientName = i.contact_name || client.name;
            } else {
              // Incoming: client/contact contacted us - recipient is the employee who saved it
              // Note: i.employee is the sender (contact/client) for incoming, not the recipient
              // Use userFullName as fallback since we don't have the saved employee name here
              recipientName = userFullName || 'You';
            }
          }
          
          // Set sender (employee field) based on direction
          let employeeDisplay = '';
          if (i.direction === 'out') {
            // Outgoing: employee is sender
            employeeDisplay = i.employee || userFullName || 'You';
          } else {
            // Incoming: client/contact is sender
            employeeDisplay = i.contact_name || client.name;
          }
          
          // CRITICAL: Ensure raw_date exists - construct from date and time if missing
          // Prefer date+time (what the drawer shows) so sort and display stay in sync.
          let rawDate = i.raw_date;
          const fromDateTime = interactionTimestampMs({
            kind: i.kind,
            id: i.id,
            editable: true,
            date: i.date,
            time: i.time,
            raw_date: i.raw_date,
          });
          if (fromDateTime) {
            rawDate = new Date(fromDateTime).toISOString();
          } else if (!rawDate && i.date && i.time) {
            // Only calculate raw_date if it's missing - this preserves edited values
            // Try to parse date and time to create ISO string
            try {
              // Handle different date formats (DD/MM/YYYY, DD.MM.YY, YYYY-MM-DD, etc.)
              const dateStr = i.date;
              const timeStr = i.time;
              
              let parsedDate: Date | null = null;
              
              // Try DD/MM/YYYY or DD.MM.YY format first (common in en-GB)
              if (dateStr.includes('/') || dateStr.includes('.')) {
                const separator = dateStr.includes('/') ? '/' : '.';
                const parts = dateStr.split(separator);
                if (parts.length === 3) {
                  const [day, month, year] = parts;
                  const fullYear = year.length === 2 ? `20${year}` : year;
                  parsedDate = new Date(`${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${timeStr}`);
                }
              } else if (dateStr.includes('-')) {
                // Try YYYY-MM-DD format
                parsedDate = new Date(`${dateStr}T${timeStr}`);
              } else {
                // Try to parse as-is
                parsedDate = new Date(`${dateStr} ${timeStr}`);
              }
              
              if (parsedDate && !isNaN(parsedDate.getTime())) {
                rawDate = parsedDate.toISOString();
              } else {
                // Fallback: use current date if parsing fails
                interactionsDevWarn('Failed to parse date/time for manual interaction, using current date:', { date: i.date, time: i.time });
                rawDate = new Date().toISOString();
              }
            } catch (error) {
              interactionsDevWarn('Error parsing date/time for manual interaction:', { date: i.date, time: i.time, error });
              // Fallback: use current date if parsing fails
              rawDate = new Date().toISOString();
            }
          } else if (!rawDate) {
            // If no date/time at all, use current date as fallback
            rawDate = new Date().toISOString();
          }
          
          // CRITICAL: If raw_date exists but date/time don't match, trust raw_date
          // This ensures that after editing, the raw_date is preserved even if date/time format is different
          // The raw_date is the source of truth for display purposes
          
          return {
            ...i,
            employee: employeeDisplay,
            recipient_name: recipientName, // Store recipient for display
            raw_date: rawDate, // Ensure raw_date is always set
          };
        });
        
        // Debug: Log manual interactions processing
        if (manualInteractions.length > 0) {
          interactionsDevLog(`📋 [InteractionsTab] Processed ${manualInteractions.length} manual interactions:`, {
            leadId: isLegacyLead ? legacyId : client.id,
            interactions: manualInteractions.map(i => ({
              id: i.id,
              kind: i.kind,
              hasRawDate: !!i.raw_date,
              raw_date: i.raw_date,
              date: i.date,
              time: i.time
            }))
          });
        }
        
        // 2. Email interactions - prioritise freshly fetched emails, fallback to client prop
        const clientEmails = emailsResult.data || [];
        
        // Build employee email-to-name mapping for email sender matching
        const employeeEmailMap = await buildEmployeeEmailToNameMap();
        
        const sortedEmails = dedupeEmailsForSidepanel([...clientEmails]).sort((a: any, b: any) => {
          const aDate = new Date(a.sent_at || 0).getTime();
          const bDate = new Date(b.sent_at || 0).getTime();
          return bDate - aDate;
        });

        const missingBodyIds = sortedEmails
          .filter((e: any) => emailNeedsFullBody(e))
          .flatMap((e: any) => [e.id, e.message_id]);
        if (missingBodyIds.length > 0) {
          const bodiesById = await fetchEmailBodiesByIds(supabase, missingBodyIds, 200);
          if (bodiesById.size > 0) {
            sortedEmails.forEach((e: any) => {
              const html =
                (e?.id != null ? bodiesById.get(String(e.id)) : undefined) ||
                (e?.message_id ? bodiesById.get(String(e.message_id)) : undefined);
              if (html && emailNeedsFullBody(e)) {
                e.body_html = html;
                e.body_hydrated = true;
              }
            });
          }
        }
        
        const emailPlainText = (htmlOrText: string) =>
          htmlOrText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

        const emailsNeedingHydration: any[] = [];

        const emailInteractions = sortedEmails
          .map((e: any) => {
            const emailDate = new Date(e.sent_at);
            if (Number.isNaN(emailDate.getTime())) return null;

            const bodyHtml = e.body_html ? formatEmailBodyForTimeline(e.body_html) : null;
            const bodyPreview = e.body_preview ? formatEmailBodyForTimeline(e.body_preview) : '';
            const subject = (e.subject || '').trim();

            let body = '';
            if (bodyHtml && emailPlainText(bodyHtml).length > 0) {
              body = bodyHtml;
            } else if (bodyPreview && emailPlainText(bodyPreview).length > 0) {
              body = bodyPreview;
            } else if (subject) {
              body = formatEmailBodyForTimeline(subject);
            } else {
              body = formatEmailBodyForTimeline('(No preview)');
            }

            const timelineId = stableEmailRowId(e) || (e.id != null ? String(e.id) : '');
            if (!timelineId) {
              return null;
            }

            if (emailNeedsFullBody(e) && userId) {
              emailsNeedingHydration.push(e);
            }

          // CRITICAL: Determine direction based on sender email
          // Simple rule: If sender is from office → employee to client (outgoing)
          //              If sender is NOT from office → client to employee (incoming)
          // This ensures we NEVER have client-to-client emails
          const senderEmail = e.sender_email || '';
          const isFromOffice = isOfficeEmail(senderEmail);
          
          // Override direction field based on sender
          // If sender is from office domain, it's always outgoing (employee to client)
          // If sender is NOT from office, it's always incoming (client to employee)
          let correctedDirection: 'outgoing' | 'incoming';
          if (isFromOffice) {
            correctedDirection = 'outgoing'; // Employee to client
          } else {
            correctedDirection = 'incoming'; // Client to employee
          }
          
          // Get sender display name - use employee display_name for office emails
          let senderDisplayName = null;
          if (isFromOffice) {
            // For team/user emails: use employee display_name from cache if available
            senderDisplayName = employeeEmailMap.get(senderEmail.toLowerCase()) || e.sender_name || null;
          }
          
          // Convert correctedDirection to timeline format ('outgoing'/'incoming' -> 'out'/'in')
          const isOutgoing = correctedDirection === 'outgoing';
          
          // Get employee name for timeline display - EXACT SAME LOGIC AS EMAIL MODAL DISPLAY (lines 5611-5624)
          let employeeName: string;
          let employeeRecipientName: string | null = null; // For incoming emails, store who received it
          
          if (isOutgoing) {
            // Prefer map / DB sender_name / email — never invent the logged-in user as sender.
            employeeName = resolveOutgoingSenderLabel(
              {
                sender_display_name: senderDisplayName,
                sender_name: e.sender_name,
                from: senderEmail,
                sender_email: senderEmail,
              },
              { currentUserFullName: userFullName, currentUserEmail: userEmail },
            );
          } else {
            let contactName: string | null = null;
            if (e.contact_id && contactsForFetch.length > 0) {
              const contact = contactsForFetch.find((c: any) => c.id === Number(e.contact_id));
              if (contact) contactName = contact.name;
            }
            employeeName = contactName || client.name || senderEmail || 'Client';
            
            // For incoming emails (client to employee), find the employee recipient
            const recipientList = e.recipient_list?.toLowerCase() || '';
            const recipients = recipientList.split(/[,;]/).map((r: string) => r.trim().toLowerCase()).filter((r: string) => r);
            
            // Find employee email in recipient list
            for (const recipientEmail of recipients) {
              if (isAiAgentEmail(recipientEmail)) {
                employeeRecipientName = AI_AGENT_DISPLAY_NAME;
                break;
              }
              if (isOfficeEmail(recipientEmail)) {
                // Get employee name from employeeEmailMap
                employeeRecipientName = employeeEmailMap.get(recipientEmail) || recipientEmail;
                break;
              }
            }
            
            // Fallback if no employee found
            if (!employeeRecipientName) {
              employeeRecipientName = userFullName || 'Team';
            }
          }
          
          return {
            id: timelineId,
            db_id: e.id ?? null,
            message_id: e.message_id ?? null,
            date: emailDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
            time: emailDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
            raw_date: e.sent_at,
            employee: employeeName,
            direction: isOutgoing ? 'out' : 'in',
            kind: 'email',
            length: '',
            content: body,
            subject: e.subject || '',
            observation: e.observation || '',
            editable: false, // Actual emails are not editable, only manual emails are
            status: e.status,
            body_html: bodyHtml,
            body_hydrated: Boolean(e.body_hydrated),
            body_preview: bodyPreview || null,
            contact_id: e.contact_id || null,
            sender_email: senderEmail || null,
            recipient_list: e.recipient_list || null,
            employee_recipient_name: employeeRecipientName, // Store employee recipient for incoming emails
            attachments: parseEmailAttachmentsFromDb(e.attachments),
          };
          })
          .filter((interaction: any) => interaction !== null);

        if (emailsNeedingHydration.length > 0 && userId) {
          const emailsToHydrate = emailsNeedingHydration.map((e: any) => ({
            id: stableEmailRowId(e),
            db_id: e.id ?? null,
            message_id: e.message_id || null,
            subject: e.subject || '',
            bodyPreview: e.body_preview || '',
            body_html: e.body_html || null,
            body_hydrated: Boolean(e.body_hydrated),
            body_preview: e.body_preview || null,
          }));
          setTimeout(() => {
            hydrateEmailBodies(emailsToHydrate).catch((err) => {
              console.error('Error hydrating email bodies in interactions list:', err);
            });
          }, 100);
        }
      
        // Helper function to normalize line breaks for manual email interactions
        const normalizeManualContent = (content: string): string => {
          if (!content) return '';
          
          // Check if content already has HTML tags
          const hasHtmlTags = /<[^>]+>/.test(content);
          
          let normalized = content;
          
          if (hasHtmlTags) {
            // Content already has HTML - normalize existing <br> tags and line breaks
            // First, normalize line endings in the HTML
            normalized = normalized
              .replace(/\r\n/g, '\n')
              .replace(/\r/g, '\n');
            
            // Replace existing <br> tags with placeholder to avoid duplication
            const brPlaceholder = '__BR_PLACEHOLDER__';
            normalized = normalized.replace(/<br\s*\/?>/gi, brPlaceholder);
            
            // Normalize multiple consecutive line breaks (3+ to 2)
            normalized = normalized.replace(/\n{3,}/g, '\n\n');
            
            // Convert newlines to <br> tags
            normalized = normalized.replace(/\n\n/g, '__PARA_BREAK__');
            normalized = normalized.replace(/\n/g, '<br>');
            normalized = normalized.replace(/__PARA_BREAK__/g, '<br><br>');
            
            // Restore original <br> tags (they were already there)
            normalized = normalized.replace(new RegExp(brPlaceholder, 'g'), '<br>');
            
            // Collapse 3+ consecutive <br> tags to exactly 2
            normalized = normalized.replace(/(<br\s*\/?>\s*){3,}/gi, '<br><br>');
          } else {
            // Plain text - normalize line endings
            normalized = normalized
              .replace(/\r\n/g, '\n')
              .replace(/\r/g, '\n');
            
            // Collapse excessive consecutive line breaks (3+ to 2 for paragraph spacing)
            normalized = normalized.replace(/\n{3,}/g, '\n\n');
            
            // Convert to HTML: single newline becomes <br>, double newline becomes <br><br>
            normalized = normalized.replace(/\n\n/g, '__PARA_BREAK__');
            normalized = normalized.replace(/\n/g, '<br>');
            normalized = normalized.replace(/__PARA_BREAK__/g, '<br><br>');
          }
          
          // Wrap in div with proper styling if not already wrapped
          if (!normalized.includes('<div')) {
            normalized = `<div dir="auto" style="font-family: 'Segoe UI', Arial, 'Helvetica Neue', sans-serif; white-space: normal; line-height: 1.6;">${normalized}</div>`;
          }
          
          return normalized;
        };
        
        // Process legacy interactions to set recipient_name correctly (similar to manual interactions)
        const processedLegacyInteractions = (legacyInteractions || []).map((i: any) => {
          const interactionId = i.id;
          const optimisticUpdate =
            optimisticUpdatesRef.current.get(interactionId) ||
            optimisticUpdatesRef.current.get(String(interactionId));
          if (optimisticUpdate) {
            i.date = optimisticUpdate.date;
            i.time = optimisticUpdate.time;
            i.raw_date = optimisticUpdate.raw_date;
          }

          // Normalize content for email_manual and whatsapp_manual interactions
          let normalizedContent = i.content;
          if ((i.kind === 'email_manual' || i.kind === 'whatsapp_manual') && i.content) {
            normalizedContent = normalizeManualContent(i.content);
          }
          
          // Use recipient_name from transformation if available
          // The transformation already handles contact_name and employee name correctly
          // For outgoing: recipient is contact/client
          // For incoming: recipient is the employee who saved the interaction
          let recipientName = i.recipient_name;
          if (!recipientName) {
            // Fallback: calculate recipient_name based on direction
            if (i.direction === 'out') {
              // Outgoing: use contact_name if available, otherwise client name
              recipientName = i.contact_name || client.name;
            } else {
              // Incoming: client/contact contacted us, so recipient is the employee who saved it
              // Note: i.employee is the sender (contact/client) for incoming, not the recipient
              // We need to use the employee who created/saved the interaction
              // Since we don't have that info here, use a generic fallback
              recipientName = userFullName || 'Team';
            }
          }
          
          return {
            ...i,
            recipient_name: recipientName, // Store recipient for display (uses contact_name if available)
            content: normalizedContent, // Store normalized content
            // Preserve contact_id and contact_name from transformation
            contact_id: i.contact_id,
            contact_name: i.contact_name,
            raw_date: new Date(
              interactionTimestampMs({
                ...i,
                editable: true,
              }) || Date.now(),
            ).toISOString(),
          };
        });
        
        // Combine all interactions
        const combined = [...manualInteractions, ...emailInteractions, ...whatsAppDbMessages, ...callLogInteractions, ...processedLegacyInteractions];
        
        // Log combined count before filtering
        const clientLeadId = isLegacyLead ? legacyId : client.id;
        interactionsDevLog(`📊 [InteractionsTab] Combined interactions for lead ${clientLeadId}:`, {
          leadId: clientLeadId,
          manualCount: manualInteractions.length,
          emailCount: emailInteractions.length,
          whatsAppCount: whatsAppDbMessages.length,
          callLogCount: callLogInteractions.length,
          legacyCount: processedLegacyInteractions.length,
          totalCombined: combined.length
        });
        
        // Filter out interactions with invalid dates and log for debugging
        const filteredOutByReason: Record<string, number> = {};
        const filteredOutDetails: Array<{id: any, kind: any, reason: string, raw_date?: string, subject?: string, contentLength?: number}> = [];
        const validInteractions = combined.filter((interaction: any) => {
          if (!interactionTimestampMs(interaction)) {
            filteredOutByReason['invalid_raw_date'] = (filteredOutByReason['invalid_raw_date'] || 0) + 1;
            filteredOutDetails.push({ id: interaction.id, kind: interaction.kind, reason: 'invalid_timestamp', raw_date: interaction.raw_date });
            return false;
          }
          
          if (!emailInteractionVisibleOnTimeline(interaction)) {
            filteredOutByReason['email_empty'] = (filteredOutByReason['email_empty'] || 0) + 1;
            filteredOutDetails.push({
              id: interaction.id,
              kind: interaction.kind,
              reason: 'email_empty',
            });
            return false;
          }

          return true;
        });
        
        // Log filtering results
        interactionsDevLog(`📊 [InteractionsTab] After filtering validInteractions for lead ${clientLeadId}:`, {
          leadId: clientLeadId,
          beforeFiltering: combined.length,
          afterFiltering: validInteractions.length,
          filteredOut: combined.length - validInteractions.length,
          filteredOutByReason,
          filteredOutDetails: filteredOutDetails.slice(0, 20) // First 20 for debugging
        });
        
        // Deduplicate interactions — normalize ids only for MANUAL interactions (legacy JSON stored
        // bare numeric timestamps that must dedupe against `manual_<ts>` rows).
        // IMPORTANT: real DB rows (whatsapp/email/call) often have numeric ids too — we must NOT
        // rewrite those to `manual_*`, otherwise the click handler treats them as manual entries
        // and opens the edit drawer instead of the WhatsApp/email modal.
        const duplicateIds = new Set<string>();
        const seenNormalizedIds = new Set<string>();
        const uniqueById = validInteractions.filter((interaction: any) => {
          const rawId = interaction.id != null ? String(interaction.id) : '';
          const isManualRow = rawId.startsWith('manual_') || interaction.editable === true;
          const normId = isManualRow ? normalizeManualInteractionId(rawId) : rawId;
          if (!normId) return true;
          if (seenNormalizedIds.has(normId)) {
            duplicateIds.add(normId);
            return false;
          }
          seenNormalizedIds.add(normId);
          if (isManualRow && normId !== rawId) {
            interaction.id = normId;
          }
          return true;
        });
        
        interactionsDevLog(`📊 [InteractionsTab] After deduplication by ID for lead ${clientLeadId}:`, {
          leadId: clientLeadId,
          beforeDedup: validInteractions.length,
          afterDedup: uniqueById.length,
          duplicatesRemoved: validInteractions.length - uniqueById.length,
          duplicateIds: Array.from(duplicateIds).slice(0, 20) // First 20 for debugging
        });

        // Legacy: drop stale manual_* JSON rows when legacy_<same id> already loaded from DB
        let interactionsAfterLegacyManualDedup = uniqueById;
        if (isLegacyLead) {
          const legacyNumericKeys = new Set(
            uniqueById
              .filter((i) => String(i.id).startsWith('legacy_'))
              .map((i) => legacyInteractionNumericKey(i.id))
              .filter((k): k is string => Boolean(k)),
          );
          interactionsAfterLegacyManualDedup = uniqueById.filter((i) => {
            const sid = String(i.id ?? '');
            if (!sid.startsWith('manual_')) return true;
            const num = legacyInteractionNumericKey(sid);
            return !num || !legacyNumericKeys.has(num);
          });
          if (interactionsAfterLegacyManualDedup.length !== uniqueById.length) {
            interactionsDevLog(
              `📊 [InteractionsTab] Removed ${uniqueById.length - interactionsAfterLegacyManualDedup.length} duplicate manual_* JSON rows on legacy lead`,
            );
          }
        }

        const uniqueInteractions = dedupeWhatsAppTimelineRows(
          dedupeTimelineEmailLikeRows(interactionsAfterLegacyManualDedup),
        );

        interactionsDevLog(`📊 [InteractionsTab] After email/manual cross-source dedupe for lead ${clientLeadId}:`, {
          leadId: clientLeadId,
          beforeEmailDedup: interactionsAfterLegacyManualDedup.length,
          afterEmailDedup: uniqueInteractions.length,
          emailBreakdown: {
            totalEmails: uniqueInteractions.filter((i: any) => i.kind === 'email' || i.kind === 'email_manual').length,
            syncedEmails: uniqueInteractions.filter((i: any) => i.kind === 'email' && !String(i.id).startsWith('manual_') && !String(i.id).startsWith('legacy_')).length,
            manualEmails: uniqueInteractions.filter((i: any) => String(i.id).startsWith('manual_') || i.kind === 'email_manual').length,
            legacyEmails: uniqueInteractions.filter((i: any) => i.kind === 'email' && String(i.id).startsWith('legacy_')).length,
          }
        });
        
        interactionsDevLog(`📊 [InteractionsTab] FINAL COUNT for lead ${clientLeadId}:`, {
          leadId: clientLeadId,
          finalCount: uniqueInteractions.length,
          breakdown: {
            manual: uniqueInteractions.filter((i: any) => !i.id?.toString().startsWith('legacy_') && !i.id?.toString().startsWith('call_') && i.kind !== 'email' && i.kind !== 'whatsapp').length,
            email: uniqueInteractions.filter((i: any) => i.kind === 'email').length,
            whatsapp: uniqueInteractions.filter((i: any) => i.kind === 'whatsapp').length,
            call: uniqueInteractions.filter((i: any) => i.kind === 'call').length,
            legacy: uniqueInteractions.filter((i: any) => i.id?.toString().startsWith('legacy_')).length,
            callLog: uniqueInteractions.filter((i: any) => i.id?.toString().startsWith('call_')).length
          }
        });
        
        const sorted = sortInteractionsByDate(uniqueInteractions);

        // Merge optimistic rows only when absent (legacy: legacy_*; new leads: manual_*)
        const sortedIds = new Set(
          sorted.map((i: Interaction) => {
            const sid = String(i.id ?? '');
            if (isLegacyLead) {
              return sid.startsWith('legacy_') ? sid : normalizeManualInteractionId(i.id);
            }
            return normalizeManualInteractionId(i.id);
          }),
        );
        const orphanManuals = interactionsRef.current.filter((i: Interaction) => {
          const sid = String(i.id ?? '');
          if (isLegacyLead) {
            if (sid.startsWith('manual_') || sid.startsWith('legacy_pending_')) return false;
            return sid.startsWith('legacy_') && !sortedIds.has(sid);
          }
          const normId = normalizeManualInteractionId(i.id);
          return normId.startsWith('manual_') && !sortedIds.has(normId);
        });
        const merged =
          orphanManuals.length > 0
            ? sortInteractionsByDate([...orphanManuals, ...sorted])
            : sorted;
        
        // Log WhatsApp messages count for debugging
        const whatsappCount = merged.filter((i: any) => i.kind === 'whatsapp').length;
        if (whatsappCount > 0) {
          interactionsDevLog(`✅ Processed ${whatsappCount} WhatsApp messages in interactions timeline`);
        }
        
        const formattedEmailsForModal = sortedEmails.slice(0, EMAIL_MODAL_LIMIT).map((e: any) => {
          const previewSource = e.body_html || e.body_preview || e.subject || '';
          const sanitizedPreview = previewSource
            ? ensureFormattedEmailHtml(previewSource)
            : ensureFormattedEmailHtml(e.subject || '');

          const senderEmail = e.sender_email || '';
          const isFromOffice = isOfficeEmail(senderEmail);
          let correctedDirection = e.direction;
          if (isFromOffice) correctedDirection = 'outgoing';
          const senderDisplayName = isFromOffice
            ? employeeEmailMap.get(senderEmail.toLowerCase()) || e.sender_name || null
            : null;

          return {
            id: stableEmailRowId(e),
            db_id: e.id ?? null,
            message_id: e.message_id ?? null,
            subject: e.subject,
            from: senderEmail,
            to: e.recipient_list,
            date: e.sent_at,
            sent_at: e.sent_at,
            bodyPreview: sanitizedPreview,
            body_html: e.body_html && !emailNeedsFullBody(e)
              ? ensureFormattedEmailHtml(e.body_html)
              : null,
            body_hydrated: Boolean(e.body_hydrated) || Boolean(e.body_html && !emailNeedsFullBody(e)),
            body_preview: sanitizedPreview,
            direction: correctedDirection,
            attachments: parseEmailAttachmentsFromDb(e.attachments),
            sender_name: e.sender_name || null,
            sender_display_name: senderDisplayName,
            contact_id: e.contact_id ?? null,
          };
        });
        // Always set interactions - React will handle unmounted components gracefully
        // If component remounts, we want the data anyway
        const whatsappInSorted = merged.filter((i: any) => i.kind === 'whatsapp').length;
        interactionsDevLog(`📊 Setting interactions: ${merged.length} total, ${whatsappInSorted} WhatsApp messages`);
        interactionsDevLog(`📊 isMountedRef.current: ${isMountedRef.current}`);
        
        if (!isMountedRef.current) {
          interactionsDevWarn('⚠️ Component appears unmounted, but setting interactions anyway (component may remount)');
        }

        if (fetchGenerationAtStart !== interactionsFetchGenerationRef.current) {
          interactionsDevWarn('⚠️ Interactions fetch completed for a previous lead; skipping state update');
          return;
        }

        setInteractions((prev) => {
          const incoming = merged as Interaction[];
          const reconciled = reconcileOptimisticEmailRows(prev, incoming);
          // First settle: always take the full merge so we don't flash a partial timeline.
          if (!timelineHasEmailRows(prev) && timelineHasEmailRows(reconciled)) {
            return reconciled;
          }
          return shouldKeepExistingTimeline(prev, reconciled) ? prev : reconciled;
        });
        interactionsClientIdRef.current = client?.id?.toString() || null; // Track that these interactions belong to this client
        lastClientIdRef.current = String(client.id);
        moduleLastInteractionsLeadId = String(client.id);
        timelineHydratedFromServerRef.current = true;
        serverTimelineHydratedClients.add(clientKey);
        setTimelineAwaitingEmails(false);
        setInteractionsLoading(false);

        if (client?.id && merged.length > 0) {
          try {
            sessionStorage.setItem(`interactions_${client.id}`, JSON.stringify(merged));
          } catch (e) {
            const isQuota = e instanceof DOMException && e.name === 'QuotaExceededError';
            if (isQuota) {
              interactionsDevWarn('SessionStorage full; skipping persist of interactions for this client.');
            } else {
              interactionsDevWarn('Failed to persist interactions to sessionStorage:', e);
            }
          }
        }

        const endTime = performance.now();
        const duration = Math.round(endTime - startTime);
        interactionsDevLog(`✅ InteractionsTab loaded in ${duration}ms with ${merged.length} interactions`);
        setEmails((prev) => {
          const next = dedupeEmailsForSidepanel(formattedEmailsForModal);
          if (isEmailModalOpenRef.current) {
            return mergeEmailSidepanelLists(prev, next);
          }
          if (next.length === 0 && prev.length > 0) return prev;
          return next;
        });
        if (client?.id && formattedEmailsForModal.length > 0) {
          writeEmailSidepanelCache(`interactions:${client.id}:all`, formattedEmailsForModal);
        }

        onInteractionCountUpdate?.(merged.length);
        onInteractionsCacheUpdate?.({
          leadId: client.id,
          interactions: merged,
          emails: formattedEmailsForModal,
          count: merged.length,
          fetchedAt: new Date().toISOString(),
          hydratedFromServer: true,
        });
      } catch (error) {
        console.error('Error in fetchAndCombineInteractions:', error);
        const stale = fetchGenerationAtStart !== interactionsFetchGenerationRef.current;
        // Background (quiet) revalidation must not wipe an already-shown timeline; stale fetches must not clear UI
        if (isMountedRef.current && !skipLoadingSpinner && !stale) {
          setInteractions([]);
          setEmails([]);
        }
        if (!skipLoadingSpinner && !stale) {
          onInteractionCountUpdate?.(0);
          onInteractionsCacheUpdate?.({
            leadId: client.id,
            interactions: [],
            emails: [],
            count: 0,
            fetchedAt: new Date().toISOString(),
          });
        }
      } finally {
        isFetchingInteractionsRef.current = false;
        if (isMountedRef.current && !skipLoadingSpinner) {
          setTimelineAwaitingEmails(false);
          setInteractionsLoading(false);
        }
      }
    },
    [
      client?.id, // Only depend on client.id, not the whole client object
      interactionsCache,
      currentUserFullName,
      userEmail,
      onInteractionCountUpdate,
      onInteractionsCacheUpdate,
      // Removed whatsAppTemplates and employeePhoneMap from dependencies - they're used directly in the function
      // This prevents unnecessary re-creation of fetchInteractions when these change
    ]
  );
  // Expose the latest silent reload to the realtime subscription declared near the top.
  fetchInteractionsRef.current = fetchInteractions;

  // Use ref to track last client ID to prevent infinite loops
  const lastClientIdRef = useRef<string | null>(null);
  const isFetchingRef = useRef<boolean>(false);
  const interactionsClientIdRef = useRef<string | null>(null); // Track which client ID the current interactions belong to

  // Clear in-flight dedup when lead changes or tab unmounts so remounts always refetch.
  useEffect(() => {
    const id = client?.id?.toString();
    return () => {
      if (id) {
        interactionsFetchInFlight.delete(id);
        interactionsFetchInFlight.delete(`${id}:quiet`);
      }
    };
  }, [client?.id]);

  useEffect(() => {
    const currentClientId = client?.id?.toString() || null;

    if (!currentClientId) {
      if (lastClientIdRef.current !== null) {
        lastClientIdRef.current = null;
        moduleLastInteractionsLeadId = null;
        isFetchingRef.current = false;
        setInteractions([]);
        setEmails([]);
        setInteractionsLoading(false);
      }
      return;
    }

    // Tab remount for same lead — timeline already merged from DB this session; avoid refetch loop.
    if (
      serverTimelineHydratedClients.has(currentClientId) &&
      moduleLastInteractionsLeadId === currentClientId
    ) {
      lastClientIdRef.current = currentClientId;
      interactionsClientIdRef.current = currentClientId;
      setTimelineAwaitingEmails(false);
      setInteractionsLoading(false);
      return;
    }

    if (isFetchingRef.current) {
      return;
    }

    const prevLead = moduleLastInteractionsLeadId;
    if (prevLead !== null && prevLead !== currentClientId) {
      interactionsFetchGenerationRef.current += 1;
    }

    interactionsDevLog('🔄 Loading interactions timeline from server...', {
      previous: prevLead,
      current: currentClientId,
    });
    isFetchingRef.current = true;
    interactionsClientIdRef.current = currentClientId;

    const initialTimeline = readInitialInteractionsFromStorage(
      currentClientId,
      interactionsCache,
      (client as any)?.manual_interactions,
    );
    // Only skip the spinner when cache already includes emails (settled). Manual/WA-only
    // snapshots must not quiet-fetch — that paints incomplete then reshuffles.
    const hasSettledTimeline = timelineHasEmailRows(initialTimeline);

    interactionsFetchInFlight.delete(currentClientId);
    interactionsFetchInFlight.delete(`${currentClientId}:quiet`);
    runInteractionsFetchOnce(currentClientId, () =>
      fetchInteractions({ bypassCache: true, quiet: hasSettledTimeline }),
    )
      .catch((err) => console.error('Interactions timeline fetch failed:', err))
      .finally(() => {
        isFetchingRef.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch once per lead per session; avoid loop when cache updates
  }, [client?.id]);

  // Refetch when another tab saves an outgoing email (e.g. MeetingTab notify).
  useEffect(() => {
    const handler = (event: Event) => {
      const leadId = (event as CustomEvent<{ leadId?: string }>).detail?.leadId;
      const currentClientId = client?.id?.toString();
      if (!leadId || !currentClientId || leadId !== currentClientId) return;

      serverTimelineHydratedClients.delete(currentClientId);
      if (moduleLastInteractionsLeadId === currentClientId) {
        moduleLastInteractionsLeadId = null;
      }
      interactionsFetchInFlight.delete(currentClientId);
      interactionsFetchInFlight.delete(`${currentClientId}:quiet`);

      void fetchInteractions({ bypassCache: true, quiet: false });
    };

    window.addEventListener(INTERACTIONS_TIMELINE_INVALIDATE_EVENT, handler);
    return () => window.removeEventListener(INTERACTIONS_TIMELINE_INVALIDATE_EVENT, handler);
  }, [client?.id, fetchInteractions]);

  // Fetch contacts when client changes
  useEffect(() => {
    const loadContacts = async () => {
      if (!client?.id) {
        setLeadContacts([]);
        return;
      }
      
      try {
        const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
        const normalizedLeadId = isLegacyLead 
          ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
          : client.id;
        
        const contacts = await fetchLeadContacts(normalizedLeadId, isLegacyLead);
        setLeadContacts(contacts);
      } catch (error) {
        console.error('Error fetching contacts:', error);
        setLeadContacts([]);
      }
    };
    
    loadContacts();
  }, [client?.id, client?.lead_type]);

  // Fetch employee phone/extension mapping - use allEmployees prop if available
  useEffect(() => {
    if (cachedEmployeePhoneMap && cachedEmployeePhotoMap) {
      setEmployeePhoneMap(cachedEmployeePhoneMap);
      setEmployeePhotoMap(cachedEmployeePhotoMap);
      return;
    }

    const loadEmployeePhoneMap = async () => {
      try {
        // Use employees from prop if available, otherwise fetch
        let employees: any[] = [];
        
        if (allEmployees && allEmployees.length > 0) {
          // Use employees from prop (already loaded in parent)
          employees = allEmployees;
        } else {
          // Fallback: fetch employees if not provided via prop
          const { data, error } = await supabase
            .from('tenants_employee')
            .select('id, display_name, official_name, phone_ext, phone, mobile, mobile_ext, onecom_code, photo_url, photo')
            .not('display_name', 'is', null);

          if (error) {
            console.error('Error fetching employees for phone mapping:', error);
            return;
          }
          
          employees = data || [];
        }

        const phoneMap = new Map<string, string>();
        const photoMap = new Map<string, string>(); // display_name + work email (lowercase) -> photo_url
        const photoByEmployeeId = new Map<number, string>();
        
        const normalizePhone = (phone: string): string => {
          if (!phone) return '';
          // Remove all non-digit characters
          let cleaned = phone.replace(/[^\d]/g, '');
          // Handle Israeli phone numbers: remove country code prefixes
          if (cleaned.startsWith('00972')) {
            cleaned = '0' + cleaned.substring(5);
          } else if (cleaned.startsWith('972')) {
            cleaned = '0' + cleaned.substring(3);
          } else if (cleaned.startsWith('00') && cleaned.length > 10) {
            const withoutPrefix = cleaned.substring(2);
            if (withoutPrefix.length >= 9 && !withoutPrefix.startsWith('0')) {
              cleaned = '0' + withoutPrefix;
            } else {
              cleaned = withoutPrefix;
            }
          }
          return cleaned;
        };

        employees?.forEach((emp: any) => {
          if (!emp.display_name) return;

          const photoUrl = resolveEmployeePhotoUrl(emp.photo_url, emp.photo);
          if (photoUrl) {
            photoMap.set(emp.display_name, photoUrl);
            if (typeof (emp as any).official_name === 'string' && (emp as any).official_name.trim()) {
              photoMap.set((emp as any).official_name.trim(), photoUrl);
            }
            if (emp.id != null && !Number.isNaN(Number(emp.id))) {
              photoByEmployeeId.set(Number(emp.id), photoUrl);
            }
          }

          // Map all phone/ext variations to employee name
          if (emp.phone_ext) {
            const ext = String(emp.phone_ext).trim();
            // Store both the full extension and just the numeric part
            phoneMap.set(ext, emp.display_name);
            // Also match with tenant prefix if exists (e.g., "849-decker" -> "849")
            if (ext.includes('-')) {
              phoneMap.set(ext.split('-')[0], emp.display_name);
            }
            // Also store just the numeric part if it contains non-digits
            const numericOnly = ext.replace(/[^\d]/g, '');
            if (numericOnly && numericOnly !== ext) {
              phoneMap.set(numericOnly, emp.display_name);
            }
          }
          if (emp.phone) {
            const phone = normalizePhone(emp.phone);
            if (phone) {
              phoneMap.set(phone, emp.display_name);
              // Also match last 7-9 digits for partial matching
              if (phone.length >= 9) {
                phoneMap.set(phone.slice(-9), emp.display_name);
                phoneMap.set(phone.slice(-7), emp.display_name);
              }
            }
          }
          if (emp.mobile) {
            const mobile = normalizePhone(emp.mobile);
            if (mobile) {
              phoneMap.set(mobile, emp.display_name);
              if (mobile.length >= 9) {
                phoneMap.set(mobile.slice(-9), emp.display_name);
                phoneMap.set(mobile.slice(-7), emp.display_name);
              }
            }
          }
          if (emp.mobile_ext) {
            const mobileExt = String(emp.mobile_ext).trim();
            // Store both the full extension and just the numeric part
            phoneMap.set(mobileExt, emp.display_name);
            // Also match with tenant prefix if exists (e.g., "849-decker" -> "849")
            if (mobileExt.includes('-')) {
              phoneMap.set(mobileExt.split('-')[0], emp.display_name);
            }
            // Also store just the numeric part if it contains non-digits
            const numericOnly = mobileExt.replace(/[^\d]/g, '');
            if (numericOnly && numericOnly !== mobileExt) {
              phoneMap.set(numericOnly, emp.display_name);
            }
          }
          // Also map onecom_code if available (this is often used for OneCom integration)
          if (emp.onecom_code !== null && emp.onecom_code !== undefined) {
            const onecomCode = String(emp.onecom_code).trim();
            if (onecomCode) {
              phoneMap.set(onecomCode, emp.display_name);
              // Also store numeric-only version
              const numericOnly = onecomCode.replace(/[^\d]/g, '');
              if (numericOnly && numericOnly !== onecomCode) {
                phoneMap.set(numericOnly, emp.display_name);
              }
            }
          }
        });

        try {
          const { data: userRows, error: userPhotoErr } = await supabase
            .from('users')
            .select('email, employee_id')
            .not('email', 'is', null)
            .not('employee_id', 'is', null);
          if (!userPhotoErr && userRows?.length) {
            userRows.forEach((u: any) => {
              const url = photoByEmployeeId.get(Number(u.employee_id));
              const mail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
              if (url && mail) photoMap.set(mail, url);
            });
          }
        } catch {
          /* ignore optional user→photo enrichment */
        }

        applyAiAgentPhotoAliases(photoMap, employees, photoByEmployeeId);

        interactionsDevLog(`✅ Loaded employee phone map with ${phoneMap.size} entries`);
        interactionsDevLog(`✅ Loaded employee photo map with ${photoMap.size} entries`);
        cachedEmployeePhoneMap = phoneMap;
        cachedEmployeePhotoMap = photoMap;
        setEmployeePhoneMap(phoneMap);
        setEmployeePhotoMap(photoMap);
      } catch (error) {
        console.error('Error loading employee phone map:', error);
      }
    };

    if (employeeMapsLoadPromise) {
      employeeMapsLoadPromise.then(() => {
        if (cachedEmployeePhoneMap) setEmployeePhoneMap(cachedEmployeePhoneMap);
        if (cachedEmployeePhotoMap) setEmployeePhotoMap(cachedEmployeePhotoMap);
      });
      return;
    }

    employeeMapsLoadPromise = loadEmployeePhoneMap().finally(() => {
      employeeMapsLoadPromise = null;
    });
  }, [allEmployees]); // Depend on allEmployees so it rebuilds when employees are loaded

  // Re-process interactions when employeePhoneMap becomes available
  // Update interactions in place instead of re-fetching to avoid performance issues
  useEffect(() => {
    if (employeePhoneMap.size > 0 && interactions.length > 0 && client?.id) {
      // Check if any call interactions have "Unknown" or suspiciously short employee names
      const callInteractions = interactions.filter((i: any) => i.kind === 'call');
      const hasUnknownEmployees = callInteractions.some((i: any) => {
        const empName = i.employee || '';
        // Check for "Unknown", empty, or very short names (likely failed matching)
        return empName === 'Unknown' || empName === '' || (empName.length <= 2 && empName !== 'AZ'); // AZ is valid initials
      });
      
      if (hasUnknownEmployees) {
        const unknownCount = callInteractions.filter((i: any) => {
          const empName = i.employee || '';
          return empName === 'Unknown' || empName === '' || (empName.length <= 2 && empName !== 'AZ');
        }).length;
        interactionsDevLog(`🔄 Employee phone map loaded (${employeePhoneMap.size} entries), found ${unknownCount} call(s) with unknown/short employee names, updating in place...`);
        
        // Update interactions in place instead of re-fetching
        const updatedInteractions = interactions.map((interaction: any) => {
          if (interaction.kind === 'call' && (interaction.employee === 'Unknown' || !interaction.employee || interaction.employee.length <= 2)) {
            // Re-process this call with the now-available phone map
            const callLog = interaction.call_log;
            if (callLog) {
              const direction = callLog.direction || 'out';
              const primaryField = direction === 'out' ? callLog.source : callLog.destination;
              
              if (primaryField) {
                const cleaned = String(primaryField).trim();
                let employeeName: string | null = null;
                
                // Try extension matching
                if (/^\d+$/.test(cleaned) && cleaned.length >= 2 && cleaned.length <= 4) {
                  employeeName = employeePhoneMap.get(cleaned) || null;
                } else if (cleaned.includes('-')) {
                  const numericPart = cleaned.split('-')[0].trim();
                  if (/^\d+$/.test(numericPart) && numericPart.length >= 2 && numericPart.length <= 4) {
                    employeeName = employeePhoneMap.get(numericPart) || null;
                  }
                }
                
                // Try phone matching
                if (!employeeName && cleaned.length > 4) {
                  const normalized = cleaned.replace(/[^\d]/g, '');
                  employeeName = employeePhoneMap.get(normalized) || 
                                 employeePhoneMap.get(normalized.slice(-9)) || 
                                 employeePhoneMap.get(normalized.slice(-7)) || 
                                 null;
                }
                
                if (employeeName) {
                  interactionsDevLog(`✅ Updated call ${interaction.id} employee from "${interaction.employee}" to "${employeeName}"`);
                  return { ...interaction, employee: employeeName };
                }
              }
            }
          }
          return interaction;
        });
        
        // Only update if we actually changed something
        const hasChanges = updatedInteractions.some((updated: any, idx: number) => 
          updated.employee !== interactions[idx]?.employee
        );
        
        if (hasChanges) {
          setInteractions(updatedInteractions);
        }
      }
    }
  }, [employeePhoneMap.size, client?.id]); // Removed interactions.length to prevent loops

  // Helper function to match phone number to employee or client name
  const matchPhoneToName = (phoneNumber: string | null | undefined): string | null => {
    if (!phoneNumber || !phoneNumber.trim()) return null;

    const phone = phoneNumber.trim();
    
    // Normalize phone number
    const normalizePhone = (p: string): string => {
      let cleaned = p.replace(/[^\d]/g, '');
      if (cleaned.startsWith('00972')) {
        cleaned = '0' + cleaned.substring(5);
      } else if (cleaned.startsWith('972')) {
        cleaned = '0' + cleaned.substring(3);
      } else if (cleaned.startsWith('00') && cleaned.length > 10) {
        const withoutPrefix = cleaned.substring(2);
        if (withoutPrefix.length >= 9 && !withoutPrefix.startsWith('0')) {
          cleaned = '0' + withoutPrefix;
        } else {
          cleaned = withoutPrefix;
        }
      }
      return cleaned;
    };

    // Try exact match first
    if (employeePhoneMap.has(phone)) {
      return employeePhoneMap.get(phone) || null;
    }

    // Try normalized match
    const normalized = normalizePhone(phone);
    if (employeePhoneMap.has(normalized)) {
      return employeePhoneMap.get(normalized) || null;
    }

    // Try extension match (if it's a short number like "849" or "849-decker")
    if (phone.length >= 2 && phone.length <= 4) {
      if (employeePhoneMap.has(phone)) {
        return employeePhoneMap.get(phone) || null;
      }
      // Also try without tenant suffix
      if (phone.includes('-')) {
        const ext = phone.split('-')[0];
        if (employeePhoneMap.has(ext)) {
          return employeePhoneMap.get(ext) || null;
        }
      }
    }

    // Try partial match (last 7-9 digits for phone numbers)
    if (normalized.length >= 9) {
      const last9 = normalized.slice(-9);
      if (employeePhoneMap.has(last9)) {
        return employeePhoneMap.get(last9) || null;
      }
      const last7 = normalized.slice(-7);
      if (employeePhoneMap.has(last7)) {
        return employeePhoneMap.get(last7) || null;
      }
    }

    // Try to match against client phone numbers
    if (normalized) {
      const clientPhone = client.phone ? normalizePhone(client.phone) : '';
      const clientMobile = client.mobile ? normalizePhone(client.mobile) : '';
      if (normalized === clientPhone || normalized === clientMobile) {
        return client.name;
      }
    }

    // If no match found, return null (will display the number)
    return null;
  };

  // Fetch WhatsApp templates on component mount (module cache avoids duplicate DB hits)
  useEffect(() => {
    const loadTemplates = async () => {
      try {
        const templates = await fetchWhatsAppTemplates();
        setWhatsAppTemplates(templates);
        interactionsDevLog(`✅ Loaded ${templates.length} WhatsApp templates for interactions tab`);
      } catch (error) {
        console.error('Error fetching WhatsApp templates:', error);
        setWhatsAppTemplates([]);
      }
    };
    
    loadTemplates();
  }, []);

  // Template text is applied in renderedInteractions useMemo via processWhatsAppTemplateMessage

  const hydrateEmailBodies = useCallback(async (messages: { id: string; db_id?: string | number | null; subject: string; bodyPreview?: string; body_html?: string | null; body_preview?: string | null; body_hydrated?: boolean | null; message_id?: string | null }[]) => {
    if (!messages || messages.length === 0) return;

    const hydrateKeys = (message: { id?: string; db_id?: string | number | null; message_id?: string | null }) =>
      [message.db_id, message.id, message.message_id]
        .filter((id) => id != null && String(id).trim() !== '')
        .map((id) => String(id));

    const markHydrateFailed = (message: { id?: string; db_id?: string | number | null; message_id?: string | null }) => {
      hydrateKeys(message).forEach((key) => emailBodyHydrateFailedRef.current.add(key));
    };

    const requiresHydration = messages.filter((message) => {
      if (
        message.id &&
        (message.id.startsWith('optimistic_') || message.id.startsWith('temp_'))
      ) {
        return false;
      }
      if (message.message_id && String(message.message_id).startsWith('temp_')) {
        return false;
      }
      if (hydrateKeys(message).some((key) => emailBodyHydrateFailedRef.current.has(key))) {
        return false;
      }

      return emailNeedsFullBody(message);
    });

    if (requiresHydration.length === 0) return;

    try {
      const updates: Record<string, { html: string; preview: string; attachments?: any[] }> = {};

      const lookupIds = requiresHydration.flatMap((message) =>
        [message.db_id, message.id, message.message_id].filter((id): id is string | number => id != null && String(id).trim() !== ''),
      );
      const storedBodies = await fetchEmailBodiesByIds(supabase, lookupIds, 200);
      for (const message of requiresHydration) {
        const raw =
          (message.db_id != null ? storedBodies.get(String(message.db_id)) : undefined) ||
          (message.id ? storedBodies.get(String(message.id)) : undefined) ||
          (message.message_id ? storedBodies.get(String(message.message_id)) : undefined);
        if (!raw) continue;
        const formattedHtml = ensureFormattedEmailHtml(raw);
        updates[message.id] = {
          html: formattedHtml,
          preview: formattedHtml,
        };
      }

      if (userId) {
        const pendingBackend = requiresHydration.filter((message) => message.id && !updates[message.id]);
        const hydrateOne = async (message: (typeof pendingBackend)[number]) => {
          const idsToTry = [message.db_id, message.id, message.message_id]
            .filter((id) => id != null && String(id).trim() !== '')
            .map((id) => String(id))
            .filter((id, idx, arr) => arr.indexOf(id) === idx);
          let sawTerminalMiss = false;
          for (const emailId of idsToTry) {
            if (emailId.startsWith('temp_') || emailId.startsWith('optimistic_')) continue;
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                const { body: rawContent, attachments } = await fetchEmailBodyFromBackend(userId, emailId);
                if (!rawContent || typeof rawContent !== 'string') break;

                const formattedHtml = ensureFormattedEmailHtml(rawContent);
                updates[message.id] = {
                  html: formattedHtml,
                  preview: formattedHtml,
                  attachments: Array.isArray(attachments) ? attachments : undefined,
                };
                return;
              } catch (err) {
                const status = Number((err as any)?.statusCode || 0);
                const msg = String((err as any)?.message || err || '');
                const terminalMiss =
                  status === 404 ||
                  /ErrorItemNotFound|not found in the store|ItemNotFound|ErrorInvalidMailboxItemId|does not belong to the targeted mailbox|not available from the connected mailbox|Mailbox is not connected/i.test(
                    msg,
                  );
                if (terminalMiss) {
                  sawTerminalMiss = true;
                  break;
                }
                const retryable = (err instanceof TypeError && msg.includes('fetch')) || status === 429 || (status >= 500 && !terminalMiss);
                if (retryable && attempt === 0) {
                  await new Promise((resolve) => window.setTimeout(resolve, 400));
                  continue;
                }
                console.warn('Email body hydrate skipped:', msg.slice(0, 180));
                break;
              }
            }
          }
          if (sawTerminalMiss && !updates[message.id]) {
            markHydrateFailed(message);
          }
        };

        const concurrency = 4;
        for (let i = 0; i < pendingBackend.length; i += concurrency) {
          await Promise.all(pendingBackend.slice(i, i + concurrency).map((message) => hydrateOne(message)));
        }
      }

      if (Object.keys(updates).length > 0) {
        setEmails(prev =>
          prev.map(email => {
            const update = updates[email.id] || (email.message_id ? updates[email.message_id] : undefined);
            if (!update) return email;
            const current = email.body_html || email.bodyPreview || email.body_preview || '';
            const incomingLen = emailBodyPlainTextLength(update.html);
            const currentLen = emailBodyPlainTextLength(current);
            // Keep a stable on-screen body unless hydrate is richer or the current body is still a preview.
            if (
              !emailNeedsFullBody(email) &&
              emailBodyLooksStableForReading(current) &&
              incomingLen <= currentLen + 40
            ) {
              return {
                ...email,
                ...(update.attachments && update.attachments.length > 0
                  ? { attachments: update.attachments }
                  : {}),
              };
            }
            return {
              ...email,
              body_html: update.html,
              body_hydrated: true,
              bodyPreview: update.preview,
              body_preview: update.preview,
              ...(update.attachments && update.attachments.length > 0
                ? { attachments: update.attachments }
                : {}),
            };
          })
        );

        // Keep timeline cards in sync — but never replace a better-broken body with a flatter hydrate.
        setInteractions((prev) =>
          prev.map((row) => {
            if (row.kind !== 'email') return row;
            const update =
              updates[String(row.id)] ||
              ((row as any).message_id ? updates[String((row as any).message_id)] : undefined);
            if (!update) return row;
            const incoming = update.html;
            const currentBreaks = countEmailBreakSignals(row.content);
            const incomingBreaks = countEmailBreakSignals(incoming);
            const currentLen = emailBodyPlainTextLength(row.content);
            const incomingLen = emailBodyPlainTextLength(incoming);
            const currentDensity = currentBreaks / Math.max(currentLen, 1);
            const incomingDensity = incomingBreaks / Math.max(incomingLen, 1);
            const hydratedAtts =
              update.attachments && update.attachments.length > 0
                ? parseEmailAttachmentsFromDb(update.attachments)
                : null;
            if (
              currentBreaks >= 2 &&
              (incomingBreaks < currentBreaks || incomingDensity < currentDensity * 0.45)
            ) {
              return hydratedAtts ? { ...row, attachments: hydratedAtts } : row;
            }
            if (
              !emailNeedsFullBody({ body_html: row.body_html, body_preview: row.body_preview, content: row.content }) &&
              emailBodyLooksStableForReading(row.content) &&
              incomingLen <= currentLen + 40
            ) {
              return hydratedAtts ? { ...row, attachments: hydratedAtts } : row;
            }
            return {
              ...row,
              content: incoming,
              body_html: incoming,
              body_hydrated: true,
              body_preview: update.preview,
              ...(hydratedAtts ? { attachments: hydratedAtts } : {}),
            };
          }),
        );
        
        // Also update selectedEmailForView if it's one of the hydrated emails
        setSelectedEmailForView((prev: any) => {
          if (!prev) return prev;
          const update = updates[prev.id] || (prev.message_id ? updates[prev.message_id] : undefined);
          if (!update) return prev;
          const current = prev.body_html || prev.bodyPreview || prev.body_preview || '';
          if (
            !emailNeedsFullBody(prev) &&
            emailBodyLooksStableForReading(current) &&
            emailBodyPlainTextLength(update.html) <= emailBodyPlainTextLength(current) + 40
          ) {
            return {
              ...prev,
              ...(update.attachments && update.attachments.length > 0
                ? { attachments: update.attachments }
                : {}),
            };
          }
          return {
            ...prev,
            body_html: update.html,
            body_hydrated: true,
            bodyPreview: update.preview,
            body_preview: update.preview,
            ...(update.attachments && update.attachments.length > 0
              ? { attachments: update.attachments }
              : {}),
          };
        });
      }
    } catch (error) {
      console.error('Failed to hydrate email bodies from backend', error);
    }
  }, [userId]);

  const persistHistoricalAttachments = useCallback(
    async (messages: Array<{ id?: string | number; attachments?: unknown }>) => {
      if (!userId) return;
      const ids = messages
        .filter((email) => email?.id && emailAttachmentsNeedPersist(email.attachments))
        .map((email) => email.id as string | number)
        .slice(0, 15);
      if (!ids.length) return;
      try {
        const results = await backfillEmailAttachments(userId, ids);
        if (!results.length) return;
        const byId = new Map(results.map((row) => [String(row.emailId), row.attachments]));
        setEmails((prev) =>
          prev.map((email) => {
            const next = byId.get(String(email.id));
            return next?.length ? { ...email, attachments: next } : email;
          })
        );
        setSelectedEmailForView((prev: any) => {
          if (!prev) return prev;
          const next = byId.get(String(prev.id));
          return next?.length ? { ...prev, attachments: next } : prev;
        });
      } catch {
        /* Graph may still fail for mailboxes that are no longer connected */
      }
    },
    [userId]
  );

  /** When body is already loaded but attachment metadata was missing, one GET /body fills attachments.
   * Do NOT replace body_html here — that caused a ~2s format flash in the email modal on open. */
  const ensureAttachmentsIfNeeded = useCallback(
    async (message: { id?: string; attachments?: unknown }) => {
      if (!userId || !message?.id || String(message.id).startsWith('offer_')) return;
      if (fileAttachmentsForUi(parseEmailAttachmentsFromDb(message.attachments)).length > 0) return;
      try {
        const { attachments } = await fetchEmailBodyFromBackend(userId, message.id);
        if (!attachments?.length) return;
        setEmails((prev) =>
          prev.map((e) => {
            if (e.id !== message.id) return e;
            return { ...e, attachments };
          })
        );
        setSelectedEmailForView((prev: any) => {
          if (!prev || prev.id !== message.id) return prev;
          return { ...prev, attachments };
        });
      } catch {
        /* ignore */
      }
    },
    [userId]
  );

  // When opening the attachments modal, fill missing names and copy old Graph files into Storage.
  useEffect(() => {
    if (!attachmentsModalOpen || !userId || emails.length === 0) return;
    const snapshot = emails;
    const needing = snapshot
      .filter(
        (e) =>
          e?.id &&
          fileAttachmentsForUi(parseEmailAttachmentsFromDb(e.attachments)).length === 0,
      )
      .slice(0, 20);
    needing.forEach((e, i) => {
      window.setTimeout(() => {
        void ensureAttachmentsIfNeeded(e);
      }, i * 200);
    });
    void persistHistoricalAttachments(snapshot);
    // Only when the modal opens — emails updates from this pass must not loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attachmentsModalOpen, userId]);

  const fetchEmailsForModal = useCallback(async () => {
    const clientNow = clientRef.current;
    if (!clientNow?.id) return;

    const seq = ++fetchEmailsForModalSeqRef.current;
    const stillCurrent = () => seq === fetchEmailsForModalSeqRef.current && isMountedRef.current;

    const selectedContact = selectedContactForEmailRef.current;
    const cacheKey = `interactions:${clientNow.id}:${selectedContact?.contact?.id || 'all'}`;
    const cached = readEmailSidepanelCache<any[]>(cacheKey);
    const allCached =
      selectedContact?.contact?.id
        ? readEmailSidepanelCache<any[]>(`interactions:${clientNow.id}:all`)
        : null;

    const seed =
      (cached && cached.length > 0 ? cached : null) ||
      (emailsRef.current.length > 0 ? emailsRef.current : null) ||
      (allCached && allCached.length > 0 ? allCached : null) ||
      timelineRowsToModalEmails(interactionsRef.current);

    if (seed.length > 0) {
      const normalized = dedupeEmailsForSidepanel(seed).map((e: any) => {
        const rawHtml = typeof e.body_html === 'string' ? e.body_html.trim() : '';
        if (!rawHtml || isTimelinePrewrapHtml(rawHtml)) return e;
        const formatted = ensureFormattedEmailHtml(rawHtml);
        return {
          ...e,
          body_html: formatted,
        };
      });
      if (stillCurrent()) {
        setEmails((prev) => mergeEmailSidepanelLists(prev, normalized));
        setEmailsLoading(false);
      }
    } else if (stillCurrent()) {
      setEmailsLoading(true);
    }

    try {
      const isLegacyLead = clientNow.lead_type === 'legacy' || clientNow.id.toString().startsWith('legacy_');
      const legacyId = isLegacyLead ? parseInt(clientNow.id.replace('legacy_', '')) : null;

      const contacts = leadContactsRef.current || [];
      const clientEmails = collectClientEmails(clientNow);
      const allEmails = [...clientEmails];
      contacts.forEach((contact) => {
        if (contact.email) {
          const normalized = normalizeEmailForFilter(contact.email);
          if (normalized && !allEmails.includes(normalized)) {
            allEmails.push(normalized);
          }
        }
      });

      const emailFilters = buildEmailFilterClauses({
        clientId: !isLegacyLead ? String(clientNow.id) : null,
        legacyId: isLegacyLead ? legacyId : null,
        emails: allEmails,
      });

      const { data: emailData, error: emailError } = await fetchLeadEmailsForTimeline(supabase, {
        isLegacyLead,
        legacyId,
        clientId: clientNow.id,
        emailFilters,
        limit: EMAIL_MODAL_LIMIT,
        select: EMAIL_MODAL_SELECT,
        matchByAddress: true,
        contactIds: [
          selectedContact?.contact?.id,
          ...contacts.map((c: any) => c?.id),
        ],
      });

      if (!stillCurrent()) return;

      if (emailError) {
        console.error('❌ Error fetching emails for InteractionsTab:', emailError);
        return;
      }

      let clientEmailRows = emailData || [];
      interactionsDevLog(`📧 InteractionsTab fetched ${clientEmailRows.length} emails for client ${clientNow.id}`);

      const employeeEmailMap = cachedEmployeeEmailToNameMap ?? (await buildEmployeeEmailToNameMap());
      if (!stillCurrent()) return;

      const uniqueClientEmails = dedupeEmailsForSidepanel(clientEmailRows);
      const modalBodyIds = uniqueClientEmails.flatMap((e: any) => [e.id, e.message_id]);
      if (modalBodyIds.length > 0) {
        const bodiesById = await fetchEmailBodiesByIds(supabase, modalBodyIds, 200);
        if (bodiesById.size > 0) {
          uniqueClientEmails.forEach((e: any) => {
            const html =
              (e?.id != null ? bodiesById.get(String(e.id)) : undefined) ||
              (e?.message_id ? bodiesById.get(String(e.message_id)) : undefined);
            if (html) {
              e.body_html = html;
              e.body_hydrated = true;
            }
          });
        }
      }

      const formattedEmailsForModal = uniqueClientEmails.map((e: any) => {
        const rawHtml = typeof e.body_html === 'string' ? e.body_html : null;
        const rawPreview = typeof e.body_preview === 'string' ? e.body_preview : null;

        const cleanedHtml = rawHtml ? ensureFormattedEmailHtml(rawHtml) : null;
        const cleanedPreview = rawPreview
          ? ensureFormattedEmailHtml(rawPreview)
          : cleanedHtml;

        const fallbackText = cleanedPreview || cleanedHtml || e.subject || '';
        const sanitizedPreview = cleanedPreview
          ? cleanedPreview
          : cleanedHtml ?? (fallbackText ? ensureFormattedEmailHtml(fallbackText) : null);

        const senderEmail = e.sender_email || '';
        const isFromOffice = isOfficeEmail(senderEmail);
        const correctedDirection = isFromOffice ? 'outgoing' : e.direction;
        const senderDisplayName = isFromOffice
          ? employeeEmailMap.get(senderEmail.toLowerCase()) || e.sender_name || null
          : null;
        const finalBody = cleanedHtml || sanitizedPreview || '';
        const stableId = stableEmailRowId(e);

        return {
          id: stableId,
          db_id: e.id ?? null,
          message_id: e.message_id ?? null,
          subject: e.subject,
          from: senderEmail,
          to: e.recipient_list,
          date: e.sent_at,
          sent_at: e.sent_at,
          body_html: cleanedHtml || null,
          body_hydrated: Boolean(e.body_hydrated),
          bodyPreview: finalBody,
          body_preview: sanitizedPreview || null,
          direction: correctedDirection,
          attachments: parseEmailAttachmentsFromDb(e.attachments),
          contact_id: e.contact_id,
          sender_name: e.sender_name || null,
          sender_display_name: senderDisplayName,
          is_read: e.is_read === true,
        };
      });

      const finalUniqueEmails = dedupeEmailsForSidepanel(formattedEmailsForModal);

      let mergedForUi = finalUniqueEmails;
      if (stillCurrent()) {
        setEmails((prev) => {
          mergedForUi = mergeEmailSidepanelLists(prev, finalUniqueEmails);
          if (mergedForUi.length > 0) {
            writeEmailSidepanelCache(cacheKey, mergedForUi);
          }
          return mergedForUi;
        });
      }

      const emailsNeedingHydration = mergedForUi.filter((e: any) => {
        if (String(e.id || '').startsWith('optimistic_')) return false;
        return emailNeedsFullBody(e);
      });

      const pendingJumpId = activeEmailIdRef.current;
      const currentSelected = selectedEmailForViewRef.current;

      if (mergedForUi.length > 0 && pendingJumpId) {
        const emailToSelect = mergedForUi.find(
          (e: any) =>
            e.id === pendingJumpId ||
            e.message_id === pendingJumpId ||
            String(e.id) === String(pendingJumpId) ||
            String(e.message_id) === String(pendingJumpId)
        );
        if (emailToSelect) {
          setSelectedEmailForView(emailToSelect);
          if (emailsNeedingHydration.some((e: any) => e.id === emailToSelect.id)) {
            hydrateEmailBodies([emailToSelect]);
          }
          void ensureAttachmentsIfNeeded(emailToSelect);
          setActiveEmailId(null);
        } else {
          interactionsDevLog('⚠️ Email not found in fetchEmailsForModal:', pendingJumpId);
        }
      } else if (mergedForUi.length > 0 && !currentSelected) {
        const sortedEmails = [...mergedForUi].sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
        );
        const latestEmail = sortedEmails[0];
        setSelectedEmailForView(latestEmail);
        if (emailsNeedingHydration.some((e: any) => e.id === latestEmail.id)) {
          hydrateEmailBodies([latestEmail]);
        }
        void ensureAttachmentsIfNeeded(latestEmail);
      } else if (currentSelected && mergedForUi.length > 0) {
        const refreshed = mergedForUi.find((e: any) => String(e.id) === String(currentSelected.id));
        if (refreshed) {
          setSelectedEmailForView((prev: any) =>
            prev ? mergeEmailBodyPreferRicher(refreshed, prev) : refreshed,
          );
        }
      }

      if (emailsNeedingHydration.length > 0) {
        interactionsDevLog(`📧 Hydrating ${emailsNeedingHydration.length} emails missing a full body`);
        void hydrateEmailBodies(emailsNeedingHydration);
      }
    } catch (error) {
      console.error('❌ Error in fetchEmailsForModal:', error);
    } finally {
      if (stillCurrent()) setEmailsLoading(false);
    }
  }, [hydrateEmailBodies, ensureAttachmentsIfNeeded]);
  fetchEmailsForModalRef.current = fetchEmailsForModal;

  const runMailboxSync = useCallback(async () => {
    if (!userId) {
      toast.error('Sign in to sync emails.');
      return;
    }
    if (!mailboxStatus.connected) {
      toast.error('Connect your mailbox to sync emails.');
      return;
    }

    setEmailsLoading(true);

    try {
      await triggerMailboxSync(userId);
      await refreshMailboxStatus();
      if (onClientUpdate) {
        await onClientUpdate();
      }
      await fetchEmailsForModal();
    } catch (e) {
      console.error('Mailbox sync failed:', e);
      const message = e instanceof Error ? e.message : 'Failed to sync new emails from server.';
      toast.error(message);
    } finally {
      setEmailsLoading(false);
    }
  }, [userId, mailboxStatus.connected, onClientUpdate, fetchEmailsForModal, refreshMailboxStatus]);

  const syncOnComposeRef = useRef(false);
  useEffect(() => {
    if (showCompose) {
      // Always refresh mailbox status when compose modal opens to ensure it's current
      refreshMailboxStatus();
      if (!syncOnComposeRef.current) {
        syncOnComposeRef.current = true;
        runMailboxSync();
      }
    } else {
      syncOnComposeRef.current = false;
    }
  }, [showCompose, runMailboxSync, refreshMailboxStatus]);

  // Effect to run the slow sync only once when the component mounts
  // DISABLED: Graph sync is too slow and blocks UI loading
  // Run Graph sync only on explicit user action (like clicking refresh)
  useEffect(() => {
    // Skip automatic Graph sync for now - it's causing the 4-second delay
    // Users can manually sync emails if needed
    interactionsDevLog('InteractionsTab mounted - skipping automatic mailbox sync for performance');
  }, [client.id]);

  // Handle AI suggestions for email compose
  const handleAISuggestions = async (options?: { redo?: boolean }) => {
    if (!client || isLoadingAI) return;

    const previousDraft = htmlToPlainEmail(composeBody);
    const createNew = Boolean(options?.redo) || !previousDraft;
    if (options?.redo) {
      cancelComposeAiTypewrite();
      setComposeBody('');
      setAiDraftActive(false);
    }
    setIsLoadingAI(true);
    if (!createNew) setShowAISuggestions(true);
    
    try {
      const requestType = createNew ? 'suggest' : 'improve';
      
      // Get email conversation history from interactions
      const emailInteractions = interactions.filter(interaction => 
        interaction.kind === 'email' && interaction.content
      );
      
      const result = await fetchAiMessageSuggestion({
        currentMessage: previousDraft,
        conversationHistory: emailInteractions.map(interaction => ({
          id: interaction.id,
          direction: interaction.direction === 'out' ? 'out' : 'in',
          message: interaction.content || '',
          sent_at: interaction.date + ' ' + interaction.time,
          sender_name: interaction.employee || 'Unknown'
        })),
        clientName: client.name,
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
    setComposeBody(formatPlainEmailParagraphs(suggestion));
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
    clearAllJumpHighlights(composeEditorRef.current);
  }, [showCompose]);

  const clearEmailAiSelectionScope = useCallback(() => {
    setEmailAiScopeSelection(null);
    setEmailAiSelectionPinOffer(null);
    clearAllJumpHighlights(composeEditorRef.current);
  }, []);

  const placeEmailAiSelectionPinOffer = useCallback(
    (selected: { from: number; to: number; text: string }, rect?: DOMRect | null) => {
      if (
        emailAiScopeSelection &&
        emailAiScopeSelection.text === selected.text &&
        (selected.from < 0 ||
          (emailAiScopeSelection.from === selected.from && emailAiScopeSelection.to === selected.to))
      ) {
        setEmailAiSelectionPinOffer(null);
        return;
      }
      const width = 148;
      if (rect && rect.width >= 0) {
        const left = Math.min(
          window.innerWidth - width - 12,
          Math.max(12, rect.left + rect.width / 2 - width / 2),
        );
        const top = Math.max(12, rect.top - 44);
        setEmailAiSelectionPinOffer({ ...selected, top, left });
        return;
      }
      const ed = composeEditorRef.current;
      if (ed && selected.from >= 0) {
        try {
          const start = ed.view.coordsAtPos(selected.from);
          const end = ed.view.coordsAtPos(Math.max(selected.from, selected.to - 1));
          const left = Math.min(
            window.innerWidth - width - 12,
            Math.max(12, (start.left + end.left) / 2 - width / 2),
          );
          const top = Math.max(12, start.top - 44);
          setEmailAiSelectionPinOffer({ ...selected, top, left });
          return;
        } catch {
          /* fall through */
        }
      }
      setEmailAiSelectionPinOffer({ ...selected, top: 88, left: 24 });
    },
    [emailAiScopeSelection],
  );

  const readComposeSelectionForPin = useCallback(() => {
    const ed = composeEditorRef.current;
    if (!ed) return null;
    const { from, to, empty } = ed.state.selection;
    if (empty || to - from < 12) return null;
    const text = ed.state.doc.textBetween(from, to, '\n', '\n').replace(/\u00a0/g, ' ').trim();
    if (text.length < 12) return null;
    return { from, to, text };
  }, []);

  const pinComposeSelectionForAi = useCallback(
    (override?: { from: number; to: number; text: string } | null) => {
      const selected = override || readComposeSelectionForPin();
      if (!selected?.text) return;
      const ed = composeEditorRef.current;
      if (ed && selected.from >= 0 && selected.to > selected.from) {
        setJumpHighlightsInEditor(ed, [{ from: selected.from, to: selected.to, kind: 'selection' }]);
      }
      setEmailAiSelectionPinOffer(null);
      setEmailAiScopeSelection({
        text: selected.text,
        from: selected.from,
        to: selected.to,
      });
      setAiChatOpen(true);
    },
    [readComposeSelectionForPin],
  );

  // Offer "Highlight for AI" after selecting text in the compose editor.
  useEffect(() => {
    if (!showCompose || !composeEditor) return;
    const dom = composeEditor.view.dom;

    const clearOfferIfEmpty = () => {
      if (composeEditor.state.selection.empty) setEmailAiSelectionPinOffer(null);
    };

    const offerFromSelection = () => {
      const selected = readComposeSelectionForPin();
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
      if (
        event.key === 'Shift' ||
        event.shiftKey ||
        event.key.startsWith('Arrow')
      ) {
        window.setTimeout(offerFromSelection, 0);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete') {
        setEmailAiSelectionPinOffer(null);
      }
    };

    dom.addEventListener('mouseup', onPointerUp);
    dom.addEventListener('keyup', onKeyUp);
    dom.addEventListener('keydown', onKeyDown);
    composeEditor.on('selectionUpdate', clearOfferIfEmpty);
    return () => {
      dom.removeEventListener('mouseup', onPointerUp);
      dom.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('keydown', onKeyDown);
      composeEditor.off('selectionUpdate', clearOfferIfEmpty);
    };
  }, [showCompose, composeEditor, readComposeSelectionForPin, placeEmailAiSelectionPinOffer]);

  // Auto grammar / professionalism check while composing.
  useEffect(() => {
    if (!showCompose) return;
    const plain = htmlToPlainEmail(composeBody).trim();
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
  }, [showCompose, composeBody, composeAiTypewriting, aiChatApplying]);

  const handleApplyEmailAiChat = async (remarksOverride?: string) => {
    const rawRemarks = (remarksOverride ?? aiChatRemarks).trim();
    if (!rawRemarks || aiChatApplying) return;
    const scopedText = emailAiScopeSelection?.text?.trim() || '';
    const remarks = scopedText
      ? scopeEmailAiRemarksToSelection(rawRemarks, scopedText)
      : rawRemarks;
    const lead = resolveLeadIdForComposeAi(client);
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
        subject: composeSubject,
        body: composeBody,
        clientName: client?.name,
        leadNumber: client?.lead_number,
        language: client?.language,
        category: client?.category || client?.topic,
        leadId: lead?.leadId,
        isLegacy: lead?.isLegacy,
        chatHistory: aiChatMessages,
        onThinking: setAiChatThinking,
      });
      if (result.intent === 'action') {
        if (result.subject) setComposeSubject(result.subject);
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

  const handleSendEmail = async () => {
    if (!userId) {
      toast.error('Please sign in to send emails.');
      return;
    }
    if (!mailboxStatus.connected) {
      showReconnectModal('Your mailbox is not connected. Please reconnect to send emails.');
      return;
    }

    const finalToRecipients = [...composeToRecipients];
    const finalCcRecipients = [...composeCcRecipients];

    try {
      if (composeToInput.trim()) {
        pushComposeRecipient(finalToRecipients, composeToInput.trim());
      }
      if (composeCcInput.trim()) {
        pushComposeRecipient(finalCcRecipients, composeCcInput.trim());
      }
    } catch (error) {
      setComposeRecipientError((error as Error).message || 'Please enter a valid email address.');
      return;
    }

    if (composeToInput.trim()) {
      setComposeToRecipients(finalToRecipients);
      setComposeToInput('');
    }
    if (composeCcInput.trim()) {
      setComposeCcRecipients(finalCcRecipients);
      setComposeCcInput('');
    }

    if (finalToRecipients.length === 0) {
      const fallbackRecipients = normaliseAddressList(client.email);
      if (fallbackRecipients.length > 0) {
        finalToRecipients.push(...fallbackRecipients);
      }
    }

    if (finalToRecipients.length === 0) {
      setComposeRecipientError('Please add at least one recipient.');
      return;
    }

    if (composeBodyEmpty) {
      toast.error('Please write a message before sending.');
      return;
    }

    setComposeRecipientError(null);

    const draftBody = composeBody;
    const draftIsRTL = composeBodyIsRTL;
    const draftAttachments = [...composeAttachments];
    const replyTarget = composeReplyTarget;
    const bodyHtml = convertBodyToHtml(draftBody, {
      direction: draftIsRTL ? 'rtl' : 'ltr',
      markdownLinks: true,
    });
    const subject = composeSubject && composeSubject.trim()
      ? composeSubject
      : `[${client.lead_number}] - ${client.name}`;
    const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
    const legacyId = isLegacyLead
      ? (() => {
          const numeric = parseInt(String(client.id).replace('legacy_', ''), 10);
          return Number.isNaN(numeric) ? null : numeric;
        })()
      : null;
    const senderName = currentUserFullName || userEmail || 'Your Team';
    let contactId: number | null = selectedContactId;
    if (!contactId && finalToRecipients.length > 0) {
      const contactByEmail = leadContacts.find(c => c.email === finalToRecipients[0]);
      if (contactByEmail) {
        contactId = contactByEmail.id;
      }
    }
    const optimisticIdValue = `temp_${Date.now()}`;
    const optimisticSentAt = new Date().toISOString();
    const formattedOptimisticHtml = formatEmailBodyForTimeline(bodyHtml);
    const recipientList =
      finalToRecipients.join(', ') +
      (finalCcRecipients.length > 0 ? `, ${finalCcRecipients.join(', ')}` : '');
    const optimisticDate = new Date(optimisticSentAt);

    setInteractions((prev) => [
      {
        id: optimisticIdValue,
        message_id: optimisticIdValue,
        date: optimisticDate.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
        time: optimisticDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        raw_date: optimisticSentAt,
        employee: senderName,
        direction: 'out',
        kind: 'email',
        length: '',
        content: formattedOptimisticHtml,
        subject,
        observation: '',
        editable: false,
        body_html: formattedOptimisticHtml,
        sender_email: userEmail || null,
        recipient_list: recipientList,
        contact_id: contactId || null,
        attachments: draftAttachments,
      },
      ...prev,
    ]);
    setEmails((prev) => [
      {
        id: optimisticIdValue,
        message_id: optimisticIdValue,
        subject,
        from: userEmail || '',
        to: recipientList,
        date: optimisticSentAt,
        bodyPreview: formattedOptimisticHtml,
        body_html: formattedOptimisticHtml,
        body_preview: formattedOptimisticHtml,
        direction: 'outgoing',
        attachments: draftAttachments,
        sender_name: senderName,
        contact_id: contactId || null,
      } as any,
      ...prev,
    ]);
    setShowCompose(false);
    setComposeBody('');
    setAiDraftActive(false);
    setComposeAttachments([]);
    setShowComposeLinkForm(false);
    setComposeLinkLabel('');
    setComposeLinkUrl('');
    setSending(false);
    setShowEmailSentModal(true);

    void (async () => {
      try {
        let htmlToSend = bodyHtml;
        let inlineAttachments: { name: string; contentType: string; contentBytes: string; contentId?: string; isInline?: boolean }[] = [];
        try {
          const withSignature = await Promise.race([
            buildOutgoingHtmlWithSignature(bodyHtml),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
          ]);
          if (withSignature?.html) {
            htmlToSend = withSignature.html;
            inlineAttachments = withSignature.inlineAttachments || [];
            const formatted = formatEmailBodyForTimeline(htmlToSend);
            setInteractions((prev) =>
              prev.map((row) =>
                String(row.id) === optimisticIdValue
                  ? { ...row, content: formatted, body_html: formatted }
                  : row,
              ),
            );
            setEmails((prev) =>
              prev.map((email: any) =>
                String(email.id) === optimisticIdValue
                  ? { ...email, bodyPreview: formatted, body_html: formatted, body_preview: formatted }
                  : email,
              ),
            );
          }
        } catch (signatureError) {
          console.warn('Email signature skipped:', signatureError);
        }

        const sendResult = await sendEmailViaBackend({
          userId,
          subject,
          bodyHtml: htmlToSend,
          to: finalToRecipients,
          cc: finalCcRecipients,
          attachments: [...draftAttachments, ...inlineAttachments],
          replyToMessageId: replyTarget?.messageId || null,
          replyMode: replyTarget?.mode || null,
          context: {
            clientId: !isLegacyLead ? client.id : null,
            legacyLeadId: isLegacyLead ? legacyId : null,
            leadType: client.lead_type || (isLegacyLead ? 'legacy' : 'new'),
            leadNumber: client.lead_number || null,
            contactEmail: client.email || null,
            contactName: client.name || null,
            contactId: contactId || null,
            senderName,
            userInternalId: client.user_internal_id || undefined,
          },
        });

        const realMessageId = sendResult?.id || sendResult?.messageId || optimisticIdValue;
        if (realMessageId !== optimisticIdValue) {
          setInteractions((prev) =>
            prev.map((row) =>
              String(row.id) === optimisticIdValue ? { ...row, message_id: realMessageId } : row,
            ),
          );
          setEmails((prev) =>
            prev.map((email: any) =>
              String(email.id) === optimisticIdValue ? { ...email, message_id: realMessageId } : email,
            ),
          );
        }

        stopIntakeBecauseEmployeeInteracted();
        void fetchInteractions({ bypassCache: true });
        void fetchEmailsForModal();
        if (onClientUpdate) {
          void onClientUpdate();
        }
      } catch (e) {
        setInteractions((prev) => prev.filter((row) => String(row.id) !== optimisticIdValue));
        setEmails((prev) => prev.filter((email: any) => String(email.id) !== optimisticIdValue));
        setShowEmailSentModal(false);
        setShowCompose(true);
        setComposeBody(draftBody);
        setComposeBodyIsRTL(draftIsRTL);
        setComposeSubject(subject);
        setComposeAttachments(draftAttachments);
        setComposeToRecipients(finalToRecipients);
        setComposeCcRecipients(finalCcRecipients);
        setComposeReplyTarget(replyTarget);
        console.error('Error in handleSendEmail:', e);
        const error = e instanceof Error ? e : new Error('Failed to send email.');
        const errorMessage = error.message;
        const statusCode = (error as any).statusCode;

        if (statusCode === 401 ||
            errorMessage.toLowerCase().includes('expired') ||
            errorMessage.toLowerCase().includes('reconnect') ||
            errorMessage.toLowerCase().includes('disconnected') ||
            errorMessage.toLowerCase().includes('not connected') ||
            errorMessage.toLowerCase().includes('out of sync') ||
            errorMessage.toLowerCase().includes('sync')) {
          showReconnectModal(errorMessage || 'Your mailbox connection is not working. Please reconnect to send emails.');
        } else {
          toast.error(errorMessage);
        }
      }
    })();
  };

  const handleDownloadAttachment = async (messageId: string, attachment: Attachment) => {
    if (downloadingAttachments[attachment.id]) return;
    if (!userId) {
      toast.error('Please sign in to download attachments.');
      return;
    }

    setDownloadingAttachments(prev => ({ ...prev, [attachment.id]: true }));
    toast.loading(`Downloading ${attachment.name}...`, { id: attachment.id });

    try {
      const { blob, fileName } = await downloadAttachmentFromBackend(userId, messageId, attachment.id);
      const downloadName = fileName || attachment.name || 'attachment';
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = downloadName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(link.href);

      toast.success(`${downloadName} downloaded.`, { id: attachment.id });
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Download failed.');
      const errorMessage = error.message;
      const statusCode = (error as any).statusCode;
      
      // Check if this is an expired token error (401 or message contains "expired" or "reconnect")
      if (statusCode === 401 || 
          errorMessage.toLowerCase().includes('expired') || 
          errorMessage.toLowerCase().includes('reconnect')) {
        showReconnectModal(errorMessage);
      } else {
        toast.error(errorMessage, { id: attachment.id });
      }
    } finally {
      setDownloadingAttachments(prev => ({ ...prev, [attachment.id]: false }));
    }
  };

  const revokeAttachmentViewerUrls = useCallback(() => {
    for (const url of attachmentViewerBlobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    attachmentViewerBlobUrlsRef.current = [];
  }, []);

  const closeAttachmentViewer = useCallback(() => {
    attachmentViewerGenerationRef.current += 1;
    setAttachmentViewerOpen(false);
    setAttachmentViewerDocs([]);
    setAttachmentViewerIndex(0);
    revokeAttachmentViewerUrls();
  }, [revokeAttachmentViewerUrls]);

  useEffect(() => () => revokeAttachmentViewerUrls(), [revokeAttachmentViewerUrls]);

  const resolveEmailAttachmentPreviewUrl = useCallback(
    async (emailId: string, attachment: any): Promise<string> => {
      const fromBytes = emailAttachmentDataUrl(attachment);
      if (fromBytes) return fromBytes;
      if (!userId) {
        throw new Error('Please sign in to open attachments.');
      }
      if (!attachment?.id) {
        throw new Error('Attachment id missing — open the email to view');
      }
      const { blob, contentType } = await downloadAttachmentFromBackend(
        userId,
        emailId,
        String(attachment.id),
      );
      const type =
        blob.type ||
        contentType ||
        attachment.contentType ||
        attachment.content_type ||
        attachment.mimeType ||
        'application/octet-stream';
      const typed = blob.type ? blob : new Blob([blob], { type });
      const url = URL.createObjectURL(typed);
      attachmentViewerBlobUrlsRef.current.push(url);
      return url;
    },
    [userId],
  );

  const handleOpenEmailAttachment = useCallback(
    async (
      emailId: string,
      attachment: any,
      siblings?: any[],
    ) => {
      if (!attachment) return;
      const clickId = attachment.id ? String(attachment.id) : '';
      if (clickId) {
        setDownloadingAttachments((prev) => {
          if (prev[clickId]) return prev;
          return { ...prev, [clickId]: true };
        });
      }

      const gallerySources: Array<{ emailId: string; attachment: any }> = [];
      if (Array.isArray(siblings) && siblings.length > 0) {
        for (const s of siblings) {
          if (s?.attachment && (s.attachment.id || s.attachment.name)) {
            gallerySources.push({
              emailId: String(s.emailId || emailId),
              attachment: s.attachment,
            });
          } else if (s && (s.id || s.name)) {
            gallerySources.push({ emailId: String(emailId), attachment: s });
          }
        }
      }
      if (gallerySources.length === 0) {
        gallerySources.push({ emailId: String(emailId), attachment });
      }

      const clickedKey = String(attachment.id || attachment.name || '');
      let initialIndex = gallerySources.findIndex(
        (s) => String(s.attachment?.id || s.attachment?.name || '') === clickedKey,
      );
      if (initialIndex < 0) initialIndex = 0;

      attachmentViewerGenerationRef.current += 1;
      const generation = attachmentViewerGenerationRef.current;
      const previousUrls = attachmentViewerBlobUrlsRef.current;
      attachmentViewerBlobUrlsRef.current = [];

      const immediateDocs: DocumentViewerItem[] = gallerySources.map((s, i) => ({
        id: emailAttachmentViewerId(s.emailId, s.attachment, i),
        name: String(s.attachment?.name || `Attachment ${i + 1}`),
        url: emailAttachmentDataUrl(s.attachment) || '',
        fileType: String(
          s.attachment?.contentType ||
            s.attachment?.content_type ||
            s.attachment?.mimeType ||
            '',
        ),
      }));
      setAttachmentViewerDocs(immediateDocs);
      setAttachmentViewerIndex(initialIndex);
      setAttachmentViewerOpen(true);

      try {
        const clickedUrl = await resolveEmailAttachmentPreviewUrl(
          gallerySources[initialIndex].emailId,
          gallerySources[initialIndex].attachment,
        );
        if (generation !== attachmentViewerGenerationRef.current) {
          if (clickedUrl.startsWith('blob:')) URL.revokeObjectURL(clickedUrl);
          return;
        }
        for (const url of previousUrls) URL.revokeObjectURL(url);

        setAttachmentViewerDocs((prev) => {
          if (initialIndex >= prev.length) return prev;
          const next = [...prev];
          next[initialIndex] = { ...next[initialIndex], url: clickedUrl };
          return next;
        });

        const remaining = gallerySources
          .map((s, i) => ({ s, i }))
          .filter(({ i }) => i !== initialIndex);
        if (remaining.length === 0) return;

        void Promise.all(
          remaining.map(async ({ s, i }) => {
            try {
              const url = await resolveEmailAttachmentPreviewUrl(s.emailId, s.attachment);
              if (generation !== attachmentViewerGenerationRef.current) {
                if (url.startsWith('blob:')) URL.revokeObjectURL(url);
                return;
              }
              setAttachmentViewerDocs((prev) => {
                if (i >= prev.length) return prev;
                const next = [...prev];
                next[i] = { ...next[i], url };
                return next;
              });
            } catch (err) {
              console.warn('Failed to load attachment for viewer:', err);
              if (generation !== attachmentViewerGenerationRef.current) return;
              setAttachmentViewerDocs((prev) => {
                if (i >= prev.length) return prev;
                const next = [...prev];
                next[i] = { ...next[i], url: 'failed' };
                return next;
              });
            }
          }),
        );
      } catch (err) {
        for (const url of previousUrls) URL.revokeObjectURL(url);
        if (generation === attachmentViewerGenerationRef.current) {
          setAttachmentViewerDocs((prev) => {
            if (initialIndex >= prev.length) return prev;
            const next = [...prev];
            next[initialIndex] = { ...next[initialIndex], url: 'failed' };
            return next;
          });
        }
        const error = err instanceof Error ? err : new Error('Failed to open attachment');
        const errorMessage = error.message;
        const statusCode = (error as any).statusCode;
        if (
          statusCode === 401 ||
          errorMessage.toLowerCase().includes('expired') ||
          errorMessage.toLowerCase().includes('reconnect')
        ) {
          showReconnectModal(errorMessage);
        } else {
          toast.error(errorMessage);
        }
      } finally {
        if (clickId) {
          setDownloadingAttachments((prev) => ({ ...prev, [clickId]: false }));
        }
      }
    },
    [resolveEmailAttachmentPreviewUrl, showReconnectModal],
  );

  const handleOpenWhatsAppTimelineMedia = useCallback((row: Interaction) => {
    const mediaUrl = resolveWhatsAppTimelineMediaUrl(row.media_url || row.media_id);
    if (!mediaUrl) {
      toast.error('Attachment preview is not available.');
      return;
    }
    const kind = whatsappTimelineMediaKind(
      row.message_type,
      row.media_filename,
      row.media_url || row.media_id,
      row.media_mime_type,
    );
    const mime =
      kind === 'image'
        ? 'image/jpeg'
        : kind === 'video'
          ? 'video/mp4'
          : kind === 'pdf'
            ? 'application/pdf'
            : kind === 'audio'
              ? 'audio/mpeg'
              : '';
    const name =
      row.media_filename ||
      row.caption ||
      (kind === 'image'
        ? 'Image'
        : kind === 'video'
          ? 'Video'
          : kind === 'audio'
            ? 'Audio'
            : 'Attachment');
    setAttachmentViewerDocs([
      {
        id: `wa-${row.id}`,
        name,
        url: mediaUrl,
        fileType: mime,
      },
    ]);
    setAttachmentViewerIndex(0);
    setAttachmentViewerOpen(true);
  }, []);

  const openComposeForEmailMessage = useCallback(
    (message: any, mode: 'reply' | 'forward') => {
      if (!message) {
        toast.error('Select an email first');
        return;
      }
      setSelectedEmailForView(message);
      setIsEmailModalOpen(true);
      const emailToUse = selectedContactForEmail?.contact.email || client.email;
      const draft = buildComposeDraft(
        {
          id: message.id,
          message_id: message.message_id || message.id,
          subject: message.subject,
          body_html: message.body || message.body_html,
          body_preview: message.bodyPreview || message.body_preview,
          sender_email: message.from,
          sender_name: message.sender_display_name || message.sender_name,
          recipient_list: message.to,
          sent_at: message.date,
          direction: message.direction,
        },
        mode,
        { userEmail, fallbackTo: emailToUse },
      );
      if (mode === 'reply') {
        const graphId = graphMessageIdFromComposeSource({
          id: message.id,
          message_id: message.message_id || message.id,
        });
        setComposeReplyTarget(graphId ? { messageId: graphId, mode: 'reply' } : null);
        setComposeToRecipients(
          draft.to.length > 0 ? draft.to : normaliseAddressList(emailToUse),
        );
        setComposeCcRecipients(draft.cc);
        setComposeSubject(
          draft.subject ||
            `[${client.lead_number}] - ${
              selectedContactForEmail?.contact.name || client.name
            } - ${client.topic || ''}`,
        );
      } else {
        setComposeReplyTarget(null);
        setComposeToRecipients([]);
        setComposeCcRecipients([]);
        setComposeSubject(draft.subject);
      }
      setComposeToInput('');
      setComposeCcInput('');
      setComposeRecipientError(null);
      setShowComposeLinkForm(false);
      setComposeLinkLabel('');
      setComposeLinkUrl('');
      setSelectedComposeTemplateId(null);
      setComposeTemplateSearch('');
      setComposeTemplateLanguageFilter(null);
      setComposeTemplatePlacementFilter(null);
      setComposeBody(draft.body);
      setComposeAttachments([]);
      setShowCompose(true);
    },
    [
      client.email,
      client.lead_number,
      client.name,
      client.topic,
      selectedContactForEmail,
      userEmail,
    ],
  );

  const openNewEmailCompose = useCallback(() => {
    const emailToUse = selectedContactForEmail?.contact.email || client.email;
    cancelComposeAiTypewrite();
    setComposeReplyTarget(null);
    setComposeToRecipients(normaliseAddressList(emailToUse));
    setComposeCcRecipients([]);
    setComposeToInput('');
    setComposeCcInput('');
    setComposeRecipientError(null);
    setShowComposeLinkForm(false);
    setComposeLinkLabel('');
    setComposeLinkUrl('');
    setSelectedComposeTemplateId(null);
    setComposeTemplateSearch('');
    setComposeTemplateLanguageFilter(null);
    setComposeTemplatePlacementFilter(null);
    setComposeSubject(
      `[${client.lead_number}] - ${
        selectedContactForEmail?.contact.name || client.name
      } - ${client.topic || ''}`,
    );
    setComposeBody('');
    setAiDraftActive(false);
    setComposeAttachments([]);
    setShowCompose(true);
  }, [
    cancelComposeAiTypewrite,
    client.email,
    client.lead_number,
    client.name,
    client.topic,
    selectedContactForEmail,
  ]);

  const openNewEmailComposeRef = useRef(openNewEmailCompose);
  openNewEmailComposeRef.current = openNewEmailCompose;
  const applyEmailAiRef = useRef(handleApplyEmailAiChat);
  applyEmailAiRef.current = handleApplyEmailAiChat;
  const pendingIntelligenceDraftRef = useRef<string | null>(null);
  const [intelligenceDraftNonce, setIntelligenceDraftNonce] = useState(0);

  useEffect(() => {
    const consume = () => {
      const remarks = takeLeadIntelligenceDraft();
      if (!remarks) return;
      pendingIntelligenceDraftRef.current = remarks;
      openNewEmailComposeRef.current();
      setIntelligenceDraftNonce((nonce) => nonce + 1);
    };
    consume();
    window.addEventListener(LEAD_INTELLIGENCE_DRAFT_EVENT, consume);
    return () => window.removeEventListener(LEAD_INTELLIGENCE_DRAFT_EVENT, consume);
  }, []);

  useEffect(() => {
    if (!intelligenceDraftNonce || !showCompose) return;
    const remarks = pendingIntelligenceDraftRef.current;
    if (!remarks) return;
    pendingIntelligenceDraftRef.current = null;
    setAiChatOpen(true);
    void applyEmailAiRef.current(remarks);
  }, [intelligenceDraftNonce, showCompose]);

  const openReplyCompose = useCallback(() => {
    const emailToUse = selectedContactForEmail?.contact.email || client.email;
    const draft = buildComposeDraft(
      selectedEmailForView
        ? {
            id: selectedEmailForView.id,
            message_id: selectedEmailForView.message_id || selectedEmailForView.id,
            subject: selectedEmailForView.subject,
            body_html: selectedEmailForView.body || selectedEmailForView.body_html,
            body_preview: selectedEmailForView.bodyPreview || selectedEmailForView.body_preview,
            sender_email: selectedEmailForView.from,
            sender_name:
              selectedEmailForView.sender_display_name || selectedEmailForView.sender_name,
            recipient_list: selectedEmailForView.to,
            sent_at: selectedEmailForView.date,
            direction: selectedEmailForView.direction,
          }
        : null,
      'reply',
      { userEmail, fallbackTo: emailToUse },
    );
    const graphId = graphMessageIdFromComposeSource(
      selectedEmailForView
        ? {
            id: selectedEmailForView.id,
            message_id: selectedEmailForView.message_id || selectedEmailForView.id,
          }
        : null,
    );
    setComposeReplyTarget(graphId ? { messageId: graphId, mode: 'reply' } : null);
    setComposeToRecipients(draft.to.length > 0 ? draft.to : normaliseAddressList(emailToUse));
    setComposeCcRecipients(draft.cc);
    setComposeToInput('');
    setComposeCcInput('');
    setComposeRecipientError(null);
    setShowComposeLinkForm(false);
    setComposeLinkLabel('');
    setComposeLinkUrl('');
    setSelectedComposeTemplateId(null);
    setComposeTemplateSearch('');
    setComposeTemplateLanguageFilter(null);
    setComposeTemplatePlacementFilter(null);
    setComposeSubject(
      draft.subject ||
        `[${client.lead_number}] - ${
          selectedContactForEmail?.contact.name || client.name
        } - ${client.topic || ''}`,
    );
    setComposeBody(draft.body);
    setComposeAttachments([]);
    setShowCompose(true);
  }, [
    client.email,
    client.lead_number,
    client.name,
    client.topic,
    selectedContactForEmail,
    selectedEmailForView,
    userEmail,
  ]);

  const openReplyAllCompose = useCallback(() => {
    if (!selectedEmailForView) {
      toast.error('Select an email first');
      return;
    }
    const emailToUse = selectedContactForEmail?.contact.email || client.email;
    const draft = buildComposeDraft(
      {
        id: selectedEmailForView.id,
        message_id: selectedEmailForView.message_id || selectedEmailForView.id,
        subject: selectedEmailForView.subject,
        body_html: selectedEmailForView.body || selectedEmailForView.body_html,
        body_preview: selectedEmailForView.bodyPreview || selectedEmailForView.body_preview,
        sender_email: selectedEmailForView.from,
        recipient_list: selectedEmailForView.to,
        sent_at: selectedEmailForView.date,
        direction: selectedEmailForView.direction,
      },
      'reply_all',
      { userEmail, fallbackTo: emailToUse },
    );
    const graphId = graphMessageIdFromComposeSource({
      id: selectedEmailForView.id,
      message_id: selectedEmailForView.message_id || selectedEmailForView.id,
    });
    setComposeReplyTarget(graphId ? { messageId: graphId, mode: 'replyAll' } : null);
    setComposeToRecipients(draft.to);
    setComposeCcRecipients(draft.cc);
    setComposeToInput('');
    setComposeCcInput('');
    setComposeRecipientError(null);
    setComposeSubject(draft.subject);
    setComposeBody(draft.body);
    setComposeAttachments([]);
    setShowCompose(true);
  }, [client.email, selectedContactForEmail, selectedEmailForView, userEmail]);

  const openForwardCompose = useCallback(() => {
    if (!selectedEmailForView) {
      toast.error('Select an email first');
      return;
    }
    const draft = buildComposeDraft(
      {
        id: selectedEmailForView.id,
        message_id: selectedEmailForView.message_id || selectedEmailForView.id,
        subject: selectedEmailForView.subject,
        body_html: selectedEmailForView.body || selectedEmailForView.body_html,
        body_preview: selectedEmailForView.bodyPreview || selectedEmailForView.body_preview,
        sender_email: selectedEmailForView.from,
        recipient_list: selectedEmailForView.to,
        sent_at: selectedEmailForView.date,
        direction: selectedEmailForView.direction,
      },
      'forward',
      { userEmail },
    );
    setComposeReplyTarget(null);
    setComposeToRecipients([]);
    setComposeCcRecipients([]);
    setComposeToInput('');
    setComposeCcInput('');
    setComposeRecipientError(null);
    setComposeSubject(draft.subject);
    setComposeBody(draft.body);
    setComposeAttachments([]);
    setShowCompose(true);
  }, [selectedEmailForView, userEmail]);

  const deleteSelectedEmail = useCallback(async () => {
    if (!selectedEmailForView) {
      toast.error('Select an email to delete');
      return;
    }
    if (!window.confirm('Delete this email from the CRM? This cannot be undone.')) {
      return;
    }
    const filter = resolveEmailDeleteFilter({
      id: selectedEmailForView.id,
      message_id: selectedEmailForView.message_id || selectedEmailForView.id,
    });
    if (!filter) {
      toast.error('Could not resolve email id for delete');
      return;
    }
    try {
      let query = supabase.from('emails').delete();
      query = filter.by === 'id' ? query.eq('id', filter.value) : query.eq('message_id', filter.value);
      const { error } = await query;
      if (error) throw error;
      setEmails((prev) => prev.filter((m) => String(m.id) !== String(selectedEmailForView.id)));
      setSelectedEmailForView(null);
      toast.success('Email deleted');
    } catch (error) {
      console.error('Error deleting email:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to delete email');
    }
  }, [selectedEmailForView]);

  const pipelineEmailActionKeyRef = useRef<string | null>(null);
  const pendingFlaggedEmailRef = useRef<HandlerEmailFlagTarget | null>(null);
  useEffect(() => {
    pipelineEmailActionKeyRef.current = null;
    pendingFlaggedEmailRef.current = null;
  }, [client.id]);

  // Handler pipeline: open compose, or scroll to the type-5 flagged email/manual box.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const wantCompose = params.get('compose') === 'email' || peekOpenEmailCompose();
    const flagChannel = params.get('flagChannel');
    const flagId = params.get('flagId');
    if (flagChannel && flagId) {
      pendingFlaggedEmailRef.current = {
        conversation_channel: flagChannel as ConversationFlagTarget['conversation_channel'],
        external_id: flagId,
      };
    } else if (!pendingFlaggedEmailRef.current) {
      pendingFlaggedEmailRef.current = consumeScrollToFlaggedEmail();
    }
    const pendingFlag = pendingFlaggedEmailRef.current;
    const actionKey = `${client.id}:${wantCompose ? 'compose' : ''}:${pendingFlag?.conversation_channel || ''}:${pendingFlag?.external_id || ''}`;
    if (!wantCompose && !pendingFlag) return;
    if (pipelineEmailActionKeyRef.current === actionKey) return;

    const stripPipelineParams = () => {
      const next = new URLSearchParams(location.search);
      next.delete('compose');
      next.delete('flagChannel');
      next.delete('flagId');
      const search = next.toString();
      navigate(
        { pathname: location.pathname, search: search ? `?${search}` : '' },
        { replace: true },
      );
    };

    if (wantCompose) {
      const t = window.setTimeout(() => {
        pipelineEmailActionKeyRef.current = actionKey;
        consumeOpenEmailCompose();
        pendingFlaggedEmailRef.current = null;
        openNewEmailCompose();
        stripPipelineParams();
      }, 350);
      return () => window.clearTimeout(t);
    }

    if (interactionsLoading || emailsLoading) return;

    if (
      timelineDirectionFilter !== 'all' ||
      (timelineSortMode !== 'newest' && timelineSortMode !== 'oldest') ||
      timelineSearchQuery.trim()
    ) {
      setTimelineDirectionFilter('all');
      setTimelineSortMode('newest');
      setTimelineSearchQuery('');
      return;
    }

    let idx = findInteractionIndexForEmailFlag(sortedInteractions, pendingFlag, isLegacyLead);
    if (idx < 0) {
      idx = sortedInteractions.findIndex((row) => {
        const target = interactionRowToConversationFlag(row, isLegacyLead);
        if (!target) return false;
        const meta = conversationFlagMeta.get(conversationFlagKey(target));
        if (!meta || Number(meta.flagTypeId) !== FLAG_TYPE_HANDLER_EMAIL) return false;
        return (
          target.conversation_channel === 'email' ||
          target.conversation_channel === 'manual' ||
          target.conversation_channel === 'legacy_interaction'
        );
      });
    }
    if (idx < 0) return;

    pipelineEmailActionKeyRef.current = actionKey;
    pendingFlaggedEmailRef.current = null;
    const row = sortedInteractions[idx];
    scrollToFlaggedRow(row);
    stripPipelineParams();
  }, [
    client.id,
    conversationFlagMeta,
    emailsLoading,
    interactionsLoading,
    isLegacyLead,
    location.pathname,
    location.search,
    navigate,
    openNewEmailCompose,
    scrollToFlaggedRow,
    sortedInteractions,
    timelineDirectionFilter,
    timelineSearchQuery,
    timelineSortMode,
  ]);

  const deleteEmailMessage = useCallback(async (message: any) => {
    if (!message) {
      toast.error('Select an email to delete');
      return;
    }
    if (!window.confirm('Delete this email from the CRM? This cannot be undone.')) {
      return;
    }
    const filter = resolveEmailDeleteFilter({
      id: message.id,
      message_id: message.message_id || message.id,
    });
    if (!filter) {
      toast.error('Could not resolve email id for delete');
      return;
    }
    try {
      let query = supabase.from('emails').delete();
      query =
        filter.by === 'id' ? query.eq('id', filter.value) : query.eq('message_id', filter.value);
      const { error } = await query;
      if (error) throw error;
      setEmails((prev) => prev.filter((m) => String(m.id) !== String(message.id)));
      setInteractions((prev) =>
        prev.filter((m) => String(m.id) !== String(message.id) && String((m as any).message_id || '') !== String(message.message_id || message.id)),
      );
      setSelectedEmailForView((prev: any) =>
        prev && String(prev.id) === String(message.id) ? null : prev,
      );
      toast.success('Email deleted');
    } catch (error) {
      console.error('Error deleting email:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to delete email');
    }
  }, []);

  const interactionRowToComposeMessage = useCallback((row: Interaction) => {
    const direction = row.direction === 'out' ? 'outgoing' : 'incoming';
    return {
      id: row.id,
      message_id: (row as any).message_id || row.id,
      subject: row.subject,
      body: (row as any).body_html || row.content,
      body_html: (row as any).body_html || null,
      bodyPreview: (row as any).body_preview || row.content,
      body_preview: (row as any).body_preview || null,
      from: (row as any).sender_email || null,
      to: (row as any).recipient_list || null,
      date: row.raw_date,
      direction,
      sender_display_name: row.direction === 'out' ? row.employee : null,
    };
  }, []);

  const [timelineCommentsByEmailId, setTimelineCommentsByEmailId] = useState<
    Record<string, EmailComment[]>
  >({});
  const [timelineCommentComposerEmailId, setTimelineCommentComposerEmailId] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const ids = interactions
      .filter((row) => row.kind === 'email' && !row.editable)
      .map((row) => String(row.id))
      .filter(Boolean);
    if (ids.length === 0) {
      setTimelineCommentsByEmailId({});
      return;
    }
    let cancelled = false;
    void fetchEmailCommentsByEmailIds(ids)
      .then((map) => {
        if (!cancelled) setTimelineCommentsByEmailId(map);
      })
      .catch((err) => {
        console.error('Failed to load timeline email comments', err);
        if (!cancelled) setTimelineCommentsByEmailId({});
      });
    return () => {
      cancelled = true;
    };
  }, [interactions]);

  const handleTimelineCommentsChange = useCallback((emailId: string, next: EmailComment[]) => {
    setTimelineCommentsByEmailId((prev) => ({ ...prev, [emailId]: next }));
  }, []);

  const handleAttachmentUpload = async (files: FileList) => {
    if (!files || files.length === 0) return;
    
    for (const file of Array.from(files)) {
      if (file.size > 4 * 1024 * 1024) { // 4MB limit
        toast.error(`${file.name} is too large. Please choose files under 4MB.`);
        continue;
      }
      
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const content = e.target?.result as string;
          const base64Content = content.split(',')[1];
          if (!base64Content) throw new Error('Could not read file content.');

          setComposeAttachments(prev => [...prev, {
            name: file.name,
            contentType: file.type,
            contentBytes: base64Content
          }]);
          toast.success(`${file.name} attached.`);
        } catch (err) {
          toast.error(`Error processing ${file.name}.`);
        }
      };
      reader.onerror = () => {
        toast.error(`Failed to read ${file.name}.`);
      };
      reader.readAsDataURL(file);
    }
  };

  // Set the subject when the email modal opens (if not already set by user)
  useEffect(() => {
    if (!isEmailModalOpen) return;

    const nameToUse = selectedContactForEmail?.contact.name || client.name;
    const defaultSubject = `[${client.lead_number}] - ${nameToUse} - ${client.topic || ''}`;
    setComposeSubject((prev) => (prev && prev.trim() ? prev : defaultSubject));

    if (emailsRef.current.length === 0) {
      const cacheKey = `interactions:${client.id}:${selectedContactForEmail?.contact?.id || 'all'}`;
      const cached = readEmailSidepanelCache<any[]>(cacheKey);
      const allCached = readEmailSidepanelCache<any[]>(`interactions:${client.id}:all`);
      const seeded =
        (cached && cached.length > 0 ? cached : null) ||
        (allCached && allCached.length > 0 ? allCached : null) ||
        timelineRowsToModalEmails(interactionsRef.current);
      if (seeded.length > 0) {
        setEmails(dedupeEmailsForSidepanel(seeded));
        setEmailsLoading(false);
      }
    } else {
      setEmailsLoading(false);
    }

    const fetchDelay = selectedContactForEmail ? 200 : 0;
    const timeoutId = window.setTimeout(() => {
      void fetchEmailsForModal();
    }, fetchDelay);

    refreshMailboxStatus();
    return () => window.clearTimeout(timeoutId);
  }, [
    isEmailModalOpen,
    client.id,
    client.name,
    client.lead_number,
    client.topic,
    selectedContactForEmail?.contact?.id,
    selectedContactForEmail?.contact?.name,
    fetchEmailsForModal,
    refreshMailboxStatus,
  ]);

  // Inbox and Sent stay live while the email modal is open. Match in the browser —
  // a server-side client_id filter drops rows that are linked by address.
  useEffect(() => {
    if (!isEmailModalOpen || !client?.id) return;
    let debounceTimer: number | null = null;
    const unsubscribe = subscribeEmailSidepanel(supabase, {
      channelName: `interactions-emails-${client.id}`,
      match: (payload) => interactionPayloadMatchesLead(payload, liveLeadMatchRef.current),
      onChange: () => {
        if (debounceTimer) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          void fetchEmailsForModalRef.current?.();
          void fetchInteractionsRef.current?.({ bypassCache: true, quiet: true });
        }, 400);
      },
    });
    return () => {
      if (debounceTimer) window.clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [isEmailModalOpen, client?.id]);

  // Clear selected contact when email modal closes
  useEffect(() => {
    if (!isEmailModalOpen) {
      setSelectedContactForEmail(null);
    }
  }, [isEmailModalOpen]);

  // Auto-scroll to bottom when new emails arrive
  useEffect(() => {
    if (isEmailModalOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [emails, isEmailModalOpen]);

  // Handle image loading errors in email content (CORS-blocked images from external domains)
  useEffect(() => {
    if (!isEmailModalOpen || emails.length === 0) return;

    // Small delay to ensure DOM is updated after emails changes
    const timeoutId = setTimeout(() => {
      const emailContentDivs = document.querySelectorAll('.email-content');
      emailContentDivs.forEach(div => {
        const images = div.querySelectorAll('img');
        images.forEach(img => {
          // Remove existing error handlers to avoid duplicates
          const existingHandler = (img as any).__errorHandler;
          if (existingHandler) {
            img.removeEventListener('error', existingHandler);
          }

          // Add error handler to hide images that fail to load (CORS issues)
          const errorHandler = () => {
            // Hide the image instead of showing broken image icon
            img.style.display = 'none';
            // Optionally add a data attribute for debugging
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
  }, [isEmailModalOpen, emails]);

  // Helper function to convert HTML content to plain text for editing (converts <br> to newlines, strips other HTML)
  const htmlToPlainText = (html: string): string => {
    if (!html) return '';
    
    // Create a temporary div to parse HTML
    const tmp = document.createElement('div');
    
    // Convert <br> tags to newlines before parsing
    let processedHtml = html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<p[^>]*>/gi, '')
      .replace(/<\/div>/gi, '\n')
      .replace(/<div[^>]*>/gi, '');
    
    tmp.innerHTML = processedHtml;
    
    // Get text content (this strips all HTML tags)
    let text = tmp.textContent || tmp.innerText || '';
    
    // Clean up excessive whitespace but preserve line breaks
    text = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]+/g, ' ') // Replace multiple spaces/tabs with single space
      .replace(/\n\s+\n/g, '\n\n') // Clean up lines with only whitespace
      .replace(/\n{3,}/g, '\n\n') // Replace 3+ newlines with 2
      .trim();
    
    return text;
  };
  
  // Update openEditDrawer to return a Promise and always fetch latest data for manual interactions
  const openEditDrawer = async (idx: number) => {
    // Timeline passes index into sorted list (same order as renderedInteractions slice)
    const row = sortedInteractions[idx];
    if (!row) return;
    let latestRow = row;
    const rowIdStr = row.id != null ? String(row.id) : '';
    if (rowIdStr.startsWith('manual_') && !isLegacyLead) {
      const { data, error } = await supabase
        .from('leads')
        .select('manual_interactions')
        .eq('id', client.id)
        .single();
      if (!error && data?.manual_interactions) {
        const found = data.manual_interactions.find(
          (i: any) =>
            normalizeManualInteractionId(i.id) === normalizeManualInteractionId(row.id),
        );
        if (found) {
          latestRow = { ...row, ...found };
        }
      }
    } else if (rowIdStr.startsWith('legacy_') && isLegacyLead) {
      try {
        const dbRow = await fetchLegacyLeadInteractionRow(row.id);
        if (dbRow) {
          const uiKind = mapLegacyDbKindToUiKind(
            String(dbRow.kind ?? ''),
            dbRow.description as string | null,
          );
          latestRow = {
            ...row,
            kind: uiKind,
            content: (dbRow.content as string) || row.content,
            observation: stripLegacyDescriptionPrefix(dbRow.description as string | null),
            date: row.date,
            time: row.time,
            direction: dbRow.direction === 'o' ? 'out' : 'in',
            length: dbRow.minutes ? `${dbRow.minutes}m` : row.length,
          };
        }
      } catch (err) {
        interactionsDevWarn('[InteractionsTab] Failed to load legacy interaction for edit:', err);
      }
    }
    setActiveInteraction(latestRow);
    
    // Convert HTML content to plain text for manual email/WhatsApp (legacy kinds or kind email/whatsapp + manual_* id)
    let contentForEdit = latestRow.content || '';
    const manualId = latestRow.id != null && String(latestRow.id).startsWith('manual_');
    const manualMessageKind =
      latestRow.kind === 'email_manual' ||
      latestRow.kind === 'whatsapp_manual' ||
      (manualId && (latestRow.kind === 'email' || latestRow.kind === 'whatsapp'));
    if (manualMessageKind && contentForEdit) {
      contentForEdit = htmlToPlainText(contentForEdit);
    }
    
    setEditData({
      date: latestRow.date || '',
      time: latestRow.time || '',
      content: contentForEdit,
      observation: latestRow.observation || '',
      length: latestRow.length ? String(latestRow.length).replace(/m$/, '') : '',
      direction: latestRow.direction || 'out',
    });
    setDetailsDrawerOpen(true);
  };

  const closeDrawer = () => {
    setDetailsDrawerOpen(false);
    setActiveInteraction(null);
  };

  const handleEditChange = (field: string, value: string) => {
    setEditData((prev) => ({ ...prev, [field]: value }));
  };

  // Helper function to convert plain text to HTML format (converts newlines to <br> tags)
  const plainTextToHtml = (text: string): string => {
    if (!text) return '';
    
    // Normalize line endings
    let html = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    
    // Collapse excessive consecutive line breaks (3+ to 2 for paragraph spacing)
    html = html.replace(/\n{3,}/g, '\n\n');
    
    // Convert to HTML: single newline becomes <br>, double newline becomes <br><br>
    html = html.replace(/\n\n/g, '__PARA_BREAK__');
    html = html.replace(/\n/g, '<br>');
    html = html.replace(/__PARA_BREAK__/g, '<br><br>');
    
    // Wrap in div with proper styling
    if (!html.includes('<div')) {
      html = `<div dir="auto" style="font-family: 'Segoe UI', Arial, 'Helvetica Neue', sans-serif; white-space: normal; line-height: 1.6;">${html}</div>`;
    }
    
    return html;
  };
  
  const handleSave = async () => {
    if (!activeInteraction) return;
    
    const activeIdStr = activeInteraction.id.toString();
    const isNewLeadManual = activeIdStr.startsWith('manual_') && !isLegacyLead;
    const isLegacyManual =
      isLegacyLead &&
      isLegacyTimelineInteractionId(activeInteraction.id) &&
      isLegacyManualInteractionKind(activeInteraction.kind);
    const manualMessageKindSave =
      activeInteraction.kind === 'email_manual' ||
      activeInteraction.kind === 'whatsapp_manual' ||
      ((isNewLeadManual || isLegacyManual) &&
        (activeInteraction.kind === 'email' || activeInteraction.kind === 'whatsapp'));
    
    // Convert plain text content back to HTML format for manual email/WhatsApp interactions
    let contentToSave = editData.content;
    if (manualMessageKindSave && contentToSave) {
      contentToSave = plainTextToHtml(contentToSave);
    }

    // Calculate raw_date from date and time
    let rawDate = activeInteraction.raw_date; // Keep existing raw_date as fallback
    if (editData.date && editData.time) {
      try {
        // Handle different date formats (DD/MM/YYYY, DD.MM.YY, YYYY-MM-DD, etc.)
        const dateStr = editData.date;
        const timeStr = editData.time;
        
        let parsedDate: Date | null = null;
        
        // Try DD/MM/YYYY or DD.MM.YY format first (common in en-GB)
        if (dateStr.includes('/') || dateStr.includes('.')) {
          const separator = dateStr.includes('/') ? '/' : '.';
          const parts = dateStr.split(separator);
          if (parts.length === 3) {
            const [day, month, year] = parts;
            const fullYear = year.length === 2 ? `20${year}` : year;
            parsedDate = new Date(`${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${timeStr}`);
          }
        } else if (dateStr.includes('-')) {
          // Try YYYY-MM-DD format
          parsedDate = new Date(`${dateStr}T${timeStr}`);
        } else {
          // Try to parse as-is
          parsedDate = new Date(`${dateStr} ${timeStr}`);
        }
        
        if (parsedDate && !isNaN(parsedDate.getTime())) {
          rawDate = parsedDate.toISOString();
        } else {
          // Fallback: use current date if parsing fails
          interactionsDevWarn('Failed to parse date/time, using current date:', { date: editData.date, time: editData.time });
          rawDate = new Date().toISOString();
        }
      } catch (error) {
        interactionsDevWarn('Error parsing date/time for manual interaction:', { date: editData.date, time: editData.time, error });
        // Fallback: use current date if parsing fails
        rawDate = new Date().toISOString();
      }
    } else if (!rawDate) {
      // If no date/time at all, use current date as fallback
      rawDate = new Date().toISOString();
    }

    // --- Optimistic Update ---
    const previousInteractions = [...interactions];
    const updatedInteractions = interactions.map((interaction) => {
      if (interaction.id === activeInteraction.id) {
        return {
          ...interaction,
          date: editData.date,
          time: editData.time,
          raw_date: rawDate, // Update raw_date with calculated value
          content: contentToSave,
          observation: editData.observation,
          length: editData.length ? `${editData.length}m` : '',
          direction: editData.direction,
        };
      }
      return interaction;
    });
    
    // Sort interactions by raw_date after update
    const sortedInteractions = sortInteractionsByDate(updatedInteractions);
    setInteractions(sortedInteractions);
    closeDrawer();
    // --- End Optimistic Update ---
    
    // Store the optimistic values for later restoration after refresh
    const optimisticDate = editData.date;
    const optimisticTime = editData.time;
    const optimisticRawDate = rawDate;
    const optimisticId = activeInteraction.id;
    
    // CRITICAL: Store optimistic update in ref so fetchInteractions can preserve it
    // This ensures that even if fetchInteractions is called (via useEffect), it will use these values
    optimisticUpdatesRef.current.set(optimisticId, {
      date: optimisticDate,
      time: optimisticTime,
      raw_date: optimisticRawDate,
    });
    
    // Also store by numeric ID if different (for compatibility)
    if (typeof optimisticId === 'string' && optimisticId.startsWith('manual_')) {
      const numericId = optimisticId.replace('manual_', '');
      if (numericId && !isNaN(Number(numericId))) {
        optimisticUpdatesRef.current.set(Number(numericId), {
          date: optimisticDate,
          time: optimisticTime,
          raw_date: optimisticRawDate,
        });
      }
    }
    const legacyDbId = parseLegacyInteractionTimelineId(optimisticId);
    if (legacyDbId != null) {
      optimisticUpdatesRef.current.set(`legacy_${legacyDbId}`, {
        date: optimisticDate,
        time: optimisticTime,
        raw_date: optimisticRawDate,
      });
    }

    try {
      if (isLegacyManual) {
        const lengthMinutes = editData.length
          ? parseInt(editData.length.replace(/[^0-9]/g, ''), 10) || null
          : null;
        await updateLegacyLeadInteraction({
          timelineId: activeInteraction.id,
          uiKind: activeInteraction.kind,
          direction: editData.direction as 'in' | 'out',
          date: editData.date,
          time: editData.time,
          rawDate,
          content: contentToSave,
          observation: editData.observation,
          lengthMinutes,
        });
        interactionsDevLog('✅ [InteractionsTab] Legacy interaction updated in leads_leadinteractions');
      } else if (isNewLeadManual) {
        const updatedManualInteraction = sortedInteractions.find(i => i.id === activeInteraction.id);
        if (updatedManualInteraction) {
          const allManualInteractions = dedupeManualInteractionRecords(
            sortedInteractions
              .filter((i) => normalizeManualInteractionId(i.id).startsWith('manual_'))
              .map((i) => ({ ...i, id: normalizeManualInteractionId(i.id) })),
          );

          {
            // Prepare manual interactions for database (remove fields that shouldn't be stored)
            const interactionsToSave = allManualInteractions.map((i: any) => {
              const { renderedContent, renderedContentFallback, ...interactionToSave } = i;
              
              // If this is the interaction we're editing, use the editData values
              const isEditingThis = i.id === activeInteraction.id || i.id === Number(activeInteraction.id);
              
              // Ensure all required fields are present
              return {
                ...interactionToSave,
                // For the interaction being edited, use editData values; otherwise use existing values
                date: isEditingThis ? editData.date : (interactionToSave.date || ''),
                time: isEditingThis ? editData.time : (interactionToSave.time || ''),
                // Ensure raw_date is always present (use calculated value for edited interaction)
                raw_date: isEditingThis ? rawDate : (interactionToSave.raw_date || new Date().toISOString()),
                // Ensure editable is set for manual interactions
                editable: interactionToSave.editable !== undefined ? interactionToSave.editable : true,
                // Ensure kind is preserved
                kind: interactionToSave.kind || 'call',
                // Preserve other fields
                content: isEditingThis ? contentToSave : interactionToSave.content,
                observation: isEditingThis ? editData.observation : interactionToSave.observation,
                length: isEditingThis ? (editData.length ? `${editData.length}m` : '') : interactionToSave.length,
                direction: isEditingThis ? editData.direction : interactionToSave.direction,
              };
            });
            
            // Debug: Log what we're saving
            interactionsDevLog('💾 [InteractionsTab] Saving manual interactions:', {
              count: interactionsToSave.length,
              updatedInteraction: interactionsToSave.find((i: any) => i.id === activeInteraction.id || i.id === Number(activeInteraction.id)),
              allInteractions: interactionsToSave.map((i: any) => ({
                id: i.id,
                kind: i.kind,
                date: i.date,
                time: i.time,
                raw_date: i.raw_date,
                hasRawDate: !!i.raw_date,
                editable: i.editable
              }))
            });
            
            // Verify the updated interaction has the correct date/time before saving
            const interactionToVerify = interactionsToSave.find((i: any) => i.id === activeInteraction.id || i.id === Number(activeInteraction.id));
            if (interactionToVerify) {
              interactionsDevLog('✅ [InteractionsTab] Verifying saved interaction has correct date/time:', {
                id: interactionToVerify.id,
                date: interactionToVerify.date,
                time: interactionToVerify.time,
                raw_date: interactionToVerify.raw_date,
                matchesEditData: interactionToVerify.date === editData.date && interactionToVerify.time === editData.time
              });
              
              // Ensure the date and time match what was edited
              if (interactionToVerify.date !== editData.date || interactionToVerify.time !== editData.time) {
                interactionsDevWarn('⚠️ [InteractionsTab] Date/time mismatch! Fixing before save:', {
                  editData: { date: editData.date, time: editData.time },
                  interactionToSave: { date: interactionToVerify.date, time: interactionToVerify.time }
                });
                interactionToVerify.date = editData.date;
                interactionToVerify.time = editData.time;
                interactionToVerify.raw_date = rawDate; // Use the calculated raw_date
              }
            }
            
            await replaceLeadManualInteractions(client.id, interactionsToSave);

            interactionsDevLog('✅ [InteractionsTab] Manual interactions saved successfully');
          }
        }
      } else {
        const { error } = await supabase
          .from('emails')
          .update({ observation: editData.observation })
          .eq('message_id', activeInteraction.id);
        if (error) throw error;
      }
      
      toast.success('Interaction updated!');
      
      // CRITICAL: For manual interactions, DO NOT refresh or fetch interactions
      // The optimistic update already shows the correct values, and we've saved to the database
      // Refreshing would overwrite the optimistic update with potentially stale data
      // Only refresh client data to sync other fields (like latest_interaction timestamp)
      if (onClientUpdate && !isNewLeadManual && !isLegacyManual) {
        await onClientUpdate();
      } else if (isLegacyManual && onClientUpdate) {
        await onClientUpdate();
      } else if (isNewLeadManual) {
        setTimeout(async () => {
          try {
            const verifyClient = await supabase
              .from('leads')
              .select('manual_interactions')
              .eq('id', client.id)
              .single();

            if (verifyClient.data?.manual_interactions) {
              const normOptimisticId = normalizeManualInteractionId(optimisticId);
              const merged = await fetchLeadManualInteractionsMerged(
                client.id,
                verifyClient.data.manual_interactions,
              );
              const savedInteraction = merged.find(
                (i) => normalizeManualInteractionId(i.id) === normOptimisticId,
              );

              if (savedInteraction) {
                const savedDate = savedInteraction.date;
                const savedTime = savedInteraction.time;
                const savedRawDate = savedInteraction.raw_date;

                if (
                  savedDate !== optimisticDate ||
                  savedTime !== optimisticTime ||
                  savedRawDate !== optimisticRawDate
                ) {
                  const patched = merged.map((i) =>
                    normalizeManualInteractionId(i.id) === normOptimisticId
                      ? {
                          ...i,
                          date: optimisticDate,
                          time: optimisticTime,
                          raw_date: optimisticRawDate,
                        }
                      : i,
                  );
                  await replaceLeadManualInteractions(client.id, patched);
                }
              } else {
                interactionsDevWarn('⚠️ [InteractionsTab] Saved interaction not found in database after save');
              }
            }

            if (onClientUpdate) {
              await onClientUpdate();
            }
          } catch (refreshError) {
            console.error('Error verifying save:', refreshError);
          }
        }, 200);
      }
    } catch (error) {
      toast.error('Update failed. Reverting changes.');
      setInteractions(previousInteractions); // Revert on failure
      console.error(error);
    }
  };

  const openContactDrawer = async () => {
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
      direction: 'out',
      contact_id: null,
      contact_name: '',
    });
    
    // Fetch lead contacts using the helper function
    if (client) {
      try {
        const isLegacyLead = client.lead_type === 'legacy' || client.id.toString().startsWith('legacy_');
        const leadId = isLegacyLead ? client.id.replace('legacy_', '') : client.id;
        
        interactionsDevLog('🔍 Fetching contacts for manual interaction:', { 
          isLegacyLead, 
          leadId, 
          clientId: client.id,
          leadType: client.lead_type 
        });
        
        // Use the existing helper function to fetch contacts
        const contacts = await fetchLeadContacts(leadId, isLegacyLead);
        
        interactionsDevLog('📋 Contacts fetched:', { contacts, count: contacts?.length });
        
        // Helper to normalize phone numbers for deduplication
        const normalizePhone = (phone: string | null | undefined): string => {
          if (!phone) return '';
          return phone.replace(/[\s\-\(\)\+]/g, '').trim();
        };
        
        // Convert ContactInfo to our simpler format
        const simplifiedContacts = contacts.map(c => ({
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          mobile: c.mobile,
        }));
        
        // Add the lead/client itself as the first option
        const allContactsWithLead = [
          {
            id: -1, // Special ID for the lead itself
            name: client.name,
            email: client.email,
            phone: client.phone,
            mobile: client.mobile,
          },
          ...simplifiedContacts
        ];
        
        // Deduplicate by phone number - keep first occurrence
        const seenPhones = new Set<string>();
        const deduplicatedContacts = allContactsWithLead.filter(contact => {
          const phone = normalizePhone(contact.phone || contact.mobile);
          if (!phone) {
            // Keep contacts without phone numbers
            return true;
          }
          if (seenPhones.has(phone)) {
            // Skip duplicate phone number
            return false;
          }
          seenPhones.add(phone);
          return true;
        });
        
        interactionsDevLog('📋 Deduplicated contacts:', { 
          original: allContactsWithLead.length, 
          deduplicated: deduplicatedContacts.length 
        });
        
        setManualInteractionContacts(deduplicatedContacts);
      } catch (error) {
        console.error('❌ Error fetching contacts:', error);
        setManualInteractionContacts([]);
      }
    }
    
    setContactDrawerOpen(true);
  };

  const closeContactDrawer = () => {
    setContactDrawerOpen(false);
  };

  const importEmailFiles = async (fileList: File[]) => {
    if (!client || importingEmailFile) return;
    const files = fileList.filter((file) => isEmailImportFile(file) || file.size > 0);
    const emailFiles = files.filter((file) => isEmailImportFile(file));
    if (emailFiles.length === 0) {
      toast.error('Use an Outlook .msg file or an .eml email file.');
      return;
    }

    setImportingEmailFile(true);
    const toastId = toast.loading(
      emailFiles.length === 1 ? 'Reading email file…' : `Reading ${emailFiles.length} email files…`,
    );
    try {
      const contactLeadId = isLegacyLead ? String(client.id).replace('legacy_', '') : client.id;
      const contacts = await fetchLeadContacts(contactLeadId, isLegacyLead);
      const queue: Array<{ fileName: string; parsed: ParsedEmailFile; fields: ManualEmailFromFile }> = [];
      for (const file of emailFiles) {
        const parsed = await parseEmailFile(file);
        const fields = manualEmailFieldsFromFile(parsed, {
          userEmail,
          clientEmails: [client.email],
          contactEmails: contacts.map((contact) => contact.email),
        });
        queue.push({ fileName: file.name, parsed, fields });
      }
      const first = queue[0];
      const pad = (n: number) => String(n).padStart(2, '0');
      setEmailImportDate(
        `${first.fields.sentAt.getFullYear()}-${pad(first.fields.sentAt.getMonth() + 1)}-${pad(first.fields.sentAt.getDate())}`,
      );
      setEmailImportTime(
        `${pad(first.fields.sentAt.getHours())}:${pad(first.fields.sentAt.getMinutes())}`,
      );
      setEmailImportQueue(queue);
      closeContactDrawer();
      toast.dismiss(toastId);
    } catch (error) {
      console.error('Email file import failed:', error);
      toast.error(error instanceof Error ? error.message : 'Could not read that email file.', { id: toastId });
    } finally {
      setImportingEmailFile(false);
      if (emailFileInputRef.current) emailFileInputRef.current.value = '';
    }
  };

  const confirmEmailImportDate = async () => {
    const current = emailImportQueue[0];
    if (!client || !current || savingEmailImport) return;
    const clock = manualEmailClockFromInputs(emailImportDate, emailImportTime);
    if (!clock) {
      toast.error('Choose a date and a time.');
      return;
    }

    setSavingEmailImport(true);
    try {
      let userFullName = currentUserFullName;
      let employeeId: number | null = null;
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser?.id) {
          const { data: userData } = await supabase
            .from('users')
            .select(`
              full_name,
              employee_id,
              tenants_employee!employee_id(
                display_name
              )
            `)
            .eq('auth_id', authUser.id)
            .single();
          if (userData) {
            const employee = Array.isArray(userData.tenants_employee)
              ? userData.tenants_employee[0]
              : userData.tenants_employee;
            userFullName = employee?.display_name || userData.full_name || userFullName;
            employeeId = userData.employee_id ?? null;
          }
        }
      } catch (error) {
        console.error('Error fetching user for email import:', error);
      }

      const contacts = await fetchLeadContacts(
        isLegacyLead ? String(client.id).replace('legacy_', '') : client.id,
        isLegacyLead,
      );
      const contactsByEmail = new Map<string, { id: number; name: string }>();
      for (const contact of contacts) {
        const email = contact.email?.trim().toLowerCase();
        if (email) contactsByEmail.set(email, { id: contact.id, name: contact.name });
      }

      const { parsed, fields } = current;
      const partyEmail =
        fields.direction === 'in'
          ? fields.fromEmail
          : [...parsed.to, ...parsed.cc].map((item) => item.email).find((email) => contactsByEmail.has(email)) ||
            parsed.to[0]?.email ||
            '';
      const matched = partyEmail ? contactsByEmail.get(partyEmail.toLowerCase()) : undefined;
      const recipientName =
        fields.direction === 'out'
          ? matched?.name || parsed.to[0]?.name || client.name
          : userFullName || 'You';
      const employeeDisplay =
        fields.direction === 'out'
          ? userFullName || 'You'
          : fields.fromName || matched?.name || client.name;
      const pendingId = isLegacyLead ? `legacy_pending_${Date.now()}` : `manual_${Date.now()}`;
      const interaction: Interaction = {
        id: pendingId,
        date: clock.date,
        time: clock.time,
        raw_date: clock.rawDate,
        employee: employeeDisplay,
        direction: fields.direction,
        kind: 'email',
        length: '',
        content: fields.content,
        observation: '',
        editable: true,
        contact_id: matched?.id ?? null,
        contact_name: matched?.name || '',
        recipient_name: recipientName,
        sender_email: fields.fromEmail || null,
        recipient_list: fields.toLine || null,
      };
      let placedId: string | number = pendingId;
      let timeline = sortInteractionsByDate([interaction, ...interactionsRef.current]);
      setInteractions(timeline);
      const placedAt = timeline.findIndex((item) => item.id === pendingId);
      if (placedAt >= 0) {
        setVisibleInteractionsCount((prev) => Math.max(prev, placedAt + 1));
      }

      if (isLegacyLead) {
        const legacyNumericId = parseInt(String(client.id).replace('legacy_', ''), 10);
        if (Number.isNaN(legacyNumericId)) throw new Error('This legacy lead has no numeric id.');
        const { dbId, row } = await insertLegacyLeadInteraction({
          leadId: legacyNumericId,
          uiKind: 'email',
          direction: fields.direction,
          date: clock.date,
          time: clock.time,
          content: fields.content,
          observation: '',
          employeeId,
          leadsContactId: matched?.id ?? null,
        });
        const timelineId = legacyInteractionTimelineId(dbId);
        const uiKind = mapLegacyDbKindToUiKind(String(row.kind ?? ''), row.description as string | null);
        timeline = timeline.map((item) =>
          item.id === pendingId
            ? {
                ...item,
                id: timelineId,
                kind: uiKind,
                date: clock.date,
                time: clock.time,
                raw_date: clock.rawDate,
              }
            : item,
        );
        placedId = timelineId;
        setInteractions(sortInteractionsByDate(timeline));
      } else {
        await insertLeadManualInteraction(String(client.id), interaction);
      }

      if (onInteractionsCacheUpdate && client.id) {
        onInteractionsCacheUpdate({
          leadId: client.id,
          interactions: timeline,
          emails,
          count: timeline.length,
          fetchedAt: new Date().toISOString(),
        });
      }

      const rest = emailImportQueue.slice(1);
      setEmailImportQueue(rest);
      if (rest[0]) {
        const next = rest[0].fields.sentAt;
        const pad = (n: number) => String(n).padStart(2, '0');
        setEmailImportDate(`${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`);
        setEmailImportTime(`${pad(next.getHours())}:${pad(next.getMinutes())}`);
      }
      toast.success('Email added on the date you chose.');
      stopIntakeBecauseEmployeeInteracted();
      window.setTimeout(() => {
        document
          .querySelector(`[data-interaction-id="${CSS.escape(String(placedId))}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    } catch (error) {
      console.error('Email file import failed:', error);
      toast.error(error instanceof Error ? error.message : 'Could not save that email.');
    } finally {
      setSavingEmailImport(false);
    }
  };

  const handleNewContactChange = (field: string, value: any) => {
    setNewContact((prev) => ({ ...prev, [field]: value }));
  };

  const handleSaveContact = async () => {
    if (!client) return;

    // Ensure we have the current user's full name and employee_id
    let userFullName = currentUserFullName;
    let employeeId: number | null = null;
    if (!userFullName || !employeeId) {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user?.id) {
          const { data: userData } = await supabase
            .from('users')
            .select(`
              full_name,
              employee_id,
              tenants_employee!employee_id(
                display_name
              )
            `)
            .eq('auth_id', user.id)
            .single();
          if (userData) {
            // Use display_name from tenants_employee if available, otherwise full_name
            const employee = Array.isArray(userData.tenants_employee) ? userData.tenants_employee[0] : userData.tenants_employee;
            userFullName = employee?.display_name || userData.full_name;
            employeeId = userData.employee_id;
          }
        }
      } catch (error) {
        console.error('Error fetching user info:', error);
      }
    }

    const now = new Date();
    
    // Determine recipient name based on direction (same logic as in fetchInteractions)
    let employeeDisplay = '';
    let recipientName = '';
    
    if (newContact.direction === 'out') {
      // We contacted client - employee is sender
      employeeDisplay = userFullName || 'You';
      recipientName = newContact.contact_name || client.name;
    } else {
      // Client contacted us - client/contact is sender
      employeeDisplay = newContact.contact_name || client.name;
      recipientName = userFullName || 'You';
    }
    
    // Normalize method: convert 'call_log' to 'call' for consistency
    const normalizedMethod = newContact.method === 'call_log' ? 'call' : newContact.method;
    
    const pendingLegacyId = `legacy_pending_${now.getTime()}`;
    const newInteraction: Interaction = {
      id: isLegacyLead ? pendingLegacyId : generateManualInteractionId(),
      date: newContact.date || now.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' }),
      time: newContact.time || now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      raw_date: now.toISOString(),
      employee: employeeDisplay,
      direction: newContact.direction as 'in' | 'out',
      kind: normalizedMethod, // Use normalized method (call_log -> call)
      length: newContact.length ? `${newContact.length}m` : '',
      content: newContact.content,
      observation: newContact.observation,
      editable: true,
      contact_id: newContact.contact_id,
      contact_name: newContact.contact_name,
      recipient_name: recipientName, // Set recipient_name immediately for proper "From:" and "To:" display
    };

    // --- Optimistic Update ---
    const previousInteractions = [...interactions];
    const newInteractions = sortInteractionsByDate([newInteraction, ...interactions]);
    setInteractions(newInteractions);
    closeContactDrawer();
    // --- End Optimistic Update ---

    try {
      // Check if this is a legacy lead
      if (isLegacyLead) {
        const legacyId = client.id.toString().replace('legacy_', '');
        const numericLegacyId = parseInt(legacyId, 10);

        if (isNaN(numericLegacyId)) {
          throw new Error(`Invalid legacy lead ID: ${legacyId}`);
        }

        const minutes = newContact.length
          ? parseInt(newContact.length.replace(/[^0-9]/g, ''), 10) || null
          : null;

        const { dbId, row } = await insertLegacyLeadInteraction({
          leadId: numericLegacyId,
          uiKind: normalizedMethod,
          direction: newContact.direction as 'in' | 'out',
          date: newContact.date,
          time: newContact.time,
          content: newContact.content,
          observation: newContact.observation,
          lengthMinutes: minutes,
          employeeId,
          leadsContactId: newContact.contact_id ?? null,
        });

        const timelineId = legacyInteractionTimelineId(dbId);
        const uiKind = mapLegacyDbKindToUiKind(
          String(row.kind ?? ''),
          row.description as string | null,
        );

        setInteractions((prev) =>
          prev
            .map((item) =>
              item.id === pendingLegacyId
                ? {
                    ...item,
                    id: timelineId,
                    kind: uiKind,
                    observation: stripLegacyDescriptionPrefix(row.description as string | null),
                  }
                : item,
            )
            .sort((a, b) => interactionTimestampMs(b) - interactionTimestampMs(a)),
        );

        interactionsDevLog('✅ Legacy interaction saved successfully:', {
          id: timelineId,
          dbId,
          lead_id: numericLegacyId,
          method: normalizedMethod,
        });
      } else {
        const { renderedContent, renderedContentFallback, ...interactionPayload } = newInteraction as any;
        const updatedInteractions = await insertLeadManualInteraction(client.id, interactionPayload);

        interactionsDevLog('💾 [InteractionsTab] Saved new manual interaction:', {
          newInteractionId: newInteraction.id,
          totalStored: updatedInteractions.length,
          storedIds: updatedInteractions.map((i) => i.id),
        });
        // Stage evaluation is handled automatically by database triggers
      }
      
      // Only show success toast if we actually saved
      // For legacy leads, insertData is verified above (throws if empty)
      // For new leads, updateError is checked and throws if failed
      // NOTE: Manual email interactions are saved to leads_leadinteractions (legacy) or manual_interactions (new)
      // They should NOT be saved to the emails table - only real synced emails from Outlook go there
      toast.success('Interaction saved!');
      stopIntakeBecauseEmployeeInteracted();

      // Keep parent interactionsCache in sync so remounting the tab does not hydrate from stale cache
      // (sessionStorage already updates via persist effect; new-lead path often skips fetchInteractions).
      if (onInteractionsCacheUpdate && client?.id) {
        const timeline =
          interactionsRef.current.length > 0 ? [...interactionsRef.current] : [...newInteractions];
        onInteractionsCacheUpdate({
          leadId: client.id,
          interactions: timeline,
          emails,
          count: timeline.length,
          fetchedAt: new Date().toISOString(),
        });
      }
      
      // CRITICAL: For new leads, delay the refresh to ensure database write is complete
      // Also, preserve the optimistic update by checking if the new interaction is already in state
      if (!isLegacyLead) {
        // For new leads, wait a bit for the database write to complete, then refresh
        // But don't overwrite if we already have the new interaction in our optimistic update
        setTimeout(async () => {
          try {
            // Verify the save by fetching from database
            const { data: verifyData, error: verifyError } = await supabase
              .from('leads')
              .select('manual_interactions')
              .eq('id', client.id)
              .single();
            
            if (verifyError) {
              console.error('Error verifying save during refresh:', verifyError);
              return;
            }
            
            const normNewId = normalizeManualInteractionId(newInteraction.id);
            const mergedManuals = await fetchLeadManualInteractionsMerged(
              client.id,
              verifyData?.manual_interactions,
            );
            const savedInteraction = mergedManuals.find(
              (i) => normalizeManualInteractionId(i.id) === normNewId,
            );

            if (savedInteraction) {
              interactionsDevLog('✅ [InteractionsTab] New interaction confirmed in DB, refreshing interactions');
              const hasInteraction = interactionsRef.current.some(
                (i) => normalizeManualInteractionId(i.id) === normNewId,
              );
              
              if (!hasInteraction) {
                // If somehow we don't have it, refresh
                await fetchInteractions({ bypassCache: true });
              } else {
                // We already have it from optimistic update, just refresh client data for other fields
                if (onClientUpdate) {
                  await onClientUpdate();
                }
              }
            } else {
              console.error('❌ [InteractionsTab] New interaction NOT found in DB after save, keeping optimistic update');
              // Keep the optimistic update, but still refresh client data
              if (onClientUpdate) {
                await onClientUpdate();
              }
            }
          } catch (refreshError) {
            console.error('Error during delayed refresh:', refreshError);
            // On error, keep the optimistic update
          }
        }, 300); // 300ms delay to ensure database write is complete
      } else {
        // For legacy leads, refresh immediately
        if (onClientUpdate) {
          await onClientUpdate();
        }
        await fetchInteractions({ bypassCache: true });
      }

    } catch (error) {
      toast.error('Save failed. Reverting changes.');
      setInteractions(previousInteractions); // Revert on failure
      console.error('❌ Error saving interaction:', error);
    }
  };

  // Combine emails and WhatsApp messages for AI summary
  const aiSummaryMessages = [
    // Emails
    ...emails.map(email => ({
      type: 'email',
      direction: email.direction === 'outgoing' ? 'out' : 'in',
      from: email.from,
      to: email.to,
      date: email.date,
      content: email.bodyPreview,
      subject: email.subject,
    })),
    // WhatsApp messages
    ...whatsAppMessages.map(msg => ({
      type: 'whatsapp',
      direction: msg.direction === 'out' ? 'out' : 'in',
      from: msg.sender_name || 'You',
      to: client.name,
      date: msg.date,
      content: msg.content,
    })),
  ].sort((a, b) => {
    // Sort by date descending (emails have full date, WhatsApp only time)
    const aDate = new Date(a.date);
    const bDate = new Date(b.date);
    return bDate.getTime() - aDate.getTime();
  });

  useEffect(() => {
    // Set default font size and family for new content
    const quillEditor = document.querySelector('.ql-editor');
    if (quillEditor) {
      (quillEditor as HTMLElement).style.fontSize = '16px';
      (quillEditor as HTMLElement).style.fontFamily = 'system-ui, Arial, sans-serif';
      (quillEditor as HTMLElement).style.lineHeight = '1.7';
      (quillEditor as HTMLElement).style.padding = '18px 16px';
    }
  }, []);

  useEffect(() => {
    if (isWhatsAppOpen) {
      interactionsDevLog('WhatsApp client.id:', client.id);
      interactionsDevLog('WhatsApp messages:', whatsAppMessages);
    }
  }, [isWhatsAppOpen, client.id]); // Removed whatsAppMessages dependency

  // Effect: when WhatsApp modal opens and activeWhatsAppId is set, scroll to and highlight the message.
  // Messages load async and the modal auto-scrolls to bottom (at 100/300/500ms), so poll until the
  // target element exists, then jump to it after the auto-scroll settles.
  React.useEffect(() => {
    if (!isWhatsAppOpen || !activeWhatsAppId) return;

    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 40; // ~6s at 150ms intervals
    let highlightTimeout: ReturnType<typeof setTimeout> | undefined;

    const tryScroll = () => {
      if (cancelled) return;
      attempts += 1;
      const el = document.querySelector(
        `[data-whatsapp-id="${CSS.escape(String(activeWhatsAppId))}"]`
      ) as HTMLElement | null;

      if (el) {
        // Wait past the modal's last auto-scroll-to-bottom (fires up to ~500ms after open)
        highlightTimeout = setTimeout(() => {
          if (cancelled) return;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const bubble = (el.firstChild as HTMLElement) || el;
          bubble.classList?.add('ring-2', 'ring-primary', 'rounded-lg');
          setTimeout(
            () => bubble.classList?.remove('ring-2', 'ring-primary', 'rounded-lg'),
            1600
          );
        }, 250);
        return;
      }

      if (attempts < maxAttempts) {
        setTimeout(tryScroll, 150);
      }
    };

    const initial = setTimeout(tryScroll, 350);

    return () => {
      cancelled = true;
      clearTimeout(initial);
      if (highlightTimeout) clearTimeout(highlightTimeout);
    };
  }, [isWhatsAppOpen, activeWhatsAppId]);

  // Fetch employees for autocomplete when compose modal opens
  useEffect(() => {
    const fetchComposeEmployees = async () => {
      try {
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
        
        setComposeEmployees(uniqueEmployees);
      } catch (error) {
        console.error('Error fetching employees:', error);
      }
    };

    if (showCompose) {
      fetchComposeEmployees();
      setComposeSideFilter('all');
      setComposeSideSearch('');
    }
  }, [showCompose]);

  useEffect(() => {
    if (!isEmailModalOpen) return;
    
    // Use selected contact's email if available, otherwise fall back to client email
    const emailToUse = selectedContactForEmail?.contact.email || client.email;
    const initialRecipients = normaliseAddressList(emailToUse);
    setComposeToRecipients(initialRecipients.length > 0 ? initialRecipients : []);
    setComposeCcRecipients([]);
    setComposeToInput('');
    setComposeCcInput('');
    setComposeRecipientError(null);
    setShowComposeLinkForm(false);
    setComposeLinkLabel('');
    setComposeLinkUrl('');
    setSelectedComposeTemplateId(null);
    setComposeTemplateSearch('');
    setComposeTemplateLanguageFilter(null);
    setComposeTemplatePlacementFilter(null);
  }, [isEmailModalOpen, client.email, selectedContactForEmail]);

  useEffect(() => {
    if (!isEmailModalOpen) return;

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

        setComposeTemplates(parsed);
      } catch (error) {
        console.error('Failed to load email templates:', error);
        if (isMounted) {
          setComposeTemplates([]);
        }
      }
    };

    loadTemplates();
    return () => {
      isMounted = false;
    };
  }, [isEmailModalOpen]);

  useEffect(() => {
    if (!composeTemplateDropdownOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (composeTemplateDropdownRef.current?.contains(target)) return;
      if (composeMoreMenuButtonRef.current?.contains(target)) return;
      setComposeTemplateDropdownOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [composeTemplateDropdownOpen]);

  return (
    <div
      className="relative px-1 py-2 md:p-3 lg:p-4 flex flex-col xl:flex-row gap-6 md:gap-8 lg:gap-12 items-start min-h-screen w-full"
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        emailDropDepthRef.current += 1;
        setEmailDropActive(true);
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        emailDropDepthRef.current = Math.max(0, emailDropDepthRef.current - 1);
        if (emailDropDepthRef.current === 0) setEmailDropActive(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        emailDropDepthRef.current = 0;
        setEmailDropActive(false);
        const files = Array.from(event.dataTransfer?.files || []);
        if (files.length > 0) void importEmailFiles(files);
      }}
    >
      {emailDropActive ? (
        <div className="pointer-events-none absolute inset-0 z-[80] flex items-center justify-center rounded-2xl border-2 border-dashed border-[#4218CC] bg-[#4218CC]/10">
          <div className="rounded-2xl bg-white px-6 py-4 text-center shadow-lg">
            <p className="text-base font-semibold text-[#4218CC]">Drop the email file</p>
            <p className="mt-1 text-sm text-slate-500">Outlook .msg or .eml — it is added on the right date</p>
          </div>
        </div>
      ) : null}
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
      `}</style>
      <div className="relative w-full flex-1 min-w-0">
        {/* Hold the timeline until emails are merged — avoids a ~1s reorder after enter */}
        {interactionsLoading || timelineAwaitingEmails ? (
          <div className="flex items-center justify-center py-12">
            <div className="loading loading-spinner loading-lg text-primary"></div>
            <span className="ml-3 text-lg">Loading interactions...</span>
          </div>
        ) : (
          <>
            <ClientTabPageHeader
              className="mb-3 md:mb-4"
              icon={ChatBubbleLeftRightIcon}
              title="Interactions"
              actions={
                <div className="flex w-full flex-wrap items-center justify-end gap-2">
                  <div className="dropdown dropdown-end lg:hidden">
                  <button
                    type="button"
                    tabIndex={0}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm"
                    aria-label="Sort, attachments, and flagged"
                  >
                    <EllipsisHorizontalIcon className="h-5 w-5" />
                  </button>
                  <ul
                    tabIndex={0}
                    className="dropdown-content menu z-40 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg"
                  >
                    <li>
                      <button
                        type="button"
                        className="gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-800"
                        onClick={(event) => {
                          event.preventDefault();
                          setMobileHeaderToolsSortOpen((open) => !open);
                        }}
                      >
                        <ArrowDownIcon className="h-5 w-5 shrink-0" />
                        Sort
                        <span className="ml-auto text-xs font-normal text-slate-500">
                          {TIMELINE_SORT_OPTIONS.find((option) => option.value === timelineSortMode)?.label ||
                            'Newest'}
                        </span>
                        <ChevronDownIcon
                          className={`h-4 w-4 shrink-0 transition-transform ${mobileHeaderToolsSortOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </li>
                    {mobileHeaderToolsSortOpen
                      ? TIMELINE_SORT_OPTIONS.map((option) => {
                          const selected = timelineSortMode === option.value;
                          return (
                            <li key={option.value}>
                              <button
                                type="button"
                                className={`gap-2 rounded-xl px-3 py-2 text-sm ${
                                  selected ? 'font-semibold text-[#4218CC]' : 'text-slate-700'
                                }`}
                                onClick={(event) => {
                                  setTimelineSortMode(option.value);
                                  setMobileHeaderToolsSortOpen(false);
                                  (
                                    event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null
                                  )?.blur();
                                }}
                              >
                                <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                                  {selected ? <CheckIcon className="h-4 w-4" /> : null}
                                </span>
                                {option.label}
                              </button>
                            </li>
                          );
                        })
                      : null}
                    <li>
                      <button
                        type="button"
                        className="gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-800"
                        disabled={interactionsLoading}
                        onClick={(event) => {
                          setAttachmentsModalOpen(true);
                          (
                            event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null
                          )?.blur();
                        }}
                      >
                        <PaperClipIcon className="h-5 w-5 shrink-0" />
                        Attachments
                        {totalLeadEmailAttachmentCount > 0 ? (
                          <span className="ml-auto flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-slate-700 px-1 text-[11px] font-bold text-white">
                            {totalLeadEmailAttachmentCount > 99 ? '99+' : totalLeadEmailAttachmentCount}
                          </span>
                        ) : null}
                      </button>
                    </li>
                    <li>
                      <button
                        type="button"
                        className="gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-amber-800"
                        disabled={!publicUserId || interactionsLoading}
                        onClick={(event) => {
                          setFlaggedItemsModalOpen(true);
                          (
                            event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null
                          )?.blur();
                        }}
                      >
                        <FlagIcon className="h-5 w-5 shrink-0" />
                        Flagged
                        {totalFlaggedCountWithRmq > 0 ? (
                          <span className="ml-auto flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-white">
                            {totalFlaggedCountWithRmq > 99 ? '99+' : totalFlaggedCountWithRmq}
                          </span>
                        ) : null}
                      </button>
                    </li>
                  </ul>
                  </div>
                  <div className="relative hidden min-w-[10rem] w-44 sm:w-56 md:block">
                    <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5">
                      <MagnifyingGlassIcon className="h-4 w-4 text-slate-400" />
                    </div>
                    <input
                      type="search"
                      value={timelineSearchQuery}
                      onChange={(event) => setTimelineSearchQuery(event.target.value)}
                      placeholder="Search…"
                      aria-label="Search interactions"
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-8 text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#4218CC]/30 dark:border-base-300 dark:bg-base-100 dark:text-base-content"
                    />
                    {timelineSearchQuery ? (
                      <button
                        type="button"
                        onClick={() => setTimelineSearchQuery('')}
                        className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-slate-400 hover:text-slate-600"
                        aria-label="Clear search"
                      >
                        <XMarkIcon className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                  <div className="hidden items-center gap-0.5 rounded-xl bg-slate-50 p-1 dark:bg-base-200 md:flex">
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
                        onClick={() => setTimelineDirectionFilter(key)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                          timelineDirectionFilter === key
                            ? 'bg-white text-slate-900 shadow-sm dark:bg-base-100 dark:text-base-content'
                            : 'bg-transparent text-slate-600 hover:text-slate-800 dark:text-base-content/60 dark:hover:text-base-content'
                        }`}
                        title={
                          key === 'incoming'
                            ? 'Show incoming interactions'
                            : key === 'outgoing'
                              ? 'Show sent interactions'
                              : 'Show all interactions'
                        }
                      >
                        <Icon className="h-5 w-5 shrink-0" />
                        <span className="hidden sm:inline">{label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="relative max-lg:!hidden lg:block" ref={timelineSortMenuRef}>
                    <button
                      type="button"
                      onClick={() => setTimelineSortMenuOpen((open) => !open)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900 dark:bg-base-200 dark:text-base-content/70 dark:hover:bg-base-300 dark:hover:text-base-content ${
                        timelineSortMode !== 'newest' ? 'text-[#4218CC] hover:text-[#4218CC]' : ''
                      }`}
                      aria-haspopup="menu"
                      aria-expanded={timelineSortMenuOpen}
                      title="Sort interactions"
                    >
                      {timelineSortMode === 'email' ? (
                        <EnvelopeIcon className="h-5 w-5" />
                      ) : timelineSortMode === 'whatsapp' ? (
                        <FaWhatsapp className="h-5 w-5" />
                      ) : timelineSortMode === 'call' ? (
                        <PhoneIcon className="h-5 w-5" />
                      ) : timelineSortMode === 'sms' ? (
                        <DevicePhoneMobileIcon className="h-5 w-5" />
                      ) : timelineSortMode === 'office' ? (
                        <BuildingOffice2Icon className="h-5 w-5" />
                      ) : timelineSortMode === 'oldest' ? (
                        <ArrowUpIcon className="h-5 w-5" />
                      ) : (
                        <ArrowDownIcon className="h-5 w-5" />
                      )}
                      <span className="hidden sm:inline">
                        {TIMELINE_SORT_OPTIONS.find((option) => option.value === timelineSortMode)?.label ||
                          'Newest'}
                      </span>
                      <ChevronDownIcon className="h-4 w-4" />
                    </button>
                    {timelineSortMenuOpen ? (
                      <div
                        role="menu"
                        className="absolute right-0 top-full z-40 mt-1.5 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-base-300 dark:bg-base-100"
                      >
                        {TIMELINE_SORT_OPTIONS.map((option) => {
                          const selected = timelineSortMode === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="menuitemradio"
                              aria-checked={selected}
                              onClick={() => {
                                setTimelineSortMode(option.value);
                                setTimelineSortMenuOpen(false);
                              }}
                              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition ${
                                selected
                                  ? 'bg-[#4218CC]/10 font-semibold text-[#4218CC]'
                                  : 'text-slate-700 hover:bg-slate-50 dark:text-base-content dark:hover:bg-base-200'
                              }`}
                            >
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                                {selected ? <CheckIcon className="h-4 w-4 text-[#4218CC]" /> : null}
                              </span>
                              {option.label}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="relative hidden h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900 disabled:opacity-40 dark:bg-base-200 dark:text-base-content/70 dark:hover:bg-base-300 dark:hover:text-base-content max-lg:!hidden lg:inline-flex"
                    onClick={() => setAttachmentsModalOpen(true)}
                    disabled={interactionsLoading}
                    title="View email attachments on this lead"
                  >
                    <PaperClipIcon className="w-5 h-5" />
                    <span className="hidden sm:inline">Attachments</span>
                    {totalLeadEmailAttachmentCount > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-slate-700 px-1 text-[11px] font-bold text-white">
                        {totalLeadEmailAttachmentCount > 99 ? '99+' : totalLeadEmailAttachmentCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="relative hidden h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 text-sm font-medium text-amber-800 transition hover:bg-slate-200 disabled:opacity-40 dark:bg-base-200 dark:text-amber-200 dark:hover:bg-base-300 max-lg:!hidden lg:inline-flex"
                    onClick={() => setFlaggedItemsModalOpen(true)}
                    disabled={!publicUserId || interactionsLoading}
                    title={publicUserId ? 'View flagged items on this lead (all users)' : 'Sign in to use flags'}
                  >
                    <FlagIcon className="w-5 h-5" />
                    <span className="hidden sm:inline">Flagged</span>
                    {totalFlaggedCountWithRmq > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-white">
                        {totalFlaggedCountWithRmq > 99 ? '99+' : totalFlaggedCountWithRmq}
                      </span>
                    )}
                  </button>
                </div>
              }
            />
            <div className="dropdown mb-3 lg:hidden">
              <label tabIndex={0} className="btn btn-outline btn-primary flex w-fit cursor-pointer items-center gap-2">
                <UserIcon className="h-5 w-5" /> Contact Client <ChevronDownIcon className="ml-1 h-4 w-4" />
              </label>
              <ul tabIndex={0} className="dropdown-content menu z-[100] mt-2 w-52 rounded-box bg-base-100 p-2 shadow">
                <li>
                  <button className="flex items-center gap-2" onClick={() => setShowContactSelectorForEmail(true)}>
                    <EnvelopeIcon className="h-5 w-5" /> Email
                  </button>
                </li>
                <li>
                  <button className="flex items-center gap-2" onClick={() => setShowContactSelector(true)}>
                    <FaWhatsapp className="h-5 w-5" /> WhatsApp
                  </button>
                </li>
                <li>
                  <button className="flex items-center gap-2" onClick={openContactDrawer}>
                    <ChatBubbleLeftRightIcon className="h-5 w-5" /> Contact
                  </button>
                </li>
              </ul>
            </div>
            <div className="mb-4 flex w-full items-center gap-2 md:hidden">
              <div className="relative min-w-0 flex-1">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5">
                  <MagnifyingGlassIcon className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="search"
                  value={timelineSearchQuery}
                  onChange={(event) => setTimelineSearchQuery(event.target.value)}
                  placeholder="Search…"
                  aria-label="Search interactions"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-8 text-left text-sm text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#4218CC]/30 dark:border-base-300 dark:bg-base-100 dark:text-base-content"
                />
                {timelineSearchQuery ? (
                  <button
                    type="button"
                    onClick={() => setTimelineSearchQuery('')}
                    className="absolute inset-y-0 right-0 flex items-center pr-2.5 text-slate-400 hover:text-slate-600"
                    aria-label="Clear search"
                  >
                    <XMarkIcon className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <div className="relative shrink-0" ref={timelineDirectionMenuRef}>
                <button
                  type="button"
                  onClick={() => setTimelineDirectionMenuOpen((open) => !open)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 text-sm font-medium text-slate-700"
                  aria-haspopup="menu"
                  aria-expanded={timelineDirectionMenuOpen}
                  title="Filter inbox and sent"
                >
                  {timelineDirectionFilter === 'incoming' ? (
                    <InboxIcon className="h-5 w-5" />
                  ) : timelineDirectionFilter === 'outgoing' ? (
                    <PaperAirplaneIcon className="h-5 w-5" />
                  ) : (
                    <EnvelopeIcon className="h-5 w-5" />
                  )}
                  <ChevronDownIcon className="h-4 w-4" />
                </button>
                {timelineDirectionMenuOpen ? (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-40 mt-1.5 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    {(
                      [
                        ['all', 'All', EnvelopeIcon],
                        ['incoming', 'Inbox', InboxIcon],
                        ['outgoing', 'Sent', PaperAirplaneIcon],
                      ] as const
                    ).map(([key, label, Icon]) => {
                      const selected = timelineDirectionFilter === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            setTimelineDirectionFilter(key);
                            setTimelineDirectionMenuOpen(false);
                          }}
                          className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                            selected ? 'bg-[#4218CC]/10 font-semibold text-[#4218CC]' : 'text-slate-700'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
            <div
              ref={contactActionsRef}
              className="mb-6 hidden flex-wrap items-center gap-4 sm:gap-5 lg:mb-8 lg:flex"
            >
              <p className="text-sm font-medium text-black dark:text-base-content">
                How do you want to contact the client?
              </p>

              {/* Desktop: icon + title inside each badge */}
              <div className="hidden lg:flex items-center gap-3 sm:gap-4">
                <button
                  type="button"
                  className="group inline-flex items-center gap-2.5 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-blue-600 shadow-md transition-all hover:shadow-lg hover:-translate-y-0.5 focus:outline-none"
                  onClick={() => setShowContactSelectorForEmail(true)}
                >
                  <EnvelopeIcon className="w-6 h-6 shrink-0" />
                  Email
                </button>
                <button
                  type="button"
                  className="group inline-flex items-center gap-2.5 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-green-600 shadow-md transition-all hover:shadow-lg hover:-translate-y-0.5 focus:outline-none"
                  onClick={() => setShowContactSelector(true)}
                >
                  <FaWhatsapp className="w-6 h-6 shrink-0" />
                  WhatsApp
                </button>
                <button
                  type="button"
                  className="group inline-flex items-center gap-2.5 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-purple-600 shadow-md transition-all hover:shadow-lg hover:-translate-y-0.5 focus:outline-none"
                  onClick={openContactDrawer}
                >
                  <ChatBubbleLeftRightIcon className="w-6 h-6 shrink-0" />
                  Manual Entry
                </button>
              </div>
            </div>

            {showScrollTop ? (
              <button
                type="button"
                className={`group fixed right-6 z-[91] flex h-12 items-center justify-center gap-0 rounded-full bg-white px-3 text-sm font-semibold text-slate-700 shadow-lg ring-1 ring-black/5 transition-all hover:gap-2 hover:pr-4 hover:shadow-xl hover:-translate-y-0.5 focus:outline-none ${
                  showFloatingContactButtons ? 'bottom-6 lg:bottom-[16.5rem]' : 'bottom-6'
                }`}
                onClick={scrollInteractionsToTop}
                title="Back to top"
                aria-label="Back to top"
              >
                <ChevronUpIcon className="h-6 w-6 shrink-0" />
                <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-200 group-hover:max-w-[6.5rem] group-hover:opacity-100">
                  Top
                </span>
              </button>
            ) : null}
            {showFloatingContactButtons ? (
                <div className="fixed bottom-6 right-6 z-[90] hidden flex-col-reverse items-end gap-3 lg:flex">
                  <button
                    type="button"
                    className="group flex h-14 items-center justify-center gap-0 rounded-full bg-white px-3.5 text-sm font-semibold text-blue-600 shadow-lg ring-1 ring-black/5 transition-all hover:gap-2 hover:pr-4 hover:shadow-xl hover:-translate-y-0.5 focus:outline-none"
                    onClick={() => setShowContactSelectorForEmail(true)}
                    title="Email"
                    aria-label="Email"
                  >
                    <EnvelopeIcon className="w-6 h-6 shrink-0" />
                    <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-200 group-hover:max-w-[5rem] group-hover:opacity-100">
                      Email
                    </span>
                  </button>
                  <button
                    type="button"
                    className="group flex h-14 items-center justify-center gap-0 rounded-full bg-white px-3.5 text-sm font-semibold text-green-600 shadow-lg ring-1 ring-black/5 transition-all hover:gap-2 hover:pr-4 hover:shadow-xl hover:-translate-y-0.5 focus:outline-none"
                    onClick={() => setShowContactSelector(true)}
                    title="WhatsApp"
                    aria-label="WhatsApp"
                  >
                    <FaWhatsapp className="w-6 h-6 shrink-0" />
                    <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-200 group-hover:max-w-[6rem] group-hover:opacity-100">
                      WhatsApp
                    </span>
                  </button>
                  <button
                    type="button"
                    className="group flex h-14 items-center justify-center gap-0 rounded-full bg-white px-3.5 text-sm font-semibold text-purple-600 shadow-lg ring-1 ring-black/5 transition-all hover:gap-2 hover:pr-4 hover:shadow-xl hover:-translate-y-0.5 focus:outline-none"
                    onClick={openContactDrawer}
                    title="Manual Entry"
                    aria-label="Manual Entry"
                  >
                    <ChatBubbleLeftRightIcon className="w-6 h-6 shrink-0" />
                    <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-200 group-hover:max-w-[7rem] group-hover:opacity-100">
                      Manual Entry
                    </span>
                  </button>
                </div>
              ) : null}

            {/* Timeline container with improved spacing */}
            <div className="relative w-full max-sm:-mx-3 max-sm:w-[calc(100%+1.5rem)] sm:max-w-5xl">
              {/* Timeline line */}
              <div className="hidden sm:block absolute left-8 sm:left-12 md:left-16 top-0 bottom-0 w-0.5 bg-base-300" style={{ zIndex: 0 }} />
              
              <div className="space-y-8 md:space-y-10 lg:space-y-12">
              {sortedInteractions.length === 0 ? (
                <div className="rounded-2xl bg-white px-6 py-12 text-center shadow-sm">
                  <p className="text-sm font-medium text-slate-700">No interactions match this filter</p>
                  <p className="mt-1 text-xs text-slate-400">Try a different search, All, or another channel.</p>
                  <button
                    type="button"
                    className="mt-3 text-xs font-semibold text-[#4218CC] underline"
                    onClick={() => {
                      setTimelineSearchQuery('');
                      setTimelineDirectionFilter('all');
                      setTimelineSortMode('newest');
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
              renderedInteractions
                .map((row, idx) => {
                // Debug: Log first few WhatsApp messages being rendered
                if (row.kind === 'whatsapp' && idx < 3) {
                  interactionsDevLog(`🔍 Rendering WhatsApp message ${idx}:`, {
                    id: row.id,
                    kind: row.kind,
                    content: row.content?.substring(0, 50),
                    raw_date: row.raw_date,
                    employee: row.employee,
                    direction: row.direction
                  });
                }
                
                const ts = interactionTimestampMs(row);
                const dateObj = new Date(ts || Date.now()); 
                const day = dateObj.getDate().toString().padStart(2, '0');
                const month = dateObj.toLocaleString('en', { month: 'short' });
                const year = dateObj.getFullYear();
                const time = dateObj.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
              
              // Icon and styling (neutral cards — no coloured gradient outlines)
              let icon, iconBg, textGradient;
              const iconBgNeutral = 'bg-white shadow-md';
              const textNeutral = 'text-base-content';
              // Check if this is a call interaction (including manual calls and call_log for backwards compatibility)
              const isCall = row.kind === 'call' || row.kind === 'call_log' || (row.editable && (row.kind === 'call' || row.kind === 'call_log'));
              
              if (row.direction === 'out') {
                // Employee (Outgoing)
                if (row.kind === 'sms') {
                  icon = <ChatBubbleLeftRightIcon className="w-4 h-4 md:w-5 md:h-5 !text-purple-600 drop-shadow-sm" style={{color: '#9333ea'}} />;
                  iconBg = iconBgNeutral;
                } else if (isCall) {
                  // All calls use same color, show direction with icon (including manual calls)
                  const DirectionIcon = row.direction === 'out' ? ArrowUpIcon : ArrowDownIcon;
                  icon = (
                    <div className="flex items-center justify-center relative">
                      <PhoneIcon className="w-4 h-4 md:w-5 md:h-5 !text-blue-600 drop-shadow-sm" style={{color: '#2563eb'}} />
                      <DirectionIcon className="w-3 h-3 md:w-3.5 md:h-3.5 !text-blue-600 absolute -bottom-0.5 -right-0.5 bg-white rounded-full" style={{color: '#2563eb'}} />
                    </div>
                  );
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'whatsapp_manual') {
                  // Legacy WhatsApp interactions are manual interactions but still show WhatsApp icon
                  icon = <FaWhatsapp className="w-4 h-4 md:w-5 md:h-5 !text-green-600 drop-shadow-sm" style={{color: '#16a34a'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'whatsapp') {
                  icon = <FaWhatsapp className="w-4 h-4 md:w-5 md:h-5 !text-green-600 drop-shadow-sm" style={{color: '#16a34a'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'email_manual') {
                  // Legacy email interactions are manual interactions but still show email icon
                  icon = <EnvelopeIcon className="w-4 h-4 md:w-5 md:h-5 !text-blue-600 drop-shadow-sm" style={{color: '#2563eb'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'email') {
                  icon = <EnvelopeIcon className="w-4 h-4 md:w-5 md:h-5 !text-blue-600 drop-shadow-sm" style={{color: '#2563eb'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'office') {
                  icon = <UserIcon className="w-4 h-4 md:w-5 md:h-5 !text-orange-600 drop-shadow-sm" style={{color: '#ea580c'}} />;
                  iconBg = iconBgNeutral;
                } else {
                  icon = <UserIcon className="w-4 h-4 md:w-5 md:h-5 !text-gray-600 drop-shadow-sm" style={{color: '#4b5563'}} />;
                  iconBg = iconBgNeutral;
                }
                textGradient = textNeutral;
              } else {
                // Client (Ingoing)
                if (row.kind === 'sms') {
                  icon = <ChatBubbleLeftRightIcon className="w-4 h-4 md:w-5 md:h-5 !text-indigo-600 drop-shadow-sm" style={{color: '#4f46e5'}} />;
                  iconBg = iconBgNeutral;
                } else if (isCall) {
                  // All calls use same color, show direction with icon (inbound direction = 'in', including manual calls)
                  const DirectionIcon = ArrowDownIcon;
                  icon = (
                    <div className="flex items-center justify-center relative">
                      <PhoneIcon className="w-4 h-4 md:w-5 md:h-5 !text-blue-600 drop-shadow-sm" style={{color: '#2563eb'}} />
                      <DirectionIcon className="w-3 h-3 md:w-3.5 md:h-3.5 !text-blue-600 absolute -bottom-0.5 -right-0.5 bg-white rounded-full" style={{color: '#2563eb'}} />
                    </div>
                  );
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'whatsapp_manual') {
                  // Legacy WhatsApp interactions are manual interactions but still show WhatsApp icon
                  icon = <FaWhatsapp className="w-4 h-4 md:w-5 md:h-5 !text-green-600 drop-shadow-sm" style={{color: '#16a34a'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'whatsapp') {
                  icon = <FaWhatsapp className="w-4 h-4 md:w-5 md:h-5 !text-green-600 drop-shadow-sm" style={{color: '#16a34a'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'email_manual') {
                  // Legacy email interactions are manual interactions but still show email icon
                  icon = <EnvelopeIcon className="w-4 h-4 md:w-5 md:h-5 !text-cyan-600 drop-shadow-sm" style={{color: '#0891b2'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'email') {
                  icon = <EnvelopeIcon className="w-4 h-4 md:w-5 md:h-5 !text-cyan-600 drop-shadow-sm" style={{color: '#0891b2'}} />;
                  iconBg = iconBgNeutral;
                } else if (row.kind === 'office') {
                  icon = <UserIcon className="w-4 h-4 md:w-5 md:h-5 !text-amber-600 drop-shadow-sm" style={{color: '#d97706'}} />;
                  iconBg = iconBgNeutral;
                } else {
                  icon = <UserIcon className="w-4 h-4 md:w-5 md:h-5 !text-slate-600 drop-shadow-sm" style={{color: '#475569'}} />;
                  iconBg = iconBgNeutral;
                }
                textGradient = textNeutral;
              }
              
              const whatsAppFeedback = row.kind === 'whatsapp'
                ? parseWhatsAppClientFeedback({
                  message_type: row.message_type,
                  content: row.content,
                })
                : null;
              const whatsAppLine = row.kind === 'whatsapp'
                ? whatsAppLineForMessage(
                  resolveWhatsAppLineIdForMessage(row as any, threadWabaId),
                  whatsAppLines,
                )
                : null;
              const lineEmployeeName = whatsAppLineEmployeeName(whatsAppLine, allEmployees);
              const genericWhatsAppSender = isGenericWhatsAppBusinessSender(row.employee);
              const displayEmployee = genericWhatsAppSender && lineEmployeeName
                ? lineEmployeeName
                : (row.employee || 'Unknown');
              const showWabaBadge = Boolean(
                row.kind === 'whatsapp'
                && row.direction === 'out'
                && isWabaWhatsAppLine(whatsAppLine),
              );

              // Get employee photo if available
              // For calls: from employee_data (JOIN result)
              // For other interactions: look up by employee name from employeePhotoMap
              // For manual interactions where client contacted us: don't look up photo (client won't be in employee map)
              let employeePhoto: string | null = null;
              const employeeData = (row as any).employee_data;
              const isManualInteraction = row.editable;
              const isClientSender = isManualInteraction && row.direction === 'in';
              
              if (employeeData) {
                // Calls have employee_data from JOIN
                employeePhoto = Array.isArray(employeeData) ? employeeData[0]?.photo_url : employeeData?.photo_url;
              } else if (!isClientSender && displayEmployee) {
                employeePhoto =
                  lookupEmployeePhotoFromMap(
                    employeePhotoMap,
                    displayEmployee,
                    (row as any).sender_email,
                  ) ||
                  employeePhotoMap.get(displayEmployee) ||
                  null;
              }
              // If isClientSender is true, leave employeePhoto as null (will show initials only)
              
              // Initials - handle case where employee name might be missing or short
              const employeeNameForInitials = displayEmployee || 'Unknown';
              const initials = employeeNameForInitials.split(' ').map(n => n[0]).join('').toUpperCase() || '?';

              const useClientInitialsColors = row.direction === 'in' && !employeePhoto;
              const avatarBg = useClientInitialsColors
                ? getClientInitialsAvatarBg(employeeNameForInitials)
                : 'bg-slate-600 text-white';
              const isSentByUs = row.direction === 'out';
              
              // Debug: Log employee name for calls to verify it's correct
              if (row.kind === 'call' && idx < 3) {
                interactionsDevLog(`🔍 Rendering call ${(row as any).call_log?.id}: employee="${row.employee}", initials="${initials}", photo="${employeePhoto}"`);
              }
              
              // Debug: Log if employee name seems wrong
              if (row.kind === 'call' && (!row.employee || row.employee === 'Unknown' || row.employee.length <= 2)) {
                interactionsDevWarn(`⚠️ Call ${(row as any).call_log?.id} has suspicious employee name: "${row.employee}"`);
              }

              const flagTarget = interactionRowToConversationFlag(row, isLegacyLead);
              const flagKey = flagTarget ? conversationFlagKey(flagTarget) : null;
              const isFlagged = flagKey ? conversationFlagMeta.has(flagKey) : false;
              
              return (
                <div
                  key={row.id}
                  ref={idx === lastEmailIdx ? lastEmailRef : null}
                  data-interaction-id={String(row.id)}
                  className="relative pl-0 pr-0 sm:pl-20 sm:pr-0 md:pl-24 cursor-pointer group"
                  data-interaction-flag-key={flagTarget ? encodeURIComponent(conversationFlagKey(flagTarget)) : undefined}
                  onClick={() => handleInteractionClick(row, idx)}
                >
                  {/* Timeline dot and icon, large, left-aligned (desktop only) */}
                  <div className="hidden sm:block absolute -left-6 sm:-left-8 md:-left-10 top-0" style={{ zIndex: 2 }}>
                    <div className={`w-10 h-10 sm:w-12 sm:h-12 md:w-14 md:h-14 rounded-full flex items-center justify-center shadow-xl ring-4 ring-white ${iconBg}`}>
                      {React.cloneElement(icon, { className: 'w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8' })}
                    </div>
                  </div>
                  
                  {/* Main content container with better spacing */}
                  <div className="flex flex-col lg:flex-row lg:items-start gap-4 lg:gap-6">
                    {/* Timestamp and metadata */}
                    <div className="flex-shrink-0 lg:w-32 flex items-center justify-between gap-2 sm:block">
                      <div>
                        <div className="text-sm md:text-base font-semibold text-gray-700 mb-1">{day} {month} {year}</div>
                        <div className="text-xs md:text-sm text-gray-500">{time}</div>
                        {row.length && row.length !== 'm' && (
                          <div className="text-xs text-gray-400 mt-1">{row.length}</div>
                        )}
                      </div>
                      {/* Mobile: message type icon aligned with the date */}
                      <div className="sm:hidden flex-shrink-0">
                        <div className={`flex h-9 w-9 items-center justify-center rounded-full ring-2 ring-white shadow-md ${iconBg}`}>
                          {React.cloneElement(icon, { className: 'w-5 h-5' })}
                        </div>
                      </div>
                    </div>
                    
                    {/* Main content card */}
                    <InteractionTranslateProvider
                      kind={row.kind === 'email' ? 'email' : 'whatsapp'}
                      id={String(row.id)}
                      text={String(row.renderedContent || row.renderedContentFallback || row.content || '')}
                      subject={row.kind === 'email' ? row.subject : null}
                    >
                    <InteractionTranslateCardShell>
                      {(row.kind === 'whatsapp' || row.kind === 'email') && (row.content || whatsAppFeedback) ? (
                        <InteractionTranslateFloatingButton />
                      ) : null}
                      <div className="relative rounded-2xl border border-base-200 bg-white p-4 shadow-md transition-all duration-300 hover:shadow-lg group-hover:scale-[1.01] sm:p-5 md:p-6">
                          <div
                            className="absolute right-2 top-2 z-20 flex items-center gap-1 sm:right-3 sm:top-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div
                              className={`flex h-8 w-8 items-center justify-center rounded-full shadow-sm sm:h-9 sm:w-9 ${
                                isSentByUs
                                  ? 'bg-blue-100 text-blue-600'
                                  : 'bg-emerald-100 text-emerald-600'
                              }`}
                              title={isSentByUs ? 'Sent by us' : 'Received from client'}
                              aria-label={isSentByUs ? 'Sent by us' : 'Received from client'}
                            >
                              {isSentByUs ? (
                                <ArrowUpIcon className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={2.5} />
                              ) : (
                                <ArrowDownIcon className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={2.5} />
                              )}
                            </div>
                            {isRowPinned(row) ? (
                              <span
                                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-sky-50 text-sky-600 sm:h-9 sm:w-9"
                                title="Saved on this lead"
                                aria-label="Saved on this lead"
                              >
                                <BookmarkIconSolid className="h-4 w-4 sm:h-5 sm:w-5" />
                              </span>
                            ) : null}
                            {row.kind === 'email' && !row.editable && (
                              <EmailMessageActionsDropdown
                                onReply={() =>
                                  openComposeForEmailMessage(
                                    interactionRowToComposeMessage(row),
                                    'reply',
                                  )
                                }
                                onForward={() =>
                                  openComposeForEmailMessage(
                                    interactionRowToComposeMessage(row),
                                    'forward',
                                  )
                                }
                                onComment={() => setTimelineCommentComposerEmailId(String(row.id))}
                                onDelete={() =>
                                  void deleteEmailMessage(interactionRowToComposeMessage(row))
                                }
                                onSave={() => void togglePinnedInteraction(row)}
                                isSaved={isRowPinned(row)}
                              />
                            )}
                            {row.kind === 'whatsapp' && !row.editable && (
                              <WhatsAppMessageActionsDropdown
                                onSave={() => void togglePinnedInteraction(row)}
                                isSaved={isRowPinned(row)}
                              />
                            )}
                          </div>
                          {/* Header section with employee info and status */}
                          <div className="mb-4 flex flex-col gap-3 pr-24 sm:flex-row sm:items-center sm:pr-32">
                            <div className="flex items-center gap-3">
                              <EmployeeAvatar photo={employeePhoto} name={displayEmployee} initials={initials} avatarBg={avatarBg} />
                              <div className="flex flex-col gap-0">
                                <div className={`flex min-w-0 items-center gap-2 font-semibold leading-tight text-base sm:text-base md:text-lg ${textGradient}`}>
                                  <span className="min-w-0 truncate">{displayEmployee}</span>
                                  {showWabaBadge ? (
                                    <span
                                      className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
                                      title={whatsAppLine?.display || undefined}
                                    >
                                      WABA
                                    </span>
                                  ) : null}
                                </div>
                                {/* Show recipient for call and manual interactions (excluding email/whatsapp which have their own logic) */}
                                {(row.kind === 'call' || row.kind === 'call_log' || row.kind === 'sms' || (row.editable && row.kind !== 'email' && row.kind !== 'whatsapp')) && (() => {
                                  // For call logs from database, get from call_log
                                  if (row.kind === 'call' || row.kind === 'call_log') {
                                    // Use the stored recipient_name from the interaction object (set during processing)
                                    const recipientName = (row as any).recipient_name;
                                    
                                    // Only show if we have a recipient name to display
                                    if (!recipientName) return null;
                                    
                                    return (
                                      <div className="text-sm sm:text-xs text-gray-500 flex flex-col gap-0.5">
                                        <div className="flex items-center gap-1">
                                          <span>To:</span>
                                          <span className="font-medium text-gray-700">{recipientName}</span>
                                        </div>
                                      </div>
                                    );
                                  }
                                  
                                  // For SMS and other manual interactions (excluding email/whatsapp), get from recipient_name
                                  // Note: For legacy leads, SMS might be saved as 'note' kind, so we check editable as well
                                  if (row.kind === 'sms' || (row.editable && row.kind !== 'email' && row.kind !== 'whatsapp' && row.kind !== 'call')) {
                                    const recipientName = (row as any).recipient_name;
                                    if (!recipientName) return null;
                                    
                                    return (
                                      <div className="text-sm sm:text-xs text-gray-500 flex flex-col gap-0.5">
                                        <div className="flex items-center gap-1">
                                          <span>To:</span>
                                          <span className="font-medium text-gray-700">{recipientName}</span>
                                        </div>
                                      </div>
                                    );
                                  }
                                  
                                  return null;
                                })()}
                                {/* Show recipient for email and WhatsApp interactions */}
                                {/* CRITICAL: If outgoing (employee to client), show client/contact name */}
                                {/*          If incoming (client to employee), show employee name */}
                                {(row.kind === 'email' || row.kind === 'whatsapp') && (() => {
                                  const isOutgoing = row.direction === 'out';
                                  
                                  // For manual interactions, use recipient_name set during processing
                                  if (row.editable && (row as any).recipient_name) {
                                    return (
                                      <div className="text-sm sm:text-xs text-gray-500 flex items-center gap-1">
                                        <span>To:</span>
                                        <span className="font-medium text-gray-700">{(row as any).recipient_name}</span>
                                      </div>
                                    );
                                  }
                                  
                                  // If outgoing (employee to client), show client/contact name
                                  if (isOutgoing) {
                                    const interactionContactId = (row as any).contact_id;
                                    const recipientList = (row as any).recipient_list?.toLowerCase() || '';
                                    const phoneNumber = (row as any).phone_number;
                                    let recipientName = null;
                                    
                                    // First, try to find by contact_id (most reliable)
                                    if (interactionContactId !== null && interactionContactId !== undefined) {
                                      if (leadContacts.length > 0) {
                                        const contact = leadContacts.find(c => c.id === Number(interactionContactId));
                                        if (contact) {
                                          recipientName = contact.name;
                                        }
                                      }
                                    }
                                    
                                    // If not found by contact_id, try to match by email (for emails) or phone (for WhatsApp)
                                    if (!recipientName && leadContacts.length > 0) {
                                      if (row.kind === 'email') {
                                        // Email matching logic - find contact in recipient list
                                        const recipients = recipientList.split(/[,;]/).map((r: string) => r.trim().toLowerCase()).filter((r: string) => r);
                                        
                                        for (const contact of leadContacts) {
                                          const contactEmail = contact.email?.toLowerCase().trim();
                                          if (contactEmail && recipients.includes(contactEmail)) {
                                            recipientName = contact.name;
                                            break;
                                          }
                                        }
                                        
                                        // If no contact found, use client name as fallback
                                        if (!recipientName) {
                                          recipientName = client.name || 'Client';
                                        }
                                      } else if (row.kind === 'whatsapp') {
                                        // WhatsApp matching logic - match by phone number
                                        if (phoneNumber) {
                                          const normalizePhone = (phone: string) => phone.replace(/[\s\-\(\)]/g, '').replace(/^\+/, '');
                                          const normalizedPhone = normalizePhone(phoneNumber);
                                          
                                          for (const contact of leadContacts) {
                                            const contactPhone = contact.phone ? normalizePhone(contact.phone) : null;
                                            const contactMobile = contact.mobile ? normalizePhone(contact.mobile) : null;
                                            
                                            if (contactPhone === normalizedPhone || contactMobile === normalizedPhone) {
                                              recipientName = contact.name;
                                              break;
                                            }
                                            
                                            if (normalizedPhone.length >= 4) {
                                              const last4 = normalizedPhone.slice(-4);
                                              if ((contactPhone && contactPhone.slice(-4) === last4) || 
                                                  (contactMobile && contactMobile.slice(-4) === last4)) {
                                                recipientName = contact.name;
                                                break;
                                              }
                                            }
                                          }
                                          
                                          // If no contact found, use client name as fallback
                                          if (!recipientName) {
                                            recipientName = client.name || 'Client';
                                          }
                                        }
                                      }
                                    }
                                    
                                    return recipientName ? (
                                      <div className="text-sm sm:text-xs text-gray-500 flex items-center gap-1">
                                        <span>To:</span>
                                        <span className="font-medium text-gray-700">{recipientName}</span>
                                      </div>
                                    ) : null;
                                  } else if (row.kind === 'whatsapp') {
                                    const line = whatsAppLineForMessage(
                                      resolveWhatsAppLineIdForMessage(row as any, threadWabaId),
                                      whatsAppLines,
                                    );
                                    const employeeRecipientName = whatsAppLineEmployeeName(line, allEmployees) || 'Team';
                                    const showIncomingWaba = isWabaWhatsAppLine(line);
                                    return (
                                      <div className="text-sm sm:text-xs text-gray-500 flex items-center gap-1">
                                        <span>To:</span>
                                        <span className="font-medium text-gray-700">{employeeRecipientName}</span>
                                        {showIncomingWaba ? (
                                          <span
                                            className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
                                            title={line.display || undefined}
                                          >
                                            WABA
                                          </span>
                                        ) : null}
                                      </div>
                                    );
                                  } else {
                                    // If incoming (client to employee), show employee name
                                    // For incoming emails, row.employee contains the CLIENT name (the sender)
                                    // Use the stored employee_recipient_name that was set when creating the interaction
                                    const employeeRecipientName = mailboxPartyLabel(
                                      (row as any).employee_recipient_name,
                                      (row as any).employee_recipient_name || 'Team',
                                    ) || (row as any).employee_recipient_name || 'Team';
                                    
                                    return (
                                      <div className="text-sm sm:text-xs text-gray-500 flex items-center gap-1">
                                        <span>To:</span>
                                        <span className="font-medium text-gray-700">{employeeRecipientName}</span>
                                      </div>
                                    );
                                  }
                                })()}
                              </div>
                            </div>
                            
                            {/* Status badges */}
                            <div
                              className="flex flex-wrap items-center justify-end gap-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Show status badge for WhatsApp and Call interactions */}
                              {row.kind === 'whatsapp' && !row.editable && (() => {
                                const line = whatsAppLineForMessage(
                                  resolveWhatsAppLineIdForMessage(row as any, threadWabaId),
                                  whatsAppLines,
                                );
                                if (!line.test) return null;
                                return (
                                  <span
                                    className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 shadow-sm"
                                    title={line.display}
                                  >
                                    Test
                                  </span>
                                );
                              })()}
                              {row.kind === 'whatsapp' && row.status && (
                                <span className={`px-3 py-1 rounded-full font-medium shadow-sm bg-base-200 text-base-content text-sm sm:text-xs ${row.status.toLowerCase().includes('not') ? 'opacity-80' : ''}`}>
                                  {row.status}
                                </span>
                              )}
                              {/* Call status badge - only show if status is known and not 'unread', 'unknown', or 'sent' */}
                              {row.kind === 'call' && row.status && 
                               row.status !== 'unread' && 
                               row.status.toLowerCase() !== 'unknown' && 
                               row.status.toLowerCase() !== 'sent' && (
                                <span className={`px-3 py-1 rounded-full font-medium shadow-sm text-sm sm:text-xs ${
                                  row.status.toLowerCase() === 'answered' ? 'bg-green-500 text-white' :
                                  (row.status.toLowerCase() === 'no+answer' || row.status.toLowerCase() === 'no answer') ? 'bg-red-500 text-white' :
                                  row.status.toLowerCase() === 'failed' ? 'bg-red-500 text-white' :
                                  row.status.toLowerCase() === 'busy' ? 'bg-yellow-500 text-white' :
                                  'bg-gray-600 text-white'
                                }`}>
                                  {row.status === 'NO+ANSWER' ? 'NO ANSWER' : row.status}
                                </span>
                              )}
                              {/* SMS status badge - only show if status is known and not 'unread', 'unknown', or 'sent' */}
                              {row.kind === 'sms' && row.status && 
                               row.status !== 'unread' && 
                               row.status.toLowerCase() !== 'unknown' && 
                               row.status.toLowerCase() !== 'sent' && (
                                <span className={`px-3 py-1 rounded-full font-medium shadow-sm text-sm sm:text-xs ${
                                  row.status.toLowerCase() === 'answered' ? 'bg-green-500 text-white' :
                                  (row.status.toLowerCase() === 'no+answer' || row.status.toLowerCase() === 'no answer') ? 'bg-red-500 text-white' :
                                  row.status.toLowerCase() === 'failed' ? 'bg-red-500 text-white' :
                                  row.status.toLowerCase() === 'busy' ? 'bg-yellow-500 text-white' :
                                  'bg-gray-600 text-white'
                                }`}>
                                  {row.status === 'NO+ANSWER' ? 'NO ANSWER' : row.status}
                                </span>
                              )}
                              {row.length && row.length !== 'm' && (
                                <span className="px-3 py-1 rounded-full bg-base-200 text-base-content text-sm sm:text-xs font-medium shadow-sm">
                                  {row.length}
                                </span>
                              )}

                              {/* WhatsApp status indicator */}
                              {row.kind === 'whatsapp' && row.status && (
                                <div className="flex items-center gap-1">
                                  {renderMessageStatus(row.status, (row as any).error_message)}
                                  {row.status === 'failed' && (
                                    <span
                                      className="px-2 py-1 rounded-full font-medium shadow-sm bg-red-100 text-red-700 text-sm sm:text-xs"
                                      title={(row as any).error_message || 'WhatsApp did not deliver this message'}
                                    >
                                      Failed
                                    </span>
                                  )}
                                </div>
                              )}
                              {flagTarget && publicUserId && (
                                <FlagTypeFlagButton
                                  flagTypes={flagTypes}
                                  isFlagged={isFlagged}
                                  disabled={!publicUserId}
                                  onAdd={(flagTypeId) => void addConversationFlag(flagTarget, flagTypeId)}
                                  onRemove={() => void removeConversationFlag(flagTarget)}
                                  titleFlag="Flag — choose type"
                                  titleRemove="Remove my flag"
                                />
                              )}
                            </div>
                          </div>
                        
                          {/* Content section - show content for all calls (manual calls are editable, database calls have auto-generated content) */}
                          {row.content && !whatsAppFeedback && (
                            <TruncatedContent
                              content={(() => {
                                if (row.kind === 'email' || row.kind === 'email_manual') {
                                  const raw =
                                    row.renderedContent ||
                                    row.renderedContentFallback ||
                                    row.content ||
                                    '';
                                  // renderedContent is already ensureFormattedEmailHtml'd
                                  const formatted = ensureFormattedEmailHtml(raw);
                                  return formatted;
                                }

                                // WhatsApp: keep the original stored line breaks, including blank lines.
                                if (row.kind === 'whatsapp') {
                                  const raw =
                                    row.renderedContent ||
                                    row.renderedContentFallback ||
                                    row.content ||
                                    '';
                                  const plain = preserveWhatsAppLineBreaks(String(raw));
                                  const withLinksAndBold = renderTextWithLinksAsHtml(plain).replace(
                                    /\n/g,
                                    '<br />',
                                  );
                                  return `<div dir="auto" class="timeline-prewrap" style="white-space:pre-wrap;line-height:1.55;">${withLinksAndBold}</div>`;
                                }

                                // SMS / manual: keep real newlines (incl. blank lines)
                                const raw =
                                  row.renderedContent ||
                                  row.renderedContentFallback ||
                                  row.content ||
                                  '';
                                const plain = formatPlainBodyForTimeline(String(raw));
                                const withLinksAndBold = renderTextWithLinksAsHtml(plain).replace(
                                  /\n/g,
                                  '<br />',
                                );
                                return `<div dir="auto" class="timeline-prewrap" style="white-space:normal;line-height:1.55;">${withLinksAndBold}</div>`;
                              })()}
                              maxCharacters={500}
                              direction={getTextDirection(row.content)}
                              subject={row.subject}
                            />
                          )}
                          {row.kind === 'whatsapp' ? (
                            <WhatsAppFeedbackBadgeCluster
                              items={[
                                ...((row as any).whatsapp_reactions || []),
                                ...(whatsAppFeedback &&
                                !((row as any).whatsapp_reactions || []).some(
                                  (item: WhatsAppClientFeedback) =>
                                    item.kind === whatsAppFeedback.kind && item.label === whatsAppFeedback.label,
                                )
                                  ? [whatsAppFeedback]
                                  : []),
                              ]}
                            />
                          ) : null}
                          {(row.kind === 'whatsapp' || row.kind === 'email') && (row.content || whatsAppFeedback) ? (
                            <InteractionTranslatePanel />
                          ) : null}
                          {row.kind === 'whatsapp' && row.status === 'failed' && (
                            <p className="mt-2 text-sm text-red-600">
                              {(row as any).error_message ||
                                'WhatsApp accepted the send, then did not deliver it.'}
                            </p>
                          )}

                          {(row.kind === 'email' || row.kind === 'whatsapp') && (
                            <TimelineAttachmentPreviews
                              items={
                                row.kind === 'email'
                                  ? buildEmailTimelinePreviewItems(row, emails, handleOpenEmailAttachment)
                                  : buildWhatsAppTimelinePreviewItems(row, handleOpenWhatsAppTimelineMedia)
                              }
                            />
                          )}

                          {row.kind === 'email' && !row.editable && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <EmailMessageComments
                                emailId={String(row.id)}
                                comments={timelineCommentsByEmailId[String(row.id)] || []}
                                onCommentsChange={handleTimelineCommentsChange}
                                composerOpen={timelineCommentComposerEmailId === String(row.id)}
                                onComposerClose={() =>
                                  setTimelineCommentComposerEmailId((prev) =>
                                    prev === String(row.id) ? null : prev,
                                  )
                                }
                                currentUserName={currentUserFullName}
                                currentUserPhotoUrl={
                                  currentUserFullName
                                    ? employeePhotoMap.get(currentUserFullName) || null
                                    : null
                                }
                              />
                            </div>
                          )}
                          
                          {/* Call recording playback controls - only show play button for NO+ANSWER and BUSY status */}
                          {row.kind === 'call' && (() => {
                            const callStatus = row.status?.toUpperCase() || '';
                            const shouldShowPlayButton = callStatus === 'NO+ANSWER' || 
                                                         callStatus === 'NO ANSWER' || 
                                                         callStatus === 'BUSY';
                            
                            if (!shouldShowPlayButton) return null;
                            
                            return (
                              <div className="flex items-center justify-between mb-4">
                                <div className="flex items-center gap-2">
                                  <SpeakerWaveIcon className="w-5 h-5 text-gray-500" />
                                  <span className="text-base sm:text-sm font-medium text-gray-700">
                                    {row.recording_url ? 'Call Recording' : 'Recording not available'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  {row.recording_url && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (playingAudioId === row.id) {
                                          handleStopRecording();
                                        } else {
                                          handlePlayRecording(row.recording_url!, row.id.toString());
                                        }
                                      }}
                                      className={`flex items-center gap-2 px-4 py-2 rounded-lg text-base sm:text-sm font-medium transition-all duration-200 ${
                                        playingAudioId === row.id
                                          ? 'bg-red-500 text-white hover:bg-red-600 shadow-md'
                                          : 'bg-purple-500 text-white hover:bg-purple-600 shadow-md'
                                      }`}
                                    >
                                      {playingAudioId === row.id ? (
                                        <>
                                          <StopIcon className="w-4 h-4" />
                                          Stop
                                        </>
                                      ) : (
                                        <>
                                          <PlayIcon className="w-4 h-4" />
                                          Play
                                        </>
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })()}

                          {/* Observation/Notes */}
                          {row.observation && row.observation !== 'call-ended' && (
                            <div className="bg-base-200/40 border-l-4 border-base-300 p-3 rounded-r-lg">
                              <div className="flex items-start gap-2">
                                <div className="w-2 h-2 bg-base-content/30 rounded-full mt-2 flex-shrink-0"></div>
                                <div>
                                  <div className="text-base sm:text-sm font-medium text-base-content mb-1">Note</div>
                                  <div className="text-base sm:text-sm text-base-content/80 break-words">{row.observation}</div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                    </InteractionTranslateCardShell>
                    </InteractionTranslateProvider>
                  </div>
                </div>
              );
            })
            .filter(Boolean)
              )}

            {hasMoreInteractions && (
              <div
                ref={loadMoreSentinelRef}
                className="flex justify-center py-6 text-sm text-slate-400"
                aria-hidden
              >
                Loading more…
              </div>
            )}
              </div>
            </div>
            
          </>
        )}
      </div>
      {/* Right-side AI summary panel (hidden on mobile, conditional on desktop) */}
      {showAiSummary && (
        <div className="hidden xl:block w-full max-w-md ai-summary-panel">
          <div className="sticky top-8">
            <AISummaryPanel messages={aiSummaryMessages} />
          </div>
        </div>
      )}
      {/* Email Thread Modal - Inline modal showing all interactions filtered by selected contact */}
      {isEmailModalOpen && createPortal(
        <InteractionsEmailModal
          client={{ name: client.name, lead_number: client.lead_number }}
          selectedContactForEmail={selectedContactForEmail}
          isMobile={isMobile}
          showEmailDetail={showEmailDetail}
          setShowEmailDetail={setShowEmailDetail}
          setSelectedEmailForView={setSelectedEmailForView}
          setIsEmailModalOpen={setIsEmailModalOpen}
          setEmailSearchQuery={setEmailSearchQuery}
          emailSearchQuery={emailSearchQuery}
          mailboxStatus={mailboxStatus}
          formattedLastSync={formattedLastSync}
          mailboxError={mailboxError}
          handleMailboxConnect={handleMailboxConnect}
          isMailboxLoading={isMailboxLoading}
          userId={userId}
          emailsLoading={emailsLoading}
          emails={emails}
          selectedEmailForView={selectedEmailForView}
          hydrateEmailBodies={hydrateEmailBodies}
          ensureAttachmentsIfNeeded={ensureAttachmentsIfNeeded}
          currentUserFullName={currentUserFullName}
          currentUserEmail={userEmail}
          formatTime={formatTime}
          downloadingAttachments={downloadingAttachments}
          handleDownloadAttachment={handleDownloadAttachment}
          employeePhotoMap={employeePhotoMap}
          onReplyMessage={(message) => openComposeForEmailMessage(message, 'reply')}
          onForwardMessage={(message) => openComposeForEmailMessage(message, 'forward')}
          onDeleteMessage={(message) => void deleteEmailMessage(message)}
          mobileSearchActions={
            isMobile && !showCompose ? (
              <div className="dropdown dropdown-top dropdown-end">
                <button
                  type="button"
                  tabIndex={0}
                  className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-lg"
                  title="New mail or reply"
                  aria-label="New mail or reply"
                >
                  <PlusIcon className="h-7 w-7" />
                </button>
                <ul
                  tabIndex={0}
                  className="dropdown-content menu z-[80] mb-3 w-56 rounded-2xl border border-slate-200 bg-white p-2 shadow-lg"
                >
                  <li>
                    <button
                      type="button"
                      className="gap-3 rounded-xl px-3 py-3 text-base font-medium"
                      onClick={(event) => {
                        openNewEmailCompose();
                        (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                      }}
                    >
                      <PlusIcon className="h-6 w-6" />
                      New mail
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      className="gap-3 rounded-xl px-3 py-3 text-base font-medium"
                      onClick={(event) => {
                        openReplyCompose();
                        (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                      }}
                    >
                      <ArrowUturnLeftIcon className="h-6 w-6" />
                      Reply
                    </button>
                  </li>
                </ul>
              </div>
            ) : null
          }
          floatingActions={
            !showCompose ? (
              <>
                <div className="flex w-full items-center gap-2 md:w-auto">
                  <button
                    type="button"
                    onClick={openNewEmailCompose}
                    className="inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-white shadow-sm md:flex-none md:px-5 md:shadow-lg"
                    title="New email"
                  >
                    <PlusIcon className="h-5 w-5 shrink-0 stroke-white text-white" strokeWidth={2.25} />
                    New
                  </button>
                  <button
                    type="button"
                    onClick={openReplyCompose}
                    className="inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-content shadow-sm md:hidden"
                  >
                    <ArrowUturnLeftIcon className="h-5 w-5 shrink-0 text-white" />
                    Reply
                  </button>
                  <div className="dropdown dropdown-top dropdown-end ml-auto shrink-0 md:ml-0">
                    <button
                      type="button"
                      tabIndex={0}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-800 shadow-sm md:shadow-lg"
                      title="More actions"
                      aria-label="More actions"
                    >
                      <EllipsisHorizontalIcon className="h-5 w-5" />
                    </button>
                    <ul
                      tabIndex={0}
                      className="dropdown-content menu z-[80] mb-2 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
                    >
                      <li className="hidden md:block">
                        <button
                          type="button"
                          className="gap-2 text-sm"
                          onClick={(event) => {
                            openReplyCompose();
                            (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                          }}
                        >
                          <ArrowUturnLeftIcon className="h-4 w-4" />
                          Reply
                        </button>
                      </li>
                      <li>
                        <button
                          type="button"
                          className="gap-2 text-sm"
                          disabled={!selectedEmailForView}
                          onClick={(event) => {
                            openReplyAllCompose();
                            (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                          }}
                        >
                          <ArrowUturnLeftIcon className="h-4 w-4" />
                          Reply all
                        </button>
                      </li>
                      <li>
                        <button
                          type="button"
                          className="gap-2 text-sm"
                          disabled={!selectedEmailForView}
                          onClick={(event) => {
                            openForwardCompose();
                            (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                          }}
                        >
                          <ArrowUturnRightIcon className="h-4 w-4" />
                          Forward
                        </button>
                      </li>
                      <li>
                        <button
                          type="button"
                          className="gap-2 text-sm text-error"
                          disabled={!selectedEmailForView}
                          onClick={(event) => {
                            void deleteSelectedEmail();
                            (event.currentTarget.closest('.dropdown')?.querySelector('button') as HTMLButtonElement | null)?.blur();
                          }}
                        >
                          <TrashIcon className="h-4 w-4" />
                          Delete
                        </button>
                      </li>
                    </ul>
                  </div>
                </div>
              </>
            ) : null
          }
        >
            <>
              {showCompose && createPortal(
                <div className={`fixed inset-0 z-[10002] flex overflow-hidden ${aiChatOpen ? 'md:pr-[28rem]' : ''}`}>
                  <div className="absolute inset-0 bg-black/50" onClick={() => setShowCompose(false)} />
                  <div className="relative z-[10003] flex h-full w-full overflow-hidden bg-white shadow-2xl">
                    {/* Left: email list sidepanel — match main email modal */}
                    <nav
                      className="hidden h-full w-36 shrink-0 flex-col gap-1 border-r border-slate-200 bg-slate-100 px-2 py-3 md:flex"
                      aria-label="Mail folders"
                    >
                      <button
                        type="button"
                        onClick={() => setComposeSideFilter('incoming')}
                        className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${
                          composeSideFilter !== 'outgoing'
                            ? 'bg-[#4218CC] text-white'
                            : 'text-slate-600 hover:bg-slate-200'
                        }`}
                        aria-pressed={composeSideFilter !== 'outgoing'}
                      >
                        <InboxIcon className="h-4 w-4 shrink-0" />
                        Inbox
                      </button>
                      <button
                        type="button"
                        onClick={() => setComposeSideFilter('outgoing')}
                        className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold ${
                          composeSideFilter === 'outgoing'
                            ? 'bg-[#4218CC] text-white'
                            : 'text-slate-600 hover:bg-slate-200'
                        }`}
                        aria-pressed={composeSideFilter === 'outgoing'}
                      >
                        <PaperAirplaneIcon className="h-4 w-4 shrink-0" />
                        Sent
                      </button>
                    </nav>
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
                        {emails.length === 0 ? (
                          <div className="p-4 text-center text-sm text-slate-400">No emails</div>
                        ) : (
                          <ul className="flex flex-col gap-2">
                            {groupEmailsIntoSubjectConversations(
                              dedupeEmailsForSidepanel([...emails]).filter((message) => {
                                const outgoing =
                                  isOfficeEmail(message.from) || message.direction === 'outgoing';
                                if (composeSideFilter === 'incoming' && outgoing) return false;
                                if (composeSideFilter === 'outgoing' && !outgoing) return false;
                                const q = composeSideSearch.trim().toLowerCase();
                                if (!q) return true;
                                const hay = [
                                  message.subject,
                                  message.from,
                                  message.to,
                                  message.bodyPreview || message.body_preview,
                                  (message as any).sender_display_name,
                                ]
                                  .filter(Boolean)
                                  .join(' ')
                                  .toLowerCase();
                                return hay.includes(q);
                              }),
                              {
                                getSubject: (e) => e.subject,
                                getDate: (e) => e.date,
                              },
                            ).map((group) => {
                                const message = group.latest;
                                const subjectUnread = group.messages.some((item) => {
                                  const outgoing =
                                    isOfficeEmail(item.from) || item.direction === 'outgoing';
                                  return !outgoing && item.is_read !== true;
                                });
                                const outgoing =
                                  isOfficeEmail(message.from) || message.direction === 'outgoing';
                                const preview = String(
                                  message.bodyPreview || message.body_preview || '',
                                )
                                  .replace(/<[^>]*>/g, ' ')
                                  .replace(/\s+/g, ' ')
                                  .trim();
                                const displayName = outgoing
                                  ? resolveOutgoingSenderLabel(message, {
                                      currentUserFullName,
                                      currentUserEmail: userEmail,
                                    })
                                  : selectedContactForEmail?.contact.name ||
                                    client.name ||
                                    'Client';
                                const initials = String(displayName)
                                  .trim()
                                  .split(/\s+/)
                                  .filter(Boolean)
                                  .slice(0, 2)
                                  .map((p: string) => p[0] || '')
                                  .join('')
                                  .toUpperCase() || '?';
                                const employeePhotoUrl = outgoing
                                  ? lookupEmployeePhotoFromMap(
                                      employeePhotoMap,
                                      displayName,
                                      message.from,
                                    )
                                  : null;
                                const isSelected = Boolean(
                                  selectedEmailForView &&
                                    group.messages.some(
                                      (m) => String(m.id) === String(selectedEmailForView.id),
                                    ),
                                );
                                return (
                                  <li key={group.key}>
                                    <button
                                      type="button"
                                      className={`relative flex w-full gap-2 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm transition ${
                                        isSelected
                                          ? 'ring-2 ring-[#4218CC]/35'
                                          : 'hover:shadow-md'
                                      }`}
                                      onClick={() => {
                                        setShowCompose(false);
                                        setSelectedEmailForView(message);
                                        hydrateEmailBodies(group.messages);
                                        group.messages.forEach((m) => {
                                          void ensureAttachmentsIfNeeded(m);
                                        });
                                        void persistHistoricalAttachments(group.messages);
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
                                          <span className="min-w-0 flex-1 truncate text-sm font-normal text-slate-900">
                                            {displayName}
                                          </span>
                                          <time className="shrink-0 text-[11px] tabular-nums text-black">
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
                                          className={`mt-0.5 truncate text-sm text-slate-800 ${
                                            subjectUnread ? 'font-bold' : 'font-normal'
                                          }`}
                                        >
                                          {displayConversationSubject(message.subject)}
                                        </p>
                                        <p className="mt-0.5 truncate text-xs font-normal text-slate-500">
                                          {preview || '—'}
                                        </p>
                                      </div>
                                    </button>
                                  </li>
                                );
                              })}
                          </ul>
                        )}
                      </div>
                    </aside>

                    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-slate-100">
                    <div className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-slate-100 px-3 py-2 md:inset-x-auto md:right-4 md:top-3 md:bg-transparent md:px-0 md:py-0">
                      <div className="relative md:hidden" ref={mobileComposeToolsRef}>
                        <button
                          type="button"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-800 shadow-sm"
                          aria-label="Compose actions"
                          aria-expanded={mobileComposeToolsOpen}
                          onClick={() => setMobileComposeToolsOpen((open) => !open)}
                        >
                          <EllipsisHorizontalIcon className="h-5 w-5" />
                        </button>
                        {mobileComposeToolsOpen ? (
                          <div className="absolute left-0 top-full z-30 mt-2 max-h-[70vh] w-[min(18rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                              onClick={() => {
                                void handleAISuggestions();
                                setMobileComposeToolsOpen(false);
                              }}
                              disabled={isLoadingAI || !client}
                            >
                              <SparklesIcon className="h-4 w-4" />
                              {composeBodyEmpty ? 'Create with AI' : 'Improve with AI'}
                            </button>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
                              onClick={() => {
                                setShowComposeLinkForm((prev) => !prev);
                                setMobileComposeToolsOpen(false);
                              }}
                              disabled={sending}
                            >
                              <LinkIcon className="h-4 w-4" />
                              Add link
                            </button>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                              onClick={() => {
                                handleInsertComposeMeetingSummary();
                                setMobileComposeToolsOpen(false);
                              }}
                              disabled={sending || !composeMeetingSummary.trim()}
                            >
                              <DocumentTextIcon className="h-4 w-4" />
                              Summary
                            </button>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                              onClick={() => {
                                void handleInsertComposeAgreementLink();
                                setMobileComposeToolsOpen(false);
                              }}
                              disabled={sending || insertingComposeContractLink || !client}
                            >
                              <DocumentCheckIcon className="h-4 w-4" />
                              Contract
                            </button>
                            <button
                              type="button"
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                              onClick={() => {
                                handleOpenComposeContactsModal();
                                setMobileComposeToolsOpen(false);
                              }}
                              disabled={sending || !client}
                            >
                              <UserPlusIcon className="h-4 w-4" />
                              Add contacts
                            </button>
                            <div className="my-1 border-t border-slate-100" />
                            <div className="flex flex-wrap items-center gap-1.5 px-1 py-1">
                              <button
                                type="button"
                                className={COMPOSE_FORMAT_BTN_CLASS}
                                title="Undo"
                                disabled={sending || !composeEditor?.can().undo()}
                                onClick={() => composeEditor?.chain().focus().undo().run()}
                              >
                                <ArrowUturnLeftIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className={COMPOSE_FORMAT_BTN_CLASS}
                                title="Redo"
                                disabled={sending || !composeEditor?.can().redo()}
                                onClick={() => composeEditor?.chain().focus().redo().run()}
                              >
                                <ArrowUturnRightIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className={!composeBodyIsRTL ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                                title="Left to right"
                                disabled={sending || !composeEditor}
                                onClick={() => setComposeParagraphDir('ltr')}
                              >
                                <Bars3BottomLeftIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className={composeBodyIsRTL ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                                title="Right to left"
                                disabled={sending || !composeEditor}
                                onClick={() => setComposeParagraphDir('rtl')}
                              >
                                <Bars3BottomRightIcon className="h-4 w-4" />
                              </button>
                              <select
                                className="h-9 shrink-0 rounded-full border-0 bg-slate-100 px-2.5 text-xs font-medium text-gray-600"
                                title="Text size"
                                disabled={sending || !composeEditor}
                                value={
                                  COMPOSE_FONT_SIZES.includes(
                                    String(composeEditor?.getAttributes('textStyle').fontSize || '') as (typeof COMPOSE_FONT_SIZES)[number],
                                  )
                                    ? String(composeEditor?.getAttributes('textStyle').fontSize)
                                    : ''
                                }
                                onChange={(event) => {
                                  if (!composeEditor) return;
                                  const next = event.target.value;
                                  if (!next) {
                                    composeEditor.chain().focus().unsetFontSize().run();
                                    return;
                                  }
                                  composeEditor.chain().focus().setFontSize(next).run();
                                }}
                              >
                                <option value="">Size</option>
                                {COMPOSE_FONT_SIZES.map((size) => (
                                  <option key={size} value={size}>
                                    {size.replace('px', '')}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className={composeEditor?.isActive('bold') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                                title="Bold"
                                disabled={sending || !composeEditor}
                                onClick={() => composeEditor?.chain().focus().toggleBold().run()}
                              >
                                <BoldIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className={composeEditor?.isActive('underline') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                                title="Underline"
                                disabled={sending || !composeEditor}
                                onClick={() => composeEditor?.chain().focus().toggleUnderline().run()}
                              >
                                <UnderlineIcon className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                className={composeEditor?.isActive('highlight') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                                title="Highlight"
                                disabled={sending || !composeEditor}
                                onClick={() => composeEditor?.chain().focus().toggleHighlight({ color: HIGHLIGHT_YELLOW }).run()}
                              >
                                <span className="rounded-sm bg-[#fef08a] px-1 text-[11px] font-bold leading-none text-gray-800">A</span>
                              </button>
                            </div>
                            <div className="my-1 border-t border-slate-100" />
                            <div className="px-1 py-1">
                              <input
                                type="text"
                                className="input input-bordered input-sm w-full bg-white"
                                placeholder="Templates..."
                                value={composeTemplateSearch}
                                onChange={(event) => setComposeTemplateSearch(event.target.value)}
                                disabled={sending}
                              />
                              <div className="mt-2 flex gap-2">
                                <select
                                  className="select select-bordered select-xs min-w-0 flex-1 text-xs"
                                  value={composeTemplateLanguageFilter || ''}
                                  onChange={(e) => setComposeTemplateLanguageFilter(e.target.value || null)}
                                >
                                  <option value="">Language</option>
                                  {availableLanguages.map((lang) => (
                                    <option key={lang.id} value={lang.id}>
                                      {lang.name}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  className="select select-bordered select-xs min-w-0 flex-1 text-xs"
                                  value={composeTemplatePlacementFilter ?? ''}
                                  onChange={(e) =>
                                    setComposeTemplatePlacementFilter(e.target.value ? Number(e.target.value) : null)
                                  }
                                >
                                  <option value="">Placement</option>
                                  {availablePlacements.map((placement) => (
                                    <option key={placement.id} value={placement.id}>
                                      {placement.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="mt-2 max-h-40 overflow-y-auto">
                                {filteredComposeTemplates.length === 0 ? (
                                  <div className="px-1 py-2 text-xs text-gray-500">No templates found</div>
                                ) : (
                                  filteredComposeTemplates.map((template) => (
                                    <button
                                      key={template.id}
                                      type="button"
                                      className="block w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                                      onClick={() => {
                                        void handleComposeTemplateSelect(template);
                                        setMobileComposeToolsOpen(false);
                                      }}
                                    >
                                      {template.name}
                                    </button>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          type="button"
                          className="inline-flex h-9 w-9 items-center justify-center text-slate-800 disabled:opacity-40 md:hidden"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={sending}
                          title="Attach files"
                          aria-label="Attach files"
                        >
                          <Paperclip className="h-6 w-6" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={handleSendEmail}
                          disabled={sending || composeBodyEmpty}
                          className="inline-flex h-9 w-9 items-center justify-center text-black disabled:opacity-40 md:hidden"
                          title="Send"
                          aria-label="Send"
                        >
                          {sending ? (
                            <span className="loading loading-spinner loading-xs" />
                          ) : (
                            <SendHorizontal className="h-6 w-6" strokeWidth={1.75} />
                          )}
                        </button>
                      <div className="flex items-center gap-2">
                        {!composeBodyEmpty ? (
                          <EmailWritingQualityBar
                            proof={emailQualityProof}
                            checking={emailQualityChecking}
                            disabled={aiChatApplying || composeAiTypewriting || sending}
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
                      </div>
                    </div>
                    <div className="mx-1.5 mb-2 mt-14 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm md:m-4 md:mt-12">
                    <div className="scrollbar-hide flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-3 py-4 md:px-6 md:py-5">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="font-semibold text-sm">To</label>
                          </div>
                          {renderComposeRecipients('to')}
                        </div>
                        {(showComposeCcField || composeCcRecipients.length > 0) && (
                        <div className="space-y-2">
                          <label className="font-semibold text-sm">CC</label>
                          {renderComposeRecipients('cc')}
                        </div>
                        )}
                        {composeRecipientError && <p className="text-sm text-error">{composeRecipientError}</p>}

                  <input
                    type="text"
                    placeholder="Subject"
                    value={composeSubject}
                    onChange={(e) => setComposeSubject(e.target.value)}
                    className="w-full border-0 border-b border-gray-200 px-0 py-2 outline-none ring-0 focus:outline-none focus:ring-0"
                  />

                        {showComposeLinkForm && (
                          <div className="flex flex-col gap-3 md:flex-row md:items-end bg-base-200/70 border border-base-300 rounded-lg p-3">
                            <div className="flex-1 flex flex-col gap-2 md:flex-row md:items-center">
                              <input
                                type="text"
                                className="input input-bordered w-full md:flex-1"
                                placeholder="Link label (optional)"
                                value={composeLinkLabel}
                                onChange={event => setComposeLinkLabel(event.target.value)}
                              />
                              <input
                                type="url"
                                className="input input-bordered w-full md:flex-1"
                                placeholder="https://example.com"
                                value={composeLinkUrl}
                                onChange={event => setComposeLinkUrl(event.target.value)}
                              />
                            </div>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={handleInsertComposeLink}
                                disabled={!composeLinkUrl.trim()}
                              >
                                Insert Link
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={handleCancelComposeLink}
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
                                {composeBodyEmpty ? 'AI Suggestions' : 'AI Message Improvement'}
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

                  <style>{`
                    ${COMPOSE_AI_RAINBOW_STYLE}
                    .compose-email-editor .ProseMirror .rmq-jump-highlight-selection {
                      background-color: #ddd6fe !important;
                      box-shadow: inset 0 0 0 1px rgba(109, 40, 217, 0.25);
                    }
                  `}</style>
                  <ComposeBodyWithSignature
                    afterSignature={
                      <ComposeAttachmentPreviews
                        files={composeAttachments}
                        onRemove={(index) =>
                          setComposeAttachments((prev) => prev.filter((_, i) => i !== index))
                        }
                      />
                    }
                  >
                  <div
                    className={`relative ${composeAiTypewriting ? 'compose-ai-typewriting' : ''}`}
                    onKeyDown={() => cancelComposeAiTypewrite()}
                  >
                  <EditorContent
                    editor={composeEditor}
                    dir="auto"
                    className="compose-email-editor min-h-[240px] px-4 py-3 [&_.ProseMirror]:min-h-[240px] [&_.ProseMirror]:outline-none [&_.ProseMirror]:text-[15px] [&_.ProseMirror]:leading-relaxed [&_.ProseMirror]:[unicode-bidi:plaintext] [&_.ProseMirror_p]:mb-3 [&_.ProseMirror_p]:[unicode-bidi:plaintext] [&_.ProseMirror_p:last-child]:mb-0 [&_.ProseMirror_a:not(.contract-link-preview-btn)]:text-[#4218CC] [&_.ProseMirror_a:not(.contract-link-preview-btn)]:underline [&_.ProseMirror_p.is-editor-empty:first-child]:before:pointer-events-none [&_.ProseMirror_p.is-editor-empty:first-child]:before:float-left [&_.ProseMirror_p.is-editor-empty:first-child]:before:h-0 [&_.ProseMirror_p.is-editor-empty:first-child]:before:text-gray-400 [&_.ProseMirror_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)] [&_.ProseMirror_p[dir=rtl].is-editor-empty:first-child]:before:float-right"
                  />
                  <ComposeAiEmptyPrompt
                    visible={composeBodyEmpty && !isLoadingAI && !composeAiTypewriting}
                    loading={(isLoadingAI || composeAiTypewriting) && composeBodyEmpty}
                    disabled={isLoadingAI || composeAiTypewriting || !client}
                    onClick={handleAISuggestions}
                  />
                  </div>
                  {aiDraftActive && !composeBodyEmpty && !isLoadingAI ? (
                    <ComposeAiRedoButton
                      disabled={isLoadingAI || !client}
                      onClick={() => void handleAISuggestions({ redo: true })}
                    />
                  ) : null}
                  </ComposeBodyWithSignature>
                  
                  </div>
                    <div
                      id="compose-signature-dock"
                      className="shrink-0 overflow-hidden border-t border-slate-100 bg-white md:hidden"
                    />
                    <div className="relative z-20 hidden overflow-visible border-t border-white/40 bg-white/55 px-3 py-2 shadow-[0_-4px_24px_rgba(15,23,42,0.06)] backdrop-blur-xl backdrop-saturate-150 md:block md:px-4 lg:px-6 supports-[backdrop-filter]:bg-white/40">
                      <div
                        className="flex flex-nowrap items-center justify-between gap-3 overflow-visible"
                        onMouseDown={event => {
                          if (
                            (event.target as HTMLElement).closest(
                              'select, input, button, [role="menu"], [data-compose-more-menu]',
                            )
                          ) {
                            return;
                          }
                          event.preventDefault();
                        }}
                      >
                          <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleSendEmail}
                            disabled={sending || composeBodyEmpty}
                            className={`${COMPOSE_SEND_BUTTON_CLASS} !h-9 !min-h-9 shrink-0 !px-4 !text-sm`}
                          >
                            {sending ? (
                              <span className="loading loading-spinner loading-sm" />
                            ) : (
                              <>
                                <PaperAirplaneIcon className="h-4 w-4" />
                                Send
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            className={COMPOSE_ACTION_BUTTON_CLASS}
                            style={{ ...COMPOSE_ACTION_BUTTON_STYLE, width: 36, height: 36 }}
                            onClick={() => fileInputRef.current?.click()}
                            disabled={sending}
                            title="Attach files"
                          >
                            <PaperClipIcon className="h-5 w-5" />
                          </button>
                          <input
                            ref={fileInputRef}
                            type="file"
                            multiple
                            onChange={(e) => e.target.files && handleAttachmentUpload(e.target.files)}
                            className="hidden"
                          />
                          <button
                            ref={composeMoreMenuButtonRef}
                            type="button"
                            data-compose-more-menu
                            className={COMPOSE_ACTION_BUTTON_CLASS}
                            style={{ ...COMPOSE_ACTION_BUTTON_STYLE, width: 36, height: 36 }}
                            title="More actions"
                            aria-expanded={composeMoreMenuOpen}
                            aria-haspopup="menu"
                            disabled={sending}
                            onClick={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              const btn = event.currentTarget.getBoundingClientRect();
                              setComposeMoreMenuPos({
                                left: Math.max(8, Math.min(btn.left, window.innerWidth - 240)),
                                bottom: Math.max(8, window.innerHeight - btn.top + 8),
                              });
                              setComposeTemplateDropdownOpen(false);
                              setComposeMoreMenuOpen((open) => !open);
                            }}
                          >
                            {isLoadingAI || insertingComposeContractLink ? (
                              <span className="loading loading-spinner loading-xs" />
                            ) : (
                              <PlusIcon className="h-5 w-5" strokeWidth={2.5} />
                            )}
                          </button>
                          {composeMoreMenuOpen && composeMoreMenuPos && typeof document !== 'undefined'
                            ? createPortal(
                                <div
                                  ref={composeMoreMenuRef}
                                  role="menu"
                                  data-compose-more-menu
                                  className="fixed z-[10060] w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
                                  style={{
                                    left: composeMoreMenuPos.left,
                                    bottom: composeMoreMenuPos.bottom,
                                  }}
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={isLoadingAI || !client}
                                    onClick={() => {
                                      setComposeMoreMenuOpen(false);
                                      void handleAISuggestions();
                                    }}
                                  >
                                    <SparklesIcon className="h-4 w-4 text-[#4218CC]" />
                                    {composeBodyEmpty ? 'AI suggestion' : 'Improve with AI'}
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={sending}
                                    onClick={() => {
                                      setComposeMoreMenuOpen(false);
                                      setShowComposeLinkForm((prev) => !prev);
                                    }}
                                  >
                                    <LinkIcon className="h-4 w-4 text-slate-500" />
                                    {showComposeLinkForm ? 'Hide link form' : 'Add link'}
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={sending || !composeMeetingSummary.trim()}
                                    onClick={() => {
                                      setComposeMoreMenuOpen(false);
                                      handleInsertComposeMeetingSummary();
                                    }}
                                  >
                                    <DocumentTextIcon className="h-4 w-4 text-slate-500" />
                                    Summary
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={sending || insertingComposeContractLink || !client}
                                    onClick={() => {
                                      setComposeMoreMenuOpen(false);
                                      void handleInsertComposeAgreementLink();
                                    }}
                                  >
                                    <DocumentCheckIcon className="h-4 w-4 text-slate-500" />
                                    Contract
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={sending || !client}
                                    onClick={() => {
                                      setComposeMoreMenuOpen(false);
                                      handleOpenComposeContactsModal();
                                    }}
                                  >
                                    <UserPlusIcon className="h-4 w-4 text-slate-500" />
                                    Add contact
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                    disabled={sending}
                                    onClick={() => {
                                      const btn = composeMoreMenuButtonRef.current?.getBoundingClientRect();
                                      if (btn) {
                                        setComposeMoreMenuPos({
                                          left: Math.max(8, Math.min(btn.left, window.innerWidth - 240)),
                                          bottom: Math.max(8, window.innerHeight - btn.top + 8),
                                        });
                                      }
                                      setComposeMoreMenuOpen(false);
                                      setComposeTemplateDropdownOpen(true);
                                    }}
                                  >
                                    <DocumentTextIcon className="h-4 w-4 text-slate-500" />
                                    Templates
                                  </button>
                                </div>,
                                document.body,
                              )
                            : null}
                          {composeTemplateDropdownOpen && composeMoreMenuPos && typeof document !== 'undefined'
                            ? createPortal(
                                <div
                                  ref={composeTemplateDropdownRef}
                                  className="fixed z-[10060] w-[min(28rem,calc(100vw-1rem))] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl"
                                  style={{
                                    left: Math.max(8, Math.min(composeMoreMenuPos.left, window.innerWidth - 460)),
                                    bottom: composeMoreMenuPos.bottom,
                                  }}
                                >
                                  <div className="flex items-center gap-2 border-b border-gray-100 px-3 py-2.5">
                                    <input
                                      type="text"
                                      className="input input-bordered input-sm min-w-0 flex-1 bg-white"
                                      placeholder="Search templates..."
                                      value={composeTemplateSearch}
                                      onChange={(event) => setComposeTemplateSearch(event.target.value)}
                                      autoFocus
                                    />
                                    <select
                                      className="select select-bordered select-sm min-w-0 flex-1 text-sm"
                                      value={composeTemplateLanguageFilter || ''}
                                      onChange={(e) => setComposeTemplateLanguageFilter(e.target.value || null)}
                                    >
                                      <option value="">Language</option>
                                      {availableLanguages.map((lang) => (
                                        <option key={lang.id} value={lang.id}>
                                          {lang.name}
                                        </option>
                                      ))}
                                    </select>
                                    <select
                                      className="select select-bordered select-sm min-w-0 flex-1 text-sm"
                                      value={composeTemplatePlacementFilter ?? ''}
                                      onChange={(e) =>
                                        setComposeTemplatePlacementFilter(e.target.value ? Number(e.target.value) : null)
                                      }
                                    >
                                      <option value="">Placement</option>
                                      {availablePlacements.map((placement) => (
                                        <option key={placement.id} value={placement.id}>
                                          {placement.name}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div className="max-h-56 overflow-y-auto">
                                    {filteredComposeTemplates.length === 0 ? (
                                      <div className="px-3 py-3 text-sm text-gray-500">No templates found</div>
                                    ) : (
                                      filteredComposeTemplates.map((template) => (
                                        <div
                                          key={template.id}
                                          className="cursor-pointer px-3 py-2 text-sm hover:bg-gray-100"
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={() => {
                                            void handleComposeTemplateSelect(template);
                                            setComposeTemplateDropdownOpen(false);
                                          }}
                                        >
                                          <div>{template.name}</div>
                                          {(template.placementName || template.languageName) && (
                                            <div className="text-xs text-gray-500">
                                              {template.placementName && <span>{template.placementName}</span>}
                                              {template.placementName && template.languageName && <span> • </span>}
                                              {template.languageName && <span>{template.languageName}</span>}
                                            </div>
                                          )}
                                        </div>
                                      ))
                                    )}
                                  </div>
                                </div>,
                                document.body,
                              )
                            : null}
                          </div>
                          <div className="flex min-w-0 flex-nowrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            className={COMPOSE_FORMAT_BTN_CLASS}
                            title="Undo"
                            disabled={sending || !composeEditor?.can().undo()}
                            onClick={() => composeEditor?.chain().focus().undo().run()}
                          >
                            <ArrowUturnLeftIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            className={COMPOSE_FORMAT_BTN_CLASS}
                            title="Redo"
                            disabled={sending || !composeEditor?.can().redo()}
                            onClick={() => composeEditor?.chain().focus().redo().run()}
                          >
                            <ArrowUturnRightIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            className={!composeBodyIsRTL ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                            title="Left to right"
                            disabled={sending || !composeEditor}
                            onClick={() => setComposeParagraphDir('ltr')}
                          >
                            <Bars3BottomLeftIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            className={composeBodyIsRTL ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                            title="Right to left"
                            disabled={sending || !composeEditor}
                            onClick={() => setComposeParagraphDir('rtl')}
                          >
                            <Bars3BottomRightIcon className="h-4 w-4" />
                          </button>
                          <span className="mx-0.5 h-6 w-px shrink-0 bg-slate-200" aria-hidden />
                          <select
                            className="h-9 shrink-0 rounded-full border-0 bg-white px-2 text-xs font-medium text-gray-600"
                            title="Text size"
                            disabled={sending || !composeEditor}
                            value={
                              COMPOSE_FONT_SIZES.includes(
                                String(composeEditor?.getAttributes('textStyle').fontSize || '') as (typeof COMPOSE_FONT_SIZES)[number],
                              )
                                ? String(composeEditor?.getAttributes('textStyle').fontSize)
                                : ''
                            }
                            onChange={event => {
                              if (!composeEditor) return;
                              const next = event.target.value;
                              if (!next) {
                                composeEditor.chain().focus().unsetFontSize().run();
                                return;
                              }
                              composeEditor.chain().focus().setFontSize(next).run();
                            }}
                          >
                            <option value="">Size</option>
                            {COMPOSE_FONT_SIZES.map(size => (
                              <option key={size} value={size}>
                                {size.replace('px', '')}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className={composeEditor?.isActive('bold') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                            title="Bold"
                            disabled={sending || !composeEditor}
                            onClick={() => composeEditor?.chain().focus().toggleBold().run()}
                          >
                            <BoldIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            className={composeEditor?.isActive('underline') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                            title="Underline"
                            disabled={sending || !composeEditor}
                            onClick={() => composeEditor?.chain().focus().toggleUnderline().run()}
                          >
                            <UnderlineIcon className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            className={composeEditor?.isActive('highlight') ? COMPOSE_FORMAT_BTN_ACTIVE_CLASS : COMPOSE_FORMAT_BTN_CLASS}
                            title="Highlight"
                            disabled={sending || !composeEditor}
                            onClick={() => {
                              if (!composeEditor) return;
                              composeEditor.chain().focus().toggleHighlight({ color: HIGHLIGHT_YELLOW }).run();
                            }}
                          >
                            <span className="rounded-sm bg-[#fef08a] px-1 text-[11px] font-bold leading-none text-gray-800">A</span>
                          </button>
                          </div>
                      </div>
                    </div>
                    </div>
                    </div>
                  </div>
                </div>,
                document.body
              )}
              
              {/* Lead Contacts Modal */}
              {showComposeContactsModal && createPortal(
                <div className="fixed inset-0 z-[10004] flex items-center justify-center">
                  <div 
                    className="absolute inset-0 bg-black/50" 
                    onClick={() => setShowComposeContactsModal(false)} 
                  />
                  <div className="relative z-10 bg-white rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
                    {/* Modal Header */}
                    <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
                      <div>
                        <h3 className="text-lg font-semibold text-gray-900">Select Contacts</h3>
                        <p className="text-sm text-gray-500">Add contacts from this lead to recipients</p>
                      </div>
                      <button
                        onClick={() => setShowComposeContactsModal(false)}
                        className="btn btn-ghost btn-sm btn-circle"
                      >
                        <XMarkIcon className="w-5 h-5" />
                      </button>
                    </div>
                    
                    {/* Modal Body */}
                    <div className="px-5 py-4 max-h-[320px] overflow-y-auto">
                      {loadingComposeContacts ? (
                        <div className="flex items-center justify-center py-8">
                          <span className="loading loading-spinner loading-md text-primary" />
                          <span className="ml-2 text-gray-500">Loading contacts...</span>
                        </div>
                      ) : composeLeadContacts.length === 0 ? (
                        <div className="text-center py-8 text-gray-500">
                          <UserPlusIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
                          <p>No contacts with email found for this lead</p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {composeLeadContacts.map(contact => {
                            const isSelected = composeSelectedContactIds.has(contact.id);
                            const alreadyAdded = composeToRecipients.includes(contact.email!);
                            
                            return (
                              <div
                                key={contact.id}
                                className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all ${
                                  alreadyAdded 
                                    ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                                    : isSelected 
                                      ? 'bg-purple-50 border-purple-300' 
                                      : 'bg-white border-gray-200 hover:bg-gray-50'
                                }`}
                                onClick={() => !alreadyAdded && toggleComposeContactSelection(contact.id)}
                              >
                                <div className={`w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 ${
                                  alreadyAdded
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
                        {composeSelectedContactIds.size > 0 
                          ? `${composeSelectedContactIds.size} contact(s) selected`
                          : 'Select contacts to add'}
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setShowComposeContactsModal(false)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm text-white"
                          style={{ backgroundColor: '#4218CC' }}
                          onClick={handleAddSelectedComposeContacts}
                          disabled={composeSelectedContactIds.size === 0}
                        >
                          Add Selected
                        </button>
                      </div>
                    </div>
                  </div>
                </div>,
                document.body
              )}
            </>
        </InteractionsEmailModal>,
        document.body
      )}
      {emailImportQueue.length > 0 && createPortal(
        <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => {
              if (!savingEmailImport) setEmailImportQueue([]);
            }}
          />
          <div
            className="relative z-10 w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="email-import-date-title"
          >
            <h3 id="email-import-date-title" className="text-xl font-bold text-gray-900">
              When was this email?
            </h3>
            <p className="mt-1 text-sm text-gray-500">
              {emailImportQueue.length > 1
                ? `Email 1 of ${emailImportQueue.length}. `
                : ''}
              {emailImportQueue[0]?.fields.subject || emailImportQueue[0]?.fileName}
            </p>
            <p className="mt-2 text-sm text-gray-700">
              {emailImportQueue[0]?.fields.direction === 'out' ? 'Sent by us' : 'Received from client'}
              {emailImportQueue[0]?.fields.toLine ? ` · To ${emailImportQueue[0].fields.toLine}` : ''}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold text-gray-800">
                Date
                <input
                  type="date"
                  className="input input-bordered mt-1 w-full"
                  value={emailImportDate}
                  onChange={(event) => setEmailImportDate(event.target.value)}
                />
              </label>
              <label className="block text-sm font-semibold text-gray-800">
                Time
                <input
                  type="time"
                  className="input input-bordered mt-1 w-full"
                  value={emailImportTime}
                  onChange={(event) => setEmailImportTime(event.target.value)}
                />
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={savingEmailImport}
                onClick={() => setEmailImportQueue([])}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingEmailImport || !emailImportDate || !emailImportTime}
                onClick={() => void confirmEmailImportDate()}
              >
                {savingEmailImport ? 'Saving…' : 'Add to timeline'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {contactDrawerOpen && createPortal(
        <div className="fixed inset-0 z-[999] flex">
          {/* Overlay */}
          <div className="fixed inset-0 bg-black/30" onClick={closeContactDrawer} />
          {/* Drawer */}
          <div className="ml-auto w-full max-w-md bg-base-100 h-full shadow-2xl flex flex-col animate-slideInRight z-[999]">
            <div className="flex items-center justify-between p-8 pb-6 flex-shrink-0">
              <h3 className="text-2xl font-bold">Contact Client</h3>
              <button className="btn btn-ghost btn-sm" onClick={closeContactDrawer}>
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>
            <div className="flex flex-col gap-4 flex-1 overflow-y-auto min-h-0 px-8">
              <div>
                <input
                  ref={emailFileInputRef}
                  type="file"
                  accept=".eml,.msg,message/rfc822"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    const picked = Array.from(event.target.files || []);
                    if (picked.length > 0) void importEmailFiles(picked);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-primary w-full"
                  disabled={importingEmailFile}
                  onClick={() => emailFileInputRef.current?.click()}
                >
                  {importingEmailFile ? 'Reading email…' : 'Upload email file'}
                </button>
                <p className="mt-2 text-xs text-gray-500">
                  Outlook .msg or .eml. After it loads, choose the date and time for the timeline. You can also drop the file anywhere on this tab.
                </p>
              </div>
              <div>
                <label className="block font-semibold mb-1">Direction</label>
                <select
                  className="select select-bordered w-full"
                  value={newContact.direction}
                  onChange={e => handleNewContactChange('direction', e.target.value)}
                >
                  <option value="out">We contacted client</option>
                  <option value="in">Client contacted us</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Contact Person (Optional)</label>
                <select
                  className="select select-bordered w-full"
                  value={newContact.contact_id?.toString() || ''}
                  onChange={e => {
                    const contactId = e.target.value ? parseInt(e.target.value) : null;
                    const contact = manualInteractionContacts.find(c => c.id === contactId);
                    handleNewContactChange('contact_id', contactId);
                    handleNewContactChange('contact_name', contact?.name || '');
                  }}
                >
                  <option value="">-- Select Contact (Optional) --</option>
                  {manualInteractionContacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.name}
                      {(contact.phone || contact.mobile) && ` - ${contact.phone || contact.mobile}`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">How to contact</label>
                <select
                  className="select select-bordered w-full"
                  value={newContact.method}
                  onChange={e => handleNewContactChange('method', e.target.value)}
                >
                  {contactMethods.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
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
            <div className="p-8 pt-6 flex justify-end flex-shrink-0 border-t border-base-300">
              <button className="btn btn-primary px-8" onClick={handleSaveContact}>
                Save
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {/* Contact Selector Modal for WhatsApp */}
      {client && (
        <ContactSelectorModal
          isOpen={showContactSelector}
          onClose={() => {
            setShowContactSelector(false);
            setSelectedContactForWhatsApp(null);
          }}
          leadId={isLegacyLead 
            ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
            : client.id}
          leadType={isLegacyLead ? 'legacy' : 'new'}
          leadName={client.name}
          leadNumber={client.lead_number}
          leadEmail={client.email}
          leadPhone={client.phone}
          leadMobile={client.mobile}
          mode="whatsapp"
          onContactSelected={(contact, leadId, leadType) => {
            interactionsDevLog('📞 Contact selected for WhatsApp:', { contact, leadId, leadType });
            // Set the contact in both state and ref (ref is immediate, state is async)
            const contactData = { contact, leadId, leadType };
            selectedContactForWhatsAppRef.current = contactData;
            setSelectedContactForWhatsApp(contactData);
            setShowContactSelector(false);
            // Use requestAnimationFrame to ensure state update is flushed, then open modal
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                interactionsDevLog('🚀 Opening WhatsApp modal with contact:', contactData.contact.name);
                setIsWhatsAppOpen(true);
              });
            });
          }}
        />
      )}
      {/* Contact Selector Modal for Email */}
      {client && (
        <ContactSelectorModal
          isOpen={showContactSelectorForEmail}
          onClose={() => {
            setShowContactSelectorForEmail(false);
            // Don't clear selectedContactForEmail here - it will be cleared when email modal closes
          }}
          leadId={isLegacyLead 
            ? (typeof client.id === 'string' ? client.id.replace('legacy_', '') : String(client.id))
            : client.id}
          leadType={isLegacyLead ? 'legacy' : 'new'}
          leadName={client.name}
          leadNumber={client.lead_number}
          leadEmail={client.email}
          leadPhone={client.phone}
          leadMobile={client.mobile}
          mode="email"
          onContactSelected={(contact, leadId, leadType) => {
            setSelectedContactForEmail({ contact, leadId, leadType });
            setShowContactSelectorForEmail(false);
            setIsEmailModalOpen(true);
          }}
        />
      )}
      {/* WhatsApp Modal */}
      <SchedulerWhatsAppModal
        isOpen={isWhatsAppOpen}
        onClose={() => {
          handleWhatsAppClose();
          setSelectedContactForWhatsApp(null);
          selectedContactForWhatsAppRef.current = null;
        }}
        client={client ? {
          id: client.id,
          name: client.name,
          lead_number: client.lead_number,
          phone: client.phone,
          mobile: client.mobile,
          lead_type: client.lead_type
        } : undefined}
        selectedContact={selectedContactForWhatsApp || selectedContactForWhatsAppRef.current}
        hideContactSelector={true}
        showContactSidebar={true}
        onClientUpdate={async () => {
          // Refresh interactions when WhatsApp messages are updated
          if (onClientUpdate) {
            await onClientUpdate();
          }
          // Trigger re-fetch of interactions by updating a dependency
          // The useEffect with client.id dependency will handle the refresh
        }}
      />
      {/* Email Thread Modal - Removed, using inline modal below instead */}
      {/* Details Drawer for Interactions */}
      {detailsDrawerOpen && activeInteraction && createPortal(
        <div className="fixed inset-0 z-[999] flex">
          {/* Overlay */}
          <div className="fixed inset-0 bg-black/30" onClick={() => setDetailsDrawerOpen(false)} />
          {/* Drawer */}
          <div className="ml-auto w-full max-w-md bg-base-100 h-full shadow-2xl p-8 flex flex-col animate-slideInRight z-[999]">
            <div className="flex items-center justify-between mb-6 flex-shrink-0">
              <h3 className="text-2xl font-bold">Interaction Details</h3>
              <button className="btn btn-ghost btn-sm" onClick={() => setDetailsDrawerOpen(false)}>
                <XMarkIcon className="w-6 h-6" />
              </button>
            </div>
            <div className="flex flex-col gap-4 flex-1 overflow-y-auto min-h-0">
              <div><span className="font-semibold">Type:</span> {activeInteraction.kind}</div>
              <div><span className="font-semibold">Date:</span> {activeInteraction.date} {activeInteraction.time}</div>
              <div><span className="font-semibold">Employee:</span> {activeInteraction.employee}</div>
              {activeInteraction.editable && (
                <>
                  <div>
                    <label className="block font-semibold mb-1">Direction</label>
                    <select
                      className="select select-bordered w-full"
                      value={editData.direction}
                      onChange={e => handleEditChange('direction', e.target.value)}
                    >
                      <option value="out">We contacted client</option>
                      <option value="in">Client contacted us</option>
                    </select>
                  </div>
                  {(activeInteraction.kind === 'call' || activeInteraction.kind === 'call_log') && (
                    <div>
                      <label className="block font-semibold mb-1">Minutes</label>
                      <input
                        type="number"
                        className="input input-bordered w-full"
                        value={editData.length}
                        onChange={e => handleEditChange('length', e.target.value)}
                        min={0}
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-semibold mb-1">Content</label>
                    <textarea
                      className="textarea textarea-bordered w-full min-h-[80px]"
                      value={editData.content}
                      onChange={e => handleEditChange('content', e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Observation</label>
                    <textarea
                      className="textarea textarea-bordered w-full min-h-[60px]"
                      value={editData.observation}
                      onChange={e => handleEditChange('observation', e.target.value)}
                    />
                  </div>
                  <div className="flex gap-2 justify-end mt-4">
                    <button className="btn btn-primary" onClick={handleSave}>Save</button>
                    <button className="btn btn-ghost" onClick={closeDrawer}>Cancel</button>
                  </div>
                </>
              )}
              {/* Show non-editable fields for non-manual interactions */}
              {!activeInteraction.editable && (
                <>
                  <div><span className="font-semibold">Content:</span> {activeInteraction.content}</div>
                  <div><span className="font-semibold">Observation:</span> {activeInteraction.observation}</div>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
      {attachmentsModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-black/50"
              onClick={() => setAttachmentsModalOpen(false)}
              aria-hidden
            />
            <div
              className="relative z-[1001] flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-base-300 bg-base-100 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="lead-attachments-modal-title"
            >
              <div className="flex items-center justify-between gap-3 border-b border-base-300 px-4 py-3 sm:px-5 sm:py-4">
                <div className="flex min-w-0 items-center gap-2">
                  <PaperClipIcon className="h-6 w-6 shrink-0 text-slate-700" />
                  <div className="min-w-0">
                    <h2 id="lead-attachments-modal-title" className="truncate text-lg font-semibold">
                      Email attachments
                    </h2>
                    <p className="text-xs text-base-content/60">
                      {totalLeadEmailAttachmentCount === 0
                        ? 'No file attachments found on this lead yet'
                        : `${totalLeadEmailAttachmentCount} file${totalLeadEmailAttachmentCount === 1 ? '' : 's'} from emails`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-circle btn-ghost btn-sm"
                  onClick={() => setAttachmentsModalOpen(false)}
                  aria-label="Close"
                >
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {leadEmailAttachmentsByType.length === 0 ? (
                  <p className="text-sm text-base-content/70">
                    No non-inline attachments were found on loaded emails for this lead.
                  </p>
                ) : (
                  <div className="flex flex-col gap-5">
                    {leadEmailAttachmentsByType.map((group) => (
                      <section key={group.type} className="min-w-0">
                        <div className="mb-2 flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-base-content">{group.type}</h3>
                          <span className="rounded-full bg-base-200 px-2 py-0.5 text-[11px] font-semibold text-base-content/70">
                            {group.items.length}
                          </span>
                        </div>
                        <ul className="flex flex-col gap-2">
                          {group.items.map((item) => {
                            const sizeLabel = formatAttachmentBytes(item.attachment.sizeInBytes);
                            const isOpening = Boolean(
                              item.attachment.id && downloadingAttachments[item.attachment.id],
                            );
                            const canOpen = Boolean(
                              item.attachment.id ||
                                item.attachment.contentBytes ||
                                item.attachment.content_bytes ||
                                item.attachment.contentUrl,
                            );
                            const dateLabel = item.emailDate
                              ? new Date(item.emailDate).toLocaleString('en-GB', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : null;
                            return (
                              <li key={item.key}>
                                <button
                                  type="button"
                                  className="flex w-full items-center gap-3 rounded-xl border border-base-200 bg-base-200/20 p-3 text-left transition hover:border-base-300 hover:bg-base-200/40 disabled:opacity-60"
                                  onClick={() =>
                                    void handleOpenEmailAttachment(
                                      item.emailId,
                                      item.attachment,
                                      group.items,
                                    )
                                  }
                                  disabled={isOpening || !canOpen}
                                  title={
                                    canOpen
                                      ? `Open ${item.attachment.name}`
                                      : 'Attachment id missing — open the email to view'
                                  }
                                >
                                  {isOpening ? (
                                    <span className="loading loading-spinner loading-sm text-primary" />
                                  ) : (
                                    <DocumentTextIcon className="h-5 w-5 shrink-0 text-blue-600" />
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-medium text-base-content">
                                      {item.attachment.name}
                                    </div>
                                    <div className="mt-0.5 truncate text-xs text-base-content/60">
                                      {item.emailSubject}
                                      {dateLabel ? ` · ${dateLabel}` : ''}
                                      {sizeLabel ? ` · ${sizeLabel}` : ''}
                                    </div>
                                  </div>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
      {flaggedItemsModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-black/50"
              onClick={() => setFlaggedItemsModalOpen(false)}
              aria-hidden
            />
            <div
              className="relative z-[1001] flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl border border-base-300 bg-base-100 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="flagged-items-modal-title"
            >
              <div className="flex items-center justify-between gap-3 border-b border-base-300 px-4 py-3 sm:px-5 sm:py-4">
                <div className="flex min-w-0 items-center gap-2">
                  <FlagIcon className="h-6 w-6 shrink-0 text-amber-600" />
                  <h2 id="flagged-items-modal-title" className="truncate text-lg font-semibold">
                    Flagged on this lead
                  </h2>
                </div>
                <button
                  type="button"
                  className="btn btn-circle btn-ghost btn-sm"
                  onClick={() => setFlaggedItemsModalOpen(false)}
                  aria-label="Close"
                >
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {flaggedTimelineRows.length === 0 && leadFieldFlagMeta.size === 0 && rmqLeadMessageFlags.length === 0 ? (
                  <p className="text-sm text-base-content/70">
                    No flagged items on this lead yet. Use the flag on a message row or on Expert opinion.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {[...leadFieldFlagMeta.entries()]
                      .sort(([a], [b]) => a.localeCompare(b))
                      .map(([key, meta]) => {
                        const typeId = meta?.flagTypeId ?? 1;
                        const typeLabelText = flagTypeLabel(typeId, flagTypes);
                        const flaggedAtIso = meta?.createdAt;
                        const labelUpper = leadFieldFlagLabel(key);
                        const onView =
                          key === 'expert_notes'
                            ? goToFlaggedExpertOpinion
                            : key === 'handler_notes'
                              ? goToFlaggedHandlerOpinion
                              : null;
                        const preview =
                          key === 'expert_notes'
                            ? 'Flagged expert opinion on this lead.'
                            : key === 'handler_notes'
                              ? 'Flagged handler opinion on this lead.'
                              : 'Flagged lead field.';
                        const subline =
                          key === 'expert_notes' || key === 'handler_notes'
                            ? 'Expert tab'
                            : 'Lead field';
                        return (
                          <li
                            key={`leadfield-${key}`}
                            className="relative flex flex-col gap-2 rounded-xl border border-base-200 bg-base-200/30 p-3"
                          >
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-circle absolute right-2 top-2 text-base-content/40 hover:text-base-content/70 hover:bg-base-200/70"
                              onClick={() =>
                                setPendingFlagDelete({
                                  kind: 'lead_field',
                                  leadFieldKey: key,
                                  label: leadFieldFlagLabel(key),
                                })
                              }
                              title="Delete flag"
                              aria-label="Delete flag"
                            >
                              <XMarkIcon className="h-4 w-4" />
                            </button>
                            <div className="flex justify-start">
                              <span className={flagTypeBadgeClass(typeId, flagTypes)}>{typeLabelText}</span>
                            </div>
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                  <span className="text-xs font-medium uppercase tracking-wide text-base-content/60">
                                    {labelUpper}
                                  </span>
                                  <span className="text-xs text-base-content/60">{formatFlaggedAt(flaggedAtIso)}</span>
                                </div>
                                <div className="text-sm text-base-content/80">{subline}</div>
                              </div>
                              <button
                                type="button"
                                className={flaggedModalViewButtonClass}
                                onClick={() => onView?.()}
                                disabled={!onView}
                              >
                                View
                              </button>
                            </div>
                            <p className="line-clamp-3 break-words text-sm text-base-content/90">{preview}</p>
                            <div className="flex flex-row flex-wrap items-baseline justify-start gap-x-2 border-t border-base-300/50 pt-2 text-xs text-base-content/60">
                              <span>
                                <span className="font-medium">Flagged by</span>{' '}
                                {userFullName ?? userEmail ?? 'You'}
                              </span>
                              <span className="text-base-content/35" aria-hidden>
                                ·
                              </span>
                              <span>
                                <span className="font-medium">At</span> {formatFlaggedAt(flaggedAtIso)}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    {flaggedTimelineRows.map((row) => {
                      const t = interactionRowToConversationFlag(row, isLegacyLead);
                      const flagKey = t ? conversationFlagKey(t) : null;
                      const flagMeta = flagKey ? conversationFlagMeta.get(flagKey) : undefined;
                      const flaggedAtIso = flagMeta?.createdAt;
                      const label = t ? conversationChannelLabel(t.conversation_channel) : row.kind;
                      const raw =
                        row.subject?.trim() ||
                        row.body_preview?.trim() ||
                        extractVisibleText(row.content) ||
                        row.content ||
                        '';
                      const preview =
                        raw.length > 160 ? `${raw.slice(0, 160)}…` : raw || '—';
                      const typeId = flagMeta?.flagTypeId ?? 1;
                      const typeLabelText = flagTypeLabel(typeId, flagTypes);
                      return (
                        <li
                          key={`${row.kind}-${row.id}`}
                          className="relative flex flex-col gap-2 rounded-xl border border-base-200 bg-base-200/30 p-3"
                        >
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs btn-circle absolute right-2 top-2 text-base-content/40 hover:text-base-content/70 hover:bg-base-200/70"
                            onClick={() =>
                              setPendingFlagDelete({
                                kind: 'conversation',
                                row,
                                label:
                                  conversationChannelLabel(
                                    interactionRowToConversationFlag(row, isLegacyLead)?.conversation_channel as any
                                  ) || String(row.kind || 'Conversation'),
                              })
                            }
                            title="Delete flag"
                            aria-label="Delete flag"
                          >
                            <XMarkIcon className="h-4 w-4" />
                          </button>
                          <div className="flex justify-start">
                            <span className={flagTypeBadgeClass(typeId, flagTypes)}>{typeLabelText}</span>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="text-xs font-medium uppercase tracking-wide text-base-content/60">
                                  {label}
                                </span>
                                <span className="text-xs text-base-content/60">
                                  {row.date} · {row.time}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              className={flaggedModalViewButtonClass}
                              onClick={() => scrollToFlaggedRow(row)}
                            >
                              View
                            </button>
                          </div>
                          <p className="line-clamp-3 break-words text-sm text-base-content/90">{preview}</p>
                          <div className="flex flex-row flex-wrap items-baseline justify-start gap-x-2 border-t border-base-300/50 pt-2 text-xs text-base-content/60">
                            <span>
                              <span className="font-medium">Flagged by</span>{' '}
                              {userFullName ?? userEmail ?? 'You'}
                            </span>
                            <span className="text-base-content/35" aria-hidden>
                              ·
                            </span>
                            <span>
                              <span className="font-medium">At</span> {formatFlaggedAt(flaggedAtIso)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                    {rmqLeadMessageFlags.map(rmqRow => {
                      const typeId = rmqRow.flag_type ?? 1;
                      const typeLabelText = flagTypeLabel(typeId, flagTypes);
                      const raw = (rmqRow._messagePreview || '').trim();
                      const preview =
                        raw.length > 160 ? `${raw.slice(0, 160)}…` : raw || '—';
                      const canDelete = Boolean(publicUserId && rmqRow.user_id === publicUserId);
                      return (
                        <li
                          key={`rmq-flag-${rmqRow.id}`}
                          className="relative flex flex-col gap-2 rounded-xl border border-base-200 bg-base-200/30 p-3"
                        >
                          {canDelete ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-circle absolute right-2 top-2 text-base-content/40 hover:text-base-content/70 hover:bg-base-200/70"
                              onClick={() =>
                                setPendingFlagDelete({
                                  kind: 'rmq',
                                  flagId: rmqRow.id,
                                  label: 'RMQ message',
                                })
                              }
                              title="Delete flag"
                              aria-label="Delete flag"
                            >
                              <XMarkIcon className="h-4 w-4" />
                            </button>
                          ) : null}
                          <div className="flex justify-start">
                            <span className={flagTypeBadgeClass(typeId, flagTypes)}>{typeLabelText}</span>
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="text-xs font-medium uppercase tracking-wide text-base-content/60">
                                  RMQ
                                </span>
                                <span className="text-xs text-base-content/60">
                                  {formatFlaggedAt(rmqRow.created_at)}
                                </span>
                              </div>
                              <div className="text-sm text-base-content/80">Chat message</div>
                            </div>
                            <button
                              type="button"
                              className={flaggedModalViewButtonClass}
                              onClick={() => openRmqFlaggedMessage(rmqRow)}
                            >
                              View
                            </button>
                          </div>
                          <p className="line-clamp-3 break-words text-sm text-base-content/90">{preview}</p>
                          <div className="flex flex-row flex-wrap items-baseline justify-start gap-x-2 border-t border-base-300/50 pt-2 text-xs text-base-content/60">
                            <span>
                              <span className="font-medium">Flagged by</span> {rmqFlaggerDisplayName(rmqRow)}
                            </span>
                            <span className="text-base-content/35" aria-hidden>
                              ·
                            </span>
                            <span>
                              <span className="font-medium">At</span> {formatFlaggedAt(rmqRow.created_at)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {pendingFlagDelete &&
        createPortal(
          <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-black/50"
              onClick={() => setPendingFlagDelete(null)}
              aria-hidden
            />
            <div
              className="relative z-[1101] w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-delete-flag-title"
            >
              <div className="flex items-start justify-between gap-3 border-b border-base-300 px-4 py-3">
                <h3 id="confirm-delete-flag-title" className="text-base font-semibold">
                  Delete flag?
                </h3>
                <button
                  type="button"
                  className="btn btn-circle btn-ghost btn-sm"
                  onClick={() => setPendingFlagDelete(null)}
                  aria-label="Close"
                >
                  <XMarkIcon className="h-5 w-5" />
                </button>
              </div>
              <div className="px-4 py-4 text-sm text-base-content/80">
                Are you sure you want to delete this flag{pendingFlagDelete.label ? ` (“${pendingFlagDelete.label}”)` : ''}?
              </div>
              <div className="flex justify-end gap-2 border-t border-base-300 px-4 py-3">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPendingFlagDelete(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-error btn-sm"
                  onClick={() => {
                    const p = pendingFlagDelete;
                    setPendingFlagDelete(null);
                    if (!p) return;
                    if (p.kind === 'lead_field') {
                      void deleteLeadFieldFlag(p.leadFieldKey);
                      return;
                    }
                    if (p.kind === 'rmq') {
                      void (async () => {
                        const { error } = await deleteRmqMessageLeadFlag(supabase, p.flagId);
                        if (error) {
                          toast.error(error.message);
                          return;
                        }
                        toast.success('Flag removed');
                        setRmqLeadMessageFlags(prev => prev.filter(x => x.id !== p.flagId));
                      })();
                      return;
                    }
                    void deleteConversationFlag(p.row);
                  }}
                >
                  Confirm
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
      <DocumentViewerModal
        isOpen={attachmentViewerOpen && attachmentViewerDocs.length > 0}
        onClose={closeAttachmentViewer}
        documents={attachmentViewerDocs}
        initialIndex={attachmentViewerIndex}
      />
      <EmailSentSuccessModal
        open={showEmailSentModal}
        onClose={() => setShowEmailSentModal(false)}
        recipient={client?.email}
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
        leadId={resolveLeadIdForComposeAi(client)?.leadId ?? null}
        leadNumber={
          client?.lead_number != null
            ? String(client.lead_number)
            : client?.id != null
              ? String(client.id).replace(/^legacy_/i, '')
              : null
        }
        isLegacy={resolveLeadIdForComposeAi(client)?.isLegacy}
        quickActions={EMAIL_AI_QUICK_ACTIONS}
        onQuickAction={(prompt) => void handleApplyEmailAiChat(prompt)}
        selectionScopeText={emailAiScopeSelection?.text || null}
        onClearSelectionScope={clearEmailAiSelectionScope}
      />
    </div>
  );
};

export default InteractionsTab; 