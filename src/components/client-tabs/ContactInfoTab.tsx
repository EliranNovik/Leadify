import React, { useState, useEffect, Fragment, useLayoutEffect, useMemo, useRef, startTransition } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';
import { useRealtimeRefresh, type RealtimeChangePayload } from '../../hooks/useRealtimeRefresh';
import { ClientTabProps } from '../../types/client';
import { UserIcon, PhoneIcon, EnvelopeIcon, PlusIcon, MinusIcon, DocumentTextIcon, XMarkIcon, PencilSquareIcon, CheckIcon, TrashIcon, FolderOpenIcon, ClipboardDocumentIcon, EllipsisHorizontalIcon, ArchiveBoxIcon } from '@heroicons/react/24/outline';
import { supabase } from '../../lib/supabase';
import { createPortal } from 'react-dom';
import SignaturePad from 'react-signature-canvas';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { fetchContractTypeBySlug } from '../../lib/contractTypes';
import { archiveAndAmendContract } from '../../lib/contractArchive';
import { EditorContent, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TextAlign } from '@tiptap/extension-text-align';
import { Highlight } from '@tiptap/extension-highlight';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import { FontFamily } from '@tiptap/extension-font-family';
import { FontSize } from '@tiptap/extension-font-size';
import CallOptionsModal from '../CallOptionsModal';
import DocumentModal from '../DocumentModal';
import { CLIENT_HEADER_ONEDRIVE_SUBFOLDER } from '../../lib/leadOneDrivePaths';
import { getFrontendBaseUrl } from '../../lib/api';
import ContactProfileAvatar from '../ContactProfileAvatar';
import { useContactProfileImageUrls } from '../../hooks/useContactProfileImageUrls';
import { ClientTabPageHeader } from './ClientTabPageHeader';
import { normalizePhoneForStorage } from '../../lib/whatsappPhone';
import ContactPoaSection from '../poa/ContactPoaSection';

// Function to clean HTML content and make it readable
const cleanHtmlContent = (html: string): string => {
  if (!html) return '';

  // Create a temporary div to parse HTML
  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;

  // Get text content and clean it up
  let text = tempDiv.textContent || tempDiv.innerText || '';

  // Clean up common HTML artifacts and formatting
  text = text
    .replace(/\s+/g, ' ') // Replace multiple spaces with single space
    .replace(/\n\s*\n/g, '\n\n') // Replace multiple newlines with double newlines
    .replace(/^\s+|\s+$/g, '') // Trim whitespace
    .replace(/{{text}}/g, '_____________') // Replace placeholders with underscores
    .replace(/{{sig}}/g, '_____________') // Replace signature placeholder
    .replace(/{{date}}/g, '_____________') // Replace date placeholder
    .replace(/{{client_name}}/g, '_____________') // Replace client name placeholder
    .replace(/{{price_per_applicant}}/g, '_____________') // Replace price placeholder
    .replace(/{{payment_plan_row}}/g, '_____________') // Replace payment plan placeholder
    .replace(/\s*:\s*/g, ': ') // Clean up colons
    .replace(/\s*\.\s*/g, '. ') // Clean up periods
    .replace(/\s*,\s*/g, ', ') // Clean up commas
    .replace(/\s*\(\s*/g, ' (') // Clean up opening parentheses
    .replace(/\s*\)\s*/g, ') ') // Clean up closing parentheses
    .replace(/\s*-\s*/g, ' - ') // Clean up dashes
    .replace(/\s*;\s*/g, '; ') // Clean up semicolons
    .replace(/\s*\n\s*/g, '\n') // Clean up newlines
    .replace(/\n{3,}/g, '\n\n') // Limit consecutive newlines to 2
    .trim();

  return text;
};

// Helper function to process HTML for editing with consistent styling
const processHtmlForEditing = (html: string): string => {
  if (!html) return '';

  // First, convert any existing lines (_____________) in styled spans back to placeholders
  // This handles cases where the contract was saved with lines instead of placeholders
  let processed = html.replace(/<span[^>]*style="[^"]*border: 2px solid #10b981[^"]*"[^>]*>_____________<\/span>/g, '{{text}}');

  // Also handle plain lines that appear in paragraph text (common pattern: ": _____________")
  // Convert plain _____________ that appear after colons or in form contexts back to placeholders
  processed = processed.replace(/(:\s*)_____________(\s*)/g, '$1{{text}}$2');

  // Handle lines that appear as standalone text (without specific context)
  // Look for patterns like "_____________" that are clearly placeholders (between tags or after spaces)
  processed = processed.replace(/([>\s])_____________([\s<])/g, '$1{{text}}$2');

  // Replace placeholders with styled input fields and signature pads
  // Add unique IDs to each input field for tracking
  let textFieldCounter = 0;
  processed = processed
    .replace(/\{\{text\}\}/g, () => {
      const id = `text-field-${textFieldCounter++}`;
      return `<span class="text-field-wrapper" data-field-id="${id}" style="display: inline-block; position: relative; margin: 0 4px;">
        <input type="text" class="inline-input" id="${id}" data-field-type="text" style="border: 2px solid #3b82f6; border-radius: 6px; padding: 4px 8px; margin: 0 4px; min-width: 150px; font-family: inherit; font-size: 14px; background: #ffffff; color: #374151; box-shadow: 0 1px 3px rgba(0,0,0,0.1);" placeholder="Enter text..." />
        <button type="button" class="text-field-remove-btn" data-field-id="${id}" style="position: absolute; top: -8px; right: -8px; width: 20px; height: 20px; border-radius: 50%; background: #ef4444; color: white; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 12px; line-height: 1; padding: 0; box-shadow: 0 2px 4px rgba(0,0,0,0.2);" title="Remove field">−</button>
      </span>`;
    })
    .replace(/\{\{sig\}\}/g, '<div class="signature-pad" style="display: inline-block; border: 2px dashed #3b82f6; border-radius: 6px; padding: 12px; margin: 0 4px; min-width: 180px; min-height: 50px; background: #f8fafc; cursor: pointer; text-align: center; font-size: 14px; color: #6b7280; font-weight: 500;">Click to sign</div>');

  return processed;
};

// Helper function to process signed contract HTML for display (replaces placeholders with filled values)
const processSignedContractHtml = (html: string, signedDate?: string): string => {
  if (!html) return '';

  let processed = html;

  // STEP 1: Extract ALL base64 signature data first (before any cleanup)
  const base64Matches: string[] = [];
  const base64Regex = /data:image\/png;base64,[A-Za-z0-9+/=]+/gi;
  let match;
  while ((match = base64Regex.exec(html)) !== null) {
    if (!base64Matches.includes(match[0])) {
      base64Matches.push(match[0]);
    }
  }

  // STEP 2: Remove ALL img tags completely (including broken ones)
  // This handles both properly formed and broken img tags
  processed = processed.replace(/<img[^>]*>/gi, '');
  // Also remove any broken img tag fragments
  processed = processed.replace(/<img[^<]*/gi, '');
  processed = processed.replace(/img[^>]*>/gi, '');
  // Remove any orphaned attributes that might look like img tags
  processed = processed.replace(/src\s*=\s*["']data:image[^"']*["'][^>]*/gi, '');
  processed = processed.replace(/alt\s*=\s*["']Signature["'][^>]*/gi, '');
  processed = processed.replace(/class\s*=\s*["']user-input["'][^>]*/gi, '');

  // STEP 3: Insert proper img tags for each base64 signature found
  base64Matches.forEach((base64Data, index) => {
    const imgTag = `<img src="${base64Data}" style="display: inline-block; vertical-align: middle; border: 2px solid #10b981; border-radius: 6px; padding: 4px; margin: 0 4px; background-color: #f0fdf4; max-width: 200px; max-height: 80px; object-fit: contain;" alt="Signature" />`;

    // Priority 1: Replace {{sig}} placeholder (this is the correct location at the bottom)
    if (processed.includes('{{sig}}')) {
      processed = processed.replace('{{sig}}', imgTag);
    } else {
      // Priority 2: Look for "חתימת הלקוח" (Client Signature) - this should be at the bottom
      const clientSigIndex = processed.search(/חתימת\s+הלקוח|Client\s+Signature/i);
      if (clientSigIndex !== -1) {
        // Find the end of the paragraph/tag containing "חתימת הלקוח" and insert after it
        // Look for the closing tag after the signature text
        let insertPos = processed.indexOf('</p>', clientSigIndex);
        if (insertPos === -1) {
          insertPos = processed.indexOf('</div>', clientSigIndex);
        }
        if (insertPos === -1) {
          insertPos = processed.indexOf('>', clientSigIndex);
          if (insertPos !== -1) insertPos += 1;
        } else {
          insertPos += 4; // Move past </p> or </div>
        }

        if (insertPos === -1 || insertPos < clientSigIndex) {
          // Fallback: insert right after the signature text
          insertPos = clientSigIndex + 20; // Approximate length of "חתימת הלקוח"
        }

        processed = processed.substring(0, insertPos) + ' ' + imgTag + processed.substring(insertPos);
      } else {
        // Priority 3: Find the LAST occurrence of "חתימת" in the document (should be at bottom)
        let lastSigIndex = -1;
        let searchIndex = 0;
        while (true) {
          const found = processed.indexOf('חתימת', searchIndex);
          if (found === -1) break;
          lastSigIndex = found;
          searchIndex = found + 1;
        }

        if (lastSigIndex !== -1) {
          // Found last occurrence - insert after the paragraph containing it
          let insertPos = processed.indexOf('</p>', lastSigIndex);
          if (insertPos === -1) {
            insertPos = processed.indexOf('</div>', lastSigIndex);
          }
          if (insertPos === -1) {
            insertPos = processed.indexOf('>', lastSigIndex);
            if (insertPos !== -1) insertPos += 1;
          } else {
            insertPos += 4;
          }

          if (insertPos === -1 || insertPos < lastSigIndex) {
            insertPos = lastSigIndex + 10;
          }

          processed = processed.substring(0, insertPos) + ' ' + imgTag + processed.substring(insertPos);
        } else {
          // Last resort: append at the very end, before any closing tags
          // Find the last </p> or </div> and insert before it
          const lastP = processed.lastIndexOf('</p>');
          const lastDiv = processed.lastIndexOf('</div>');
          const lastTag = Math.max(lastP, lastDiv);

          if (lastTag !== -1) {
            processed = processed.substring(0, lastTag) + ' ' + imgTag + processed.substring(lastTag);
          } else {
            // No closing tags found, just append at the end
            processed += ' ' + imgTag;
          }
        }
      }
    }
  });

  // Replace {{date}} placeholders with the actual signed date (if available)
  if (signedDate) {
    const formattedDate = new Date(signedDate).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
    processed = processed.replace(/\{\{date\}\}/g, `<span style="display: inline-block; vertical-align: middle; border: 2px solid #10b981; border-radius: 6px; padding: 4px 8px; margin: 0 4px; min-width: 150px; background-color: #f0fdf4; color: #065f46; font-weight: bold;">${formattedDate}</span>`);
  } else {
    // If no date provided, show placeholder
    processed = processed.replace(/\{\{date\}\}/g, '<span style="display: inline-block; vertical-align: middle; border: 2px solid #10b981; border-radius: 6px; padding: 4px 8px; margin: 0 4px; min-width: 150px; background-color: #f0fdf4; color: #065f46; font-weight: bold;">_____________</span>');
  }

  // Replace {{text}} placeholders with styled filled text
  processed = processed.replace(/\{\{text\}\}/g, '<span style="display: inline-block; vertical-align: middle; border: 2px solid #10b981; border-radius: 6px; padding: 4px 8px; margin: 0 4px; min-width: 150px; background-color: #f0fdf4; color: #065f46; font-weight: bold;">_____________</span>');

  // Replace {{sig}} placeholders with signature image display (only if not already replaced by base64)
  processed = processed.replace(/\{\{sig\}\}/g, '<div style="display: inline-block; vertical-align: middle; border: 2px solid #10b981; border-radius: 6px; padding: 4px; margin: 0 4px; background-color: #f0fdf4; min-width: 200px; min-height: 80px; display: flex; align-items: center; justify-content: center;"><span style="color: #065f46; font-size: 12px;">✓ Signed</span></div>');

  return processed;
};

// Helper function to get current tier key based on applicant count
const getCurrentTierKey = (count: number) => {
  if (count === 1) return '1';
  if (count === 2) return '2';
  if (count === 3) return '3';
  if (count >= 4 && count <= 7) return '4-7';
  if (count >= 8 && count <= 9) return '8-9';
  if (count >= 10 && count <= 15) return '10-15';
  return '16+';
};

interface ContactEntry {
  id: number;
  name: string;
  mobile: string;
  phone: string;
  email: string;
  id_passport?: string;
  address?: string;
  country_id?: number | null;
  portal_profile_image_path?: string | null;
  isMain?: boolean;
  isEditing?: boolean;
}

const CONTACT_INFO_CACHE_KEY_PREFIX = 'contactInfoTab_contacts_';

function getContactInfoCacheKey(clientId: string | number): string {
  return `${CONTACT_INFO_CACHE_KEY_PREFIX}${String(clientId)}`;
}

function restoreContactInfoCache(clientId: string | number): ContactEntry[] | null {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(getContactInfoCacheKey(clientId)) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ContactEntry[];
    if (Array.isArray(parsed) && parsed.length >= 0) return parsed;
    return null;
  } catch {
    return null;
  }
}

function persistContactInfoCache(clientId: string | number, contacts: ContactEntry[]): void {
  try {
    sessionStorage.setItem(getContactInfoCacheKey(clientId), JSON.stringify(contacts));
  } catch {
    // ignore
  }
}

function normalizeContactAddress(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const text = value.trim();
    return !text || text === '---' ? '' : text;
  }
  if (typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return [row.street, row.line1, row.address, row.city, row.zip]
      .map((part) => String(part || '').trim())
      .filter((part) => part && part !== '---')
      .join(', ');
  }
  return '';
}

function contactAddressForSave(value: unknown): string | null {
  return normalizeContactAddress(value) || null;
}

const TEMP_CONTACT_ID_THRESHOLD = 1_000_000_000_000;

function isTempContactId(id: number): boolean {
  return id > TEMP_CONTACT_ID_THRESHOLD;
}

function mergeFetchedContactContracts(
  prev: { [id: number]: { id: string; name: string; status: string; signed_at?: string; isLegacy?: boolean; contractHtml?: string; signedContractHtml?: string; public_token?: string } | null },
  incomingMap: { [id: number]: { id: string; name: string; status: string; signed_at?: string; isLegacy?: boolean; contractHtml?: string; signedContractHtml?: string; public_token?: string } | null },
  liveContractIds?: Set<string>,
) {
  const merged = { ...prev };
  Object.keys(incomingMap).forEach((contactId) => {
    const contactIdNum = Number(contactId);
    const incoming = incomingMap[contactIdNum];
    const existing = prev[contactIdNum];
    if (incoming && incoming.status === 'signed') {
      merged[contactIdNum] = incoming;
      return;
    }
    if (existing?.status === 'signed' && (!incoming || incoming.status !== 'signed')) {
      // A cached signed contract normally wins over a racey empty fetch, but not once
      // the server stops listing it as live — that means it was archived or deleted.
      if (!liveContractIds || liveContractIds.has(existing.id)) return;
    }
    if (incoming != null || !existing) {
      merged[contactIdNum] = incoming;
    }
  });
  return merged;
}
function mergeFetchedContactsWithLocalEdits(
  serverContacts: ContactEntry[],
  currentContacts: ContactEntry[],
): ContactEntry[] {
  const localEdits = currentContacts.filter((c) => c.isEditing);
  if (localEdits.length === 0) return serverContacts;

  const merged = serverContacts.map((serverContact) => {
    const local = localEdits.find((c) => c.id === serverContact.id);
    return local ?? serverContact;
  });

  const unsavedDrafts = localEdits.filter(
    (c) => isTempContactId(c.id) && !merged.some((m) => m.id === c.id),
  );

  return unsavedDrafts.length > 0 ? [...merged, ...unsavedDrafts] : merged;
}

type ArchivedContractInfo = {
  id: string;
  name: string;
  status: string;
  signed_at?: string;
  archived_at?: string;
  isLegacy?: boolean;
  // Legacy contracts carry their body inline; needed to open them from the archived list.
  contractHtml?: string;
  signedContractHtml?: string;
  public_token?: string;
};

interface ContractTemplate {
  id: string;
  name: string;
  content: any;
  default_pricing_tiers?: { [key: string]: number }; // Legacy
  default_pricing_tiers_usd?: { [key: string]: number }; // USD/GBP/EUR pricing tiers
  default_pricing_tiers_nis?: { [key: string]: number }; // NIS pricing tiers
  default_currency?: string;
  default_country?: string;
  sourceTable?: 'contract_templates' | 'misc_contracttemplate'; // Track which table template came from
}

// Helper to render TipTap JSON as React elements, with support for dynamic fields in 'View as Client' mode
const renderTiptapContent = (content: any, keyPrefix = '', asClient = false, signaturePads?: { [key: string]: any }): React.ReactNode => {
  if (!content) return null;
  if (Array.isArray(content)) {
    return content.map((n, i) => renderTiptapContent(n, keyPrefix + '-' + i, asClient, signaturePads));
  }
  if (content.type === 'text') {
    let text = content.text;
    if (asClient && text) {
      // Split text by {{text}} and {{signature}} placeholders
      const parts = [];
      let lastIndex = 0;
      const regex = /({{text}}|{{signature}})/g;
      let match;
      let partIdx = 0;
      while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIndex) {
          // Normal text before the placeholder
          const normalText = text.slice(lastIndex, match.index);
          parts.push(normalText);
        }
        // Placeholder
        if (match[1] === '{{text}}') {
          parts.push(
            <input
              key={keyPrefix + '-input-' + partIdx}
              className="input input-bordered input-sm mx-1"
              placeholder="Enter text"
              style={{ minWidth: 80, display: 'inline-block' }}
            />
          );
        } else if (match[1] === '{{signature}}') {
          parts.push(
            <span
              key={keyPrefix + '-sig-' + partIdx}
              style={{ display: 'inline-block', minWidth: 180, minHeight: 60, border: '1px solid #ccc', borderRadius: 8, background: '#f9f9f9', margin: '0 8px', verticalAlign: 'middle' }}
            >
              <SignaturePad
                ref={(ref) => {
                  if (ref && signaturePads) signaturePads[keyPrefix + '-sig-' + partIdx] = ref;
                }}
                penColor="#3b28c7"
                backgroundColor="#f9f9f9"
                canvasProps={{ width: 180, height: 60, style: { display: 'block', borderRadius: 8 } }}
              />
            </span>
          );
        }
        lastIndex = match.index + match[1].length;
        partIdx++;
      }
      if (lastIndex < text.length) {
        parts.push(text.slice(lastIndex));
      }
      // If marks are present, wrap the whole thing
      if (content.marks && content.marks.length > 0) {
        return content.marks.reduce((acc: any, mark: any) => {
          if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
          if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
          if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
          if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
          return acc;
        }, parts);
      }
      return parts;
    }
    // Not in client view, render as before
    if (content.marks && content.marks.length > 0) {
      return content.marks.reduce((acc: any, mark: any) => {
        if (mark.type === 'bold') return <b key={keyPrefix}>{acc}</b>;
        if (mark.type === 'italic') return <i key={keyPrefix}>{acc}</i>;
        if (mark.type === 'underline') return <u key={keyPrefix}>{acc}</u>;
        if (mark.type === 'strike') return <s key={keyPrefix}>{acc}</s>;
        return acc;
      }, text);
    }
    return text;
  }
  switch (content.type) {
    case 'paragraph':
      return <p key={keyPrefix}>{renderTiptapContent(content.content, keyPrefix + '-p', asClient, signaturePads)}</p>;
    case 'heading':
      const level = content.attrs?.level || 1;
      const headingTags = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
      const HeadingTag = headingTags[Math.max(0, Math.min(5, level - 1))] || 'h1';
      return React.createElement(
        HeadingTag,
        { key: keyPrefix },
        renderTiptapContent(content.content, keyPrefix + '-h', asClient, signaturePads)
      );
    case 'bulletList':
      return <ul key={keyPrefix}>{renderTiptapContent(content.content, keyPrefix + '-ul', asClient, signaturePads)}</ul>;
    case 'orderedList':
      return <ol key={keyPrefix}>{renderTiptapContent(content.content, keyPrefix + '-ol', asClient, signaturePads)}</ol>;
    case 'listItem':
      return <li key={keyPrefix}>{renderTiptapContent(content.content, keyPrefix + '-li', asClient, signaturePads)}</li>;
    case 'blockquote':
      return <blockquote key={keyPrefix}>{renderTiptapContent(content.content, keyPrefix + '-bq', asClient, signaturePads)}</blockquote>;
    case 'horizontalRule':
      return <hr key={keyPrefix} />;
    case 'hardBreak':
      return <br key={keyPrefix} />;
    default:
      return renderTiptapContent(content.content, keyPrefix + '-d', asClient, signaturePads);
  }
};

const ContactInfoTab: React.FC<ClientTabProps> = ({ client, onClientUpdate }) => {
  const navigate = useNavigate();

  // Holds the latest silent contacts reload so the realtime subscription can call it regardless of
  // where fetchContacts is declared below.
  const fetchContactsRef = useRef<(() => Promise<void> | void) | null>(null);
  // Track completed contract fetches; cleared on lead change / realtime so we can refetch.
  const contractsFetchedRef = useRef<Set<string>>(new Set());
  const [contractsRefreshKey, setContractsRefreshKey] = useState(0);

  // Live updates: when a contact is linked/unlinked/reassigned for this lead, refresh the contacts
  // list in place. Direct edits on leads_contact field values are also picked up on window focus
  // (the hook refreshes on focus/visibility), keeping noise low without missing changes.
  useRealtimeRefresh({
    channelName: `contact-info-tab-${client?.id ?? 'none'}`,
    enabled: !!client?.id,
    tables: (() => {
      const leadIdRaw = String(client?.id ?? '');
      const leadIdStripped = leadIdRaw.replace(/^legacy_/, '').toLowerCase();
      const matchLead = (payload: RealtimeChangePayload) => {
        const row = payload?.new ?? payload?.old;
        if (!row) return true;
        const r = row as Record<string, unknown>;
        const candidates = [r.lead_id, r.newlead_id];
        if (candidates.every((c) => c == null)) return true;
        return candidates.some((c) => {
          if (c == null) return false;
          const s = String(c).toLowerCase();
          return s === leadIdStripped || s === leadIdRaw.toLowerCase();
        });
      };
      const matchContract = (payload: RealtimeChangePayload) => {
        const row = payload?.new ?? payload?.old;
        if (!row) return true;
        const r = row as Record<string, unknown>;
        const clientId = r.client_id == null ? '' : String(r.client_id).toLowerCase();
        const legacyId = r.legacy_id == null ? '' : String(r.legacy_id).toLowerCase();
        return (
          clientId === leadIdRaw.toLowerCase() ||
          legacyId === leadIdStripped ||
          legacyId === leadIdRaw.toLowerCase()
        );
      };
      return [
        { table: 'lead_leadcontact', event: '*' as const, match: matchLead },
        { table: 'contracts', event: '*' as const, match: matchContract },
      ];
    })(),
    onChange: () => {
      // Contract HTML is stored on lead_leadcontact for legacy leads — invalidate so we refetch.
      contractsFetchedRef.current.clear();
      setContractsRefreshKey((k) => k + 1);
      void fetchContactsRef.current?.();
    },
  });

  // Start empty so we never fetch contracts against a fake placeholder contact (id: 1).
  // Contacts are loaded from the DB (or cache) in the effect below.
  const [contacts, setContacts] = useState<ContactEntry[]>([]);
  const contactProfileImageUrls = useContactProfileImageUrls(
    contacts.map((c) => c.portal_profile_image_path),
  );

  const [isEditingMainContact, setIsEditingMainContact] = useState(false);
  const [editedMainContact, setEditedMainContact] = useState({
    name: client.name || '',
    mobile: client.mobile || '',
    phone: client.phone || '',
    email: client.email || '',
    id_passport: '',
    address: '',
    country_id: null as number | null
  });


  // Persist contracts in sessionStorage so they don't reload when switching tabs
  const [contactContracts, setContactContracts] = usePersistedState<{ [id: number]: { id: string; name: string; status: string; signed_at?: string; isLegacy?: boolean; contractHtml?: string; signedContractHtml?: string; public_token?: string } | null }>(
    `contactContracts_${client?.id}`,
    {},
    { storage: 'sessionStorage', retainOnPageRefresh: true }
  );
  // Archived contracts are listed separately, under the live documents.
  const [archivedContracts, setArchivedContracts] = useState<{ [id: number]: ArchivedContractInfo[] }>({});
  const [archivingContractId, setArchivingContractId] = useState<string | null>(null);
  const [contractTemplates, setContractTemplates] = useState<ContractTemplate[]>([]);

  const [viewingContract, setViewingContract] = useState<{ id: string; mode: 'view' | 'edit'; contractHtml?: string; signedContractHtml?: string; status?: string; public_token?: string; signed_at?: string } | null>(null);

  // State for 'View as Client' mode in contract modal
  const [viewAsClient, setViewAsClient] = useState(false);
  const [signaturePads, setSignaturePads] = useState<{ [key: string]: any }>({});

  // State for contract creation (template-only)
  const [showContractCreation, setShowContractCreation] = useState(false);
  const [contractForm, setContractForm] = useState({
    selectedTemplateId: '',
    contactId: null as number | null,
  });
  const [templateSearchQuery, setTemplateSearchQuery] = useState('');
  const [showTemplateDropdown, setShowTemplateDropdown] = useState(false);

  // State to track contract status
  const [contractStatuses, setContractStatuses] = useState<{ [id: string]: { status: string; signed_at?: string } }>({});

  /** Lead number string for Case documents / Contract folder (same derivation as ClientHeader). */
  const docsLeadNumber = useMemo(() => {
    const fromLead = String(client.lead_number ?? '').trim();
    const manualId = String((client as any)?.manual_id ?? '').trim();
    return fromLead || manualId;
  }, [client.lead_number, client]);

  const [physicalContractDocsModalOpen, setPhysicalContractDocsModalOpen] = useState(false);
  const [openContactMenuId, setOpenContactMenuId] = useState<string | number | null>(null);
  const [openContractMenuId, setOpenContractMenuId] = useState<string | null>(null);
  const [openDocsAddMenuId, setOpenDocsAddMenuId] = useState<string | number | null>(null);
  const poaOpenCreateByContactRef = useRef<Record<number, (() => void) | undefined>>({});

  const documentStatusBadgeClass = (status: string) => {
    const s = (status || '').toLowerCase();
    const palette: Record<string, string> = {
      draft: 'bg-amber-50 text-amber-700',
      signed: 'bg-violet-50 text-violet-700',
      pending: 'bg-sky-50 text-sky-700',
      sent: 'bg-sky-50 text-sky-700',
      viewed: 'bg-amber-50 text-amber-700',
      cancelled: 'bg-rose-50 text-rose-600',
      expired: 'bg-gray-100 text-gray-500',
    };
    return `inline-flex items-center h-6 px-2.5 rounded-full text-xs font-semibold capitalize ${
      palette[s] || 'bg-gray-100 text-gray-600'
    }`;
  };

  const displayContactValue = (value?: string | null) => {
    const v = (value || '').trim();
    if (!v || v === '---') return '-';
    return v;
  };

  const isContactEditing = (contact: ContactEntry) =>
    (contact.isMain && isEditingMainContact) || !!contact.isEditing;

  /** Lead identifiers used when creating a POA (new lead UUID vs legacy numeric id). */
  const poaLeadIds = useMemo(() => {
    const isLegacy = client?.lead_type === 'legacy' || String(client?.id ?? '').startsWith('legacy_');
    if (isLegacy) {
      const legacyNum = parseInt(String(client?.id ?? '').replace('legacy_', ''), 10);
      return {
        newLeadId: null as string | null,
        legacyLeadId: Number.isFinite(legacyNum) ? legacyNum : null,
      };
    }
    return {
      newLeadId: client?.id ? String(client.id) : null,
      legacyLeadId: null as number | null,
    };
  }, [client?.id, client?.lead_type]);

  const openPhysicalContractDocs = () => {
    if (!docsLeadNumber) {
      toast.error('Add a lead number to view physical contract documents.');
      return;
    }
    setPhysicalContractDocsModalOpen(true);
  };

  // Add state for most recent contract (for backward compatibility)
  const [mostRecentContract, setMostRecentContract] = useState<any>(null);

  // Contract creation is intentionally simple (template only).

  // State to track current stage (for legacy leads, fetch from DB)
  const [currentStage, setCurrentStage] = useState<number | null>(null);

  // Currency/pricing/VAT is handled later inside ContractPage.

  // Add country codes data from database (matching CreateNewLead structure)
  const [countryOptions, setCountryOptions] = useState<Array<{ id: number; name: string; phone_code: string; iso_code: string }>>([
    { id: 0, name: 'Israel', phone_code: '+972', iso_code: 'IL' } // Default fallback
  ]);

  // State for country code search (for main contact mobile)
  const [mainContactMobileCodeSearchTerm, setMainContactMobileCodeSearchTerm] = useState<string>('');
  const [showMainContactMobileCodeDropdown, setShowMainContactMobileCodeDropdown] = useState<boolean>(false);
  const mainContactMobileCodeInputRef = useRef<HTMLDivElement>(null);
  const [selectedMainContactMobileCode, setSelectedMainContactMobileCode] = useState<string>('+972');

  // State for country code search (for main contact phone)
  const [mainContactPhoneCodeSearchTerm, setMainContactPhoneCodeSearchTerm] = useState<string>('');
  const [showMainContactPhoneCodeDropdown, setShowMainContactPhoneCodeDropdown] = useState<boolean>(false);
  const mainContactPhoneCodeInputRef = useRef<HTMLDivElement>(null);
  const [selectedMainContactPhoneCode, setSelectedMainContactPhoneCode] = useState<string>('+972');

  // State for country code search (for regular contacts mobile - keyed by contact ID)
  const [contactMobileCodeSearchTerms, setContactMobileCodeSearchTerms] = useState<{ [key: number]: string }>({});
  const [showContactMobileCodeDropdowns, setShowContactMobileCodeDropdowns] = useState<{ [key: number]: boolean }>({});
  const contactMobileCodeInputRefs = useRef<{ [key: number]: HTMLDivElement | null }>({});
  const [selectedContactMobileCodes, setSelectedContactMobileCodes] = useState<{ [key: number]: string }>({});

  // State for country code search (for regular contacts phone - keyed by contact ID)
  const [contactPhoneCodeSearchTerms, setContactPhoneCodeSearchTerms] = useState<{ [key: number]: string }>({});
  const [showContactPhoneCodeDropdowns, setShowContactPhoneCodeDropdowns] = useState<{ [key: number]: boolean }>({});
  const contactPhoneCodeInputRefs = useRef<{ [key: number]: HTMLDivElement | null }>({});
  const [selectedContactPhoneCodes, setSelectedContactPhoneCodes] = useState<{ [key: number]: string }>({});

  // Add state for countries from database (for country dropdown)
  const [countries, setCountries] = useState<Array<{ id: number; name: string; iso_code: string | null }>>([]);

  // State for country search (for main contact)
  const [mainContactCountrySearchTerm, setMainContactCountrySearchTerm] = useState<string>('');
  const [showMainContactCountryDropdown, setShowMainContactCountryDropdown] = useState<boolean>(false);
  const mainContactCountryInputRef = useRef<HTMLDivElement>(null);

  // Call options modal state
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [callPhoneNumber, setCallPhoneNumber] = useState<string>('');
  const [callContactName, setCallContactName] = useState<string>('');

  // State for country search (for regular contacts - keyed by contact ID)
  const [contactCountrySearchTerms, setContactCountrySearchTerms] = useState<{ [key: number]: string }>({});
  const [showContactCountryDropdowns, setShowContactCountryDropdowns] = useState<{ [key: number]: boolean }>({});
  const contactCountryInputRefs = useRef<{ [key: number]: HTMLDivElement | null }>({});

  // TipTap editor setup for legacy contract editing
  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({ placeholder: 'Edit contract...' }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight,
      Color,
      TextStyle,
      FontFamily,
      FontSize,
    ],
    content: { type: 'doc', content: [] },
    editable: false,
    parseOptions: {
      preserveWhitespace: 'full',
    },
  });

  // State for client inputs (text fields and signatures)
  const [clientInputs, setClientInputs] = useState<{ [key: string]: string }>({});

  // Ref for the contentEditable div in edit mode
  const contractEditorRef = useRef<HTMLDivElement>(null);

  // State to prevent double-saving
  const [isSavingContract, setIsSavingContract] = useState(false);

  // Global function for clearing signatures (needed for onclick handlers)
  React.useEffect(() => {
    (window as any).clearSignature = (id: string) => {
      setClientInputs(prev => ({ ...prev, [id]: '' }));
    };
  }, []);

  // Helper function to execute commands on the contentEditable div
  const executeCommand = (command: string, value?: string) => {
    if (contractEditorRef.current) {
      contractEditorRef.current.focus();
      document.execCommand(command, false, value);
    }
  };

  // Function to insert a new text field at the cursor position
  const insertTextField = () => {
    if (!contractEditorRef.current) return;

    const selection = window.getSelection();
    if (!selection) return;

    let range: Range;
    if (selection.rangeCount === 0) {
      // If no selection, insert at the end
      range = document.createRange();
      range.selectNodeContents(contractEditorRef.current);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      range = selection.getRangeAt(0);
    }
    const textFieldWrapper = document.createElement('span');
    textFieldWrapper.className = 'text-field-wrapper';
    const fieldId = `text-field-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    textFieldWrapper.setAttribute('data-field-id', fieldId);
    textFieldWrapper.style.cssText = 'display: inline-block; position: relative; margin: 0 4px;';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-input';
    input.id = fieldId;
    input.setAttribute('data-field-type', 'text');
    input.style.cssText = 'border: 2px solid #3b82f6; border-radius: 6px; padding: 4px 8px; margin: 0 4px; min-width: 150px; font-family: inherit; font-size: 14px; background: #ffffff; color: #374151; box-shadow: 0 1px 3px rgba(0,0,0,0.1);';
    input.placeholder = 'Enter text...';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'text-field-remove-btn';
    removeBtn.setAttribute('data-field-id', fieldId);
    removeBtn.style.cssText = 'position: absolute; top: -8px; right: -8px; width: 20px; height: 20px; border-radius: 50%; background: #ef4444; color: white; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 12px; line-height: 1; padding: 0; box-shadow: 0 2px 4px rgba(0,0,0,0.2);';
    removeBtn.title = 'Remove field';
    removeBtn.textContent = '−';
    removeBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeTextField(fieldId);
    };

    textFieldWrapper.appendChild(input);
    textFieldWrapper.appendChild(removeBtn);

    range.deleteContents();
    range.insertNode(textFieldWrapper);

    // Move cursor after the input
    const newRange = document.createRange();
    newRange.setStartAfter(input);
    newRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(newRange);

    input.focus();
  };

  // Function to remove a text field
  const removeTextField = (fieldId: string) => {
    if (!contractEditorRef.current) return;

    const wrapper = contractEditorRef.current.querySelector(`[data-field-id="${fieldId}"]`);
    if (wrapper && wrapper.parentNode) {
      wrapper.parentNode.removeChild(wrapper);
    }
  };

  // Effect to handle signature pad clicks and input field interactions
  useEffect(() => {
    if (viewingContract && viewingContract.mode === 'edit' && contractEditorRef.current) {
      // Wait for the DOM to be ready
      setTimeout(() => {
        const contentDiv = contractEditorRef.current;
        if (contentDiv) {
          // Handle signature pad clicks
          const signaturePads = contentDiv.querySelectorAll('.signature-pad');
          signaturePads.forEach(pad => {
            // Remove existing listeners to prevent duplicates
            const newPad = pad.cloneNode(true) as HTMLElement;
            pad.parentNode?.replaceChild(newPad, pad);

            newPad.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              // Replace the signature pad with a signature input
              const signatureInput = document.createElement('input');
              signatureInput.type = 'text';
              signatureInput.className = 'signature-input';
              signatureInput.placeholder = 'Enter signature...';
              signatureInput.style.border = '2px solid #3b82f6';
              signatureInput.style.borderRadius = '6px';
              signatureInput.style.padding = '4px 8px';
              signatureInput.style.margin = '0 4px';
              signatureInput.style.minWidth = '180px';
              signatureInput.style.background = '#ffffff';
              signatureInput.style.color = '#374151';
              newPad.parentNode?.replaceChild(signatureInput, newPad);
              signatureInput.focus();
            });
          });

          // Handle remove button clicks for text fields
          const removeButtons = contentDiv.querySelectorAll('.text-field-remove-btn');
          removeButtons.forEach(btn => {
            const fieldId = btn.getAttribute('data-field-id');
            if (fieldId) {
              btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                removeTextField(fieldId);
              });
            }
          });
        }
      }, 100);
    }
  }, [viewingContract]);

  // Function to render contract content with interactive fields
  const renderContractContent = (htmlContent: string) => {
    if (!htmlContent) return null;

    // Split the HTML content by placeholders
    const parts = [];
    let lastIndex = 0;
    let textCounter = 1;
    let signatureCounter = 1;

    // Find all {{text}} and {{signature}} placeholders
    const regex = /({{text}}|{{signature}})/g;
    let match;

    while ((match = regex.exec(htmlContent)) !== null) {
      // Add the HTML content before the placeholder
      if (match.index > lastIndex) {
        const htmlBefore = htmlContent.slice(lastIndex, match.index);
        parts.push(
          <span
            key={`html-${lastIndex}`}
            dangerouslySetInnerHTML={{ __html: htmlBefore }}
          />
        );
      }

      // Add the interactive field
      if (match[1] === '{{text}}') {
        const id = `text-${textCounter++}`;
        parts.push(
          <input
            key={id}
            className="input input-bordered input-sm mx-2 bg-white border-2 border-blue-300 focus:border-blue-500"
            placeholder="Enter text"
            style={{ minWidth: 120, display: 'inline-block' }}
            value={clientInputs[id] || ''}
            onChange={e => setClientInputs(inputs => ({ ...inputs, [id]: e.target.value }))}
          />
        );
      } else if (match[1] === '{{signature}}') {
        const id = `signature-${signatureCounter++}`;
        parts.push(
          <div
            key={id}
            className="inline-block mx-2 align-middle"
            style={{ minWidth: 180, minHeight: 60 }}
          >
            <div className="border-2 border-blue-300 rounded-lg bg-gray-50 p-2">
              <SignaturePad
                ref={ref => {
                  if (ref && signaturePads) signaturePads[id] = ref;
                }}
                penColor="#4c6fff"
                backgroundColor="transparent"
                canvasProps={{
                  width: 160,
                  height: 50,
                  style: {
                    display: 'block',
                    borderRadius: 4,
                    background: 'transparent',
                  },
                }}
                onEnd={() => {
                  if (signaturePads && signaturePads[id]) {
                    const dataUrl = signaturePads[id].getTrimmedCanvas().toDataURL('image/png');
                    setClientInputs(inputs => ({ ...inputs, [id]: dataUrl }));
                  }
                }}
              />
              <div className="flex justify-between items-center mt-1">
                <div className="text-xs text-gray-500 font-medium">Sign here</div>
                <button
                  className="btn btn-xs btn-ghost text-red-500"
                  onClick={() => {
                    if (signaturePads && signaturePads[id]) {
                      signaturePads[id].clear();
                      setClientInputs(inputs => ({ ...inputs, [id]: '' }));
                    }
                  }}
                >
                  Clear
                </button>
              </div>
            </div>
          </div>
        );
      }

      lastIndex = match.index + match[1].length;
    }

    // Add any remaining HTML content
    if (lastIndex < htmlContent.length) {
      const htmlAfter = htmlContent.slice(lastIndex);
      parts.push(
        <span
          key={`html-${lastIndex}`}
          dangerouslySetInnerHTML={{ __html: htmlAfter }}
        />
      );
    }

    return parts;
  };

  // Helper function to extract country code and number from full phone number

  // Helper function to extract country code and number from full phone number
  const parsePhoneNumber = (fullNumber: string | undefined | null) => {
    // Handle null, undefined, or empty values
    if (!fullNumber || fullNumber === '---' || fullNumber === null || fullNumber === undefined || fullNumber.trim() === '') {
      return { countryCode: '+972', number: '' };
    }

    // Trim the input to remove any extra spaces
    const trimmed = fullNumber.trim();

    // Find matching country code
    const matchedCode = countryOptions.find(country => trimmed.startsWith(country.phone_code));
    if (matchedCode) {
      return {
        countryCode: matchedCode.phone_code,
        number: trimmed.substring(matchedCode.phone_code.length)
      };
    }

    // Default to Israel if no match found
    return { countryCode: '+972', number: trimmed };
  };

  // Helper function to format phone number for display
  const formatPhoneNumber = (countryCode: string, number: string) => {
    if (!number || number.trim() === '') return '';
    return normalizePhoneForStorage(`${countryCode}${number}`);
  };

  const phoneForSave = (value?: string | null) => normalizePhoneForStorage(value) || null;

  const copyContactField = (value: string | undefined | null, label: string) => {
    const text = value?.trim();
    if (!text || text === '---') return;
    void navigator.clipboard.writeText(text).then(() => toast.success(`${label} copied`));
  };

  const renderContactCopyButton = (value: string | undefined | null, label: string) => {
    const text = value?.trim();
    if (!text || text === '---') return null;
    return (
      <button
        type="button"
        className="btn btn-ghost btn-xs btn-square min-h-8 min-w-8 shrink-0 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
        title={`Copy ${label.toLowerCase()}`}
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          copyContactField(text, label);
        }}
      >
        <ClipboardDocumentIcon className="h-4 w-4" />
      </button>
    );
  };

  const openContactPhone = (phone: string, contactName: string) => {
    const normalizedPhone = phone.replace(/[\s\-\(\)]/g, '');
    const isSupportedCountry =
      normalizedPhone.startsWith('+1') ||
      (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10) ||
      normalizedPhone.startsWith('+61') ||
      (normalizedPhone.startsWith('61') && normalizedPhone.length >= 10) ||
      normalizedPhone.startsWith('+44') ||
      (normalizedPhone.startsWith('44') && normalizedPhone.length >= 10) ||
      normalizedPhone.startsWith('+27') ||
      (normalizedPhone.startsWith('27') && normalizedPhone.length >= 10);
    if (isSupportedCountry) {
      setCallPhoneNumber(phone);
      setCallContactName(contactName || '');
      setIsCallModalOpen(true);
    } else {
      window.open(`tel:${phone}`, '_self');
    }
  };

  const hasContactValue = (value?: string | null) => {
    const v = (value || '').trim();
    return !!v && v !== '---';
  };

  // Stable main contact ID: same sort as display (main first, then by id) so contract placement never flickers
  const mainContactId = useMemo(() => {
    if (contacts.length === 0) return null;
    const sorted = [...contacts].sort((a, b) => {
      if (a.isMain && !b.isMain) return -1;
      if (!a.isMain && b.isMain) return 1;
      return a.id - b.id;
    });
    return sorted[0].id;
  }, [contacts]);

  // Contract to show in the main contact card: always prefer main contact's contract, then any contract (so it never disappears)
  const contractForMainCard = useMemo(() => {
    if (mainContactId == null) return null;
    const mainContract = contactContracts[mainContactId];
    if (mainContract) return mainContract;
    const firstContract = Object.values(contactContracts).find(c => c != null);
    return firstContract ?? null;
  }, [mainContactId, contactContracts]);

  // Track if we've already fetched contracts for this client to prevent double-fetching
  const prevClientIdRef = useRef<string | null>(null);
  const contactsFingerprint = contacts.map((c) => c.id).sort((a, b) => a - b).join(',');

  // Fetch contracts for each contact
  useEffect(() => {
    if (!client?.id || contacts.length === 0) {
      return;
    }
    
    const clientKey = `${client.id}_${contactsFingerprint}`;
    
    // A map of all-nulls is common after an early/racey fetch (e.g. right after sameContract
    // sublead creation) and must NOT skip a real refetch — that caused "missing until refresh".
    const allContactsCovered = contacts.every(contact => contact.id in contactContracts);
    
    // If we've already fetched for this exact client+contacts combo this mount, skip
    if (contractsFetchedRef.current.has(clientKey)) {
      // Just ensure all contacts are in the map (don't fetch again)
      if (!allContactsCovered) {
        setContactContracts(prev => {
          const updated = { ...prev };
          let needsUpdate = false;
          contacts.forEach(contact => {
            if (!(contact.id in updated)) {
              updated[contact.id] = null;
              needsUpdate = true;
            }
          });
          return needsUpdate ? updated : prev;
        });
      }
      return;
    }
    
    // Mark as fetching to prevent duplicate fetches
    contractsFetchedRef.current.add(clientKey);
    
    // Only initialize missing contacts, don't clear existing ones
    setContactContracts(prev => {
      const updated = { ...prev };
      let needsUpdate = false;
      contacts.forEach(contact => {
        if (!(contact.id in updated)) {
          updated[contact.id] = null;
          needsUpdate = true;
        }
      });
      return needsUpdate ? updated : prev;
    });
    
    let mounted = true;
    (async () => {
      try {
        // Check if this is a legacy lead
        const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

        if (isLegacyLead) {
          // For legacy leads, fetch contracts from lead_leadcontact table
          const legacyId = client.id.toString().replace('legacy_', '');

          // Fetch legacy contracts from lead_leadcontact table (include public_token)
          const { data: legacyContracts, error: legacyError } = await supabase
            .from('lead_leadcontact')
            .select(`
              id,
              contact_id,
              lead_id,
              contract_html,
              signed_contract_html,
              public_token,
              contract_archived_at,
              main
            `)
            .eq('lead_id', legacyId);

          if (legacyError) {
            console.error('❌ Error fetching legacy contracts:', legacyError);
          }

          // Fetch new contracts from contracts table
          const { data: newContracts, error: newError } = await supabase
            .from('contracts')
            .select('*')
            .eq('legacy_id', legacyId)
            .order('created_at', { ascending: false });

          if (newError) {
            console.error('❌ Error fetching new contracts for legacy lead:', newError);
          }

          if (mounted) {
            // Group contracts by contact_id for legacy leads
            const contactContractsMap: { [id: number]: { id: string; name: string; status: string; signed_at?: string; isLegacy?: boolean; contractHtml?: string; signedContractHtml?: string; public_token?: string } | null } = {};
            const archivedMap: { [id: number]: ArchivedContractInfo[] } = {};
            const liveContractIds = new Set<string>();
            const addArchived = (contactId: number, entry: ArchivedContractInfo) => {
              archivedMap[contactId] = [...(archivedMap[contactId] || []), entry];
            };

            // Initialize all contacts with no contract
            contacts.forEach(contact => {
              contactContractsMap[contact.id] = null;
            });

            // Process legacy contracts - assign to the specific contact they belong to
            if (legacyContracts) {
              legacyContracts.forEach((legacyContract: any) => {
                const hasContractHtml = legacyContract.contract_html && legacyContract.contract_html.trim() !== '';
                const hasSignedContract = legacyContract.signed_contract_html &&
                  legacyContract.signed_contract_html.trim() !== '' &&
                  legacyContract.signed_contract_html !== '\\N';

                if (hasContractHtml || hasSignedContract) {
                  const status = hasSignedContract ? 'signed' : 'draft';

                  // Assign to the specific contact this contract belongs to
                  const targetContactId = legacyContract.contact_id;
                  if (targetContactId) {
                    const targetContact = contacts.find(c => c.id === targetContactId);
                    if (targetContact && legacyContract.contract_archived_at) {
                      addArchived(targetContactId, {
                        id: `legacy_${legacyContract.id}`,
                        name: 'Legacy Contract',
                        status,
                        archived_at: legacyContract.contract_archived_at,
                        isLegacy: true,
                        contractHtml: legacyContract.contract_html,
                        signedContractHtml: legacyContract.signed_contract_html,
                        public_token: legacyContract.public_token,
                      });
                    } else if (targetContact) {
                      liveContractIds.add(`legacy_${legacyContract.id}`);
                      // Keep the most recent/complete one if multiple exist for same contact
                      const existingContract = contactContractsMap[targetContactId];
                      if (!existingContract || (hasSignedContract && existingContract.status !== 'signed')) {
                        contactContractsMap[targetContactId] = {
                          id: `legacy_${legacyContract.id}`,
                          name: 'Legacy Contract',
                          status: status,
                          signed_at: hasSignedContract ? new Date().toISOString() : undefined,
                          isLegacy: true,
                          contractHtml: legacyContract.contract_html,
                          signedContractHtml: legacyContract.signed_contract_html,
                          public_token: legacyContract.public_token
                        };
                      }
                    }
                  }
                }
              });
            }

            // Process new contracts - assign to the specific contact they belong to
            if (newContracts) {
              newContracts.forEach((contract: any) => {
                const targetContactId = contract.contact_id;
                if (targetContactId) {
                  const targetContact = contacts.find(c => c.id === targetContactId);
                  if (targetContact && contract.archived_at) {
                    addArchived(targetContactId, {
                      id: contract.id,
                      name: contractTemplates.find(t => t.id === contract.template_id)?.name || 'Contract',
                      status: contract.status,
                      signed_at: contract.signed_at,
                      archived_at: contract.archived_at,
                      isLegacy: false,
                    });
                  } else if (targetContact) {
                    liveContractIds.add(contract.id);
                    // Only assign if this contact doesn't already have a contract, or if this is more recent
                    const existingContract = contactContractsMap[targetContactId];
                    if (!existingContract || (contract.signed_at && !existingContract.signed_at)) {
                      contactContractsMap[targetContactId] = {
                        id: contract.id,
                        name: contractTemplates.find(t => t.id === contract.template_id)?.name || 'Contract',
                        status: contract.status,
                        signed_at: contract.signed_at,
                        isLegacy: false
                      };
                    }
                  }
                }
              });
            }

            // Batch state updates to prevent flickering using startTransition
            // Merge with existing contracts to preserve any that might have been set
            if (mounted) {
              startTransition(() => {
                setContactContracts(prev => mergeFetchedContactContracts(prev, contactContractsMap, liveContractIds));
                setArchivedContracts(archivedMap);
                // Set most recent contract for backward compatibility
                const allContracts = [
                  ...(legacyContracts || []).filter((row: any) => !row.contract_archived_at),
                  ...(newContracts || []).filter((row: any) => !row.archived_at),
                ];
                if (allContracts.length > 0) {
                  setMostRecentContract(allContracts[0]);
                } else {
                  setMostRecentContract(null);
                }
              });
            }
          }
        } else {
          // For new leads, fetch contracts from contracts table
          // IMPORTANT: Only fetch contracts for this specific lead, NOT from master lead
          // Contracts should only be shared when explicitly using "same contract" during sublead creation

          const { data, error } = await supabase
            .from('contracts')
            .select('*')
            .eq('client_id', client.id) // Only fetch contracts for this specific lead
            .order('created_at', { ascending: false });

          if (error) {
            console.error('Error fetching contracts:', error);
            throw error;
          }

          if (mounted && data) {

            // Initialize all contacts with no contract
            const contactContractsMap: { [id: number]: { id: string; name: string; status: string; signed_at?: string } | null } = {};
            const archivedMap: { [id: number]: ArchivedContractInfo[] } = {};
            const liveContractIds = new Set<string>();
            contacts.forEach(contact => {
              contactContractsMap[contact.id] = null;
            });

            // Assign contracts to their specific contacts based on contact_id
            // Since contracts are ordered by created_at descending, we assign the first (most recent) contract for each contact
            data.forEach((contract: any, index: number) => {

              const targetContactId = contract.contact_id;
              let assigned = false;

              // Archived contracts never occupy the card; they get their own list so the
              // lead can hold a signed original plus the amended draft that replaced it.
              if (contract.archived_at) {
                const archivedOwner =
                  (targetContactId && contacts.some(c => c.id === targetContactId) ? targetContactId : mainContactId) ?? null;
                if (archivedOwner != null) {
                  archivedMap[archivedOwner] = [
                    ...(archivedMap[archivedOwner] || []),
                    {
                      id: contract.id,
                      name: contractTemplates.find(t => t.id === contract.template_id)?.name || 'Contract',
                      status: contract.status,
                      signed_at: contract.signed_at,
                      archived_at: contract.archived_at,
                      isLegacy: false,
                    },
                  ];
                }
                return;
              }

              liveContractIds.add(contract.id);

              if (targetContactId) {
                const targetContact = contacts.find(c => c.id === targetContactId);
                
                if (targetContact) {
                  // Assign the first contract we encounter for this contact (most recent due to ordering)
                  // If a signed contract comes later, it will replace a draft (but since we order by created_at desc, signed should come first if it exists)
                  const existingContract = contactContractsMap[targetContactId];
                  const shouldAssign = !existingContract || 
                    (contract.signed_at && !existingContract.signed_at); // Prefer signed over draft

                  if (shouldAssign) {
                    const contractName = contractTemplates.find(t => t.id === contract.template_id)?.name || 'Contract';
                    contactContractsMap[targetContactId] = {
                      id: contract.id,
                      name: contractName,
                      status: contract.status,
                      signed_at: contract.signed_at
                    };
                    assigned = true;
                  }
                }
              }

              // If contact_id is null OR contact_id doesn't match any contact, assign to stable main contact (avoids flicker)
              if (!assigned && mainContactId != null) {
                const existingContract = contactContractsMap[mainContactId];
                const shouldAssign = !existingContract ||
                  (contract.signed_at && !existingContract.signed_at); // Prefer signed over draft
                if (shouldAssign) {
                  const contractName = contractTemplates.find(t => t.id === contract.template_id)?.name || 'Contract';
                  contactContractsMap[mainContactId] = {
                    id: contract.id,
                    name: contractName,
                    status: contract.status,
                    signed_at: contract.signed_at
                  };
                  assigned = true;
                }
              }
            });

            // Batch state updates to prevent flickering using startTransition
            // Merge with existing contracts to preserve any that might have been set
            if (mounted) {
              startTransition(() => {
                setContactContracts(prev => mergeFetchedContactContracts(prev, contactContractsMap, liveContractIds));
                setArchivedContracts(archivedMap);
                // Set most recent contract for backward compatibility (this drives the
                // "open contract" navigation, so it must never be an archived one).
                const liveRows = data.filter((contract: any) => !contract.archived_at);
                setMostRecentContract(liveRows.length > 0 ? liveRows[0] : null);
              });
            }
          }
        }
      } catch (error) {
        console.error('❌ Error fetching contracts:', error);
        // Remove from fetched set on error so we can retry
        if (client?.id && contacts.length > 0) {
          const clientKey = `${client.id}_${contactsFingerprint}`;
          contractsFetchedRef.current.delete(clientKey);
        }
      }
    })();
    return () => { mounted = false; };
  }, [client?.id, mainContactId, contactsFingerprint, contractsRefreshKey]); // Re-fetch when client, contacts, or realtime refresh

  // Fetch country codes and countries from database
  useEffect(() => {
    const fetchCountryCodes = async () => {
      try {
        const { data: countriesData, error: countriesError } = await supabase
          .from('misc_country')
          .select('id, name, phone_code, iso_code, order')
          .not('phone_code', 'is', null)
          .order('order', { ascending: true })
          .order('name', { ascending: true });

        if (!countriesError && countriesData) {
          // Process countries: normalize phone codes, filter out NULL phone_code, and remove duplicates
          const processedCountries = countriesData
            .filter(country => country?.phone_code && country?.phone_code !== '\\N' && country?.phone_code !== null && country?.name)
            .map(country => ({
              id: country.id,
              name: country.name,
              phone_code: country.phone_code.startsWith('+') ? country.phone_code : `+${country.phone_code}`,
              iso_code: country.iso_code || ''
            }));

          // Remove duplicates by phone_code, keeping the first occurrence
          const uniqueCountriesMap = new Map<string, { id: number; name: string; phone_code: string; iso_code: string }>();
          processedCountries.forEach(country => {
            if (!uniqueCountriesMap.has(country.phone_code)) {
              uniqueCountriesMap.set(country.phone_code, country);
            }
          });

          // Ensure USA is included (check by name or iso_code)
          const usaCountry = processedCountries.find(
            c => c.name.toLowerCase().includes('united states') ||
              c.name.toLowerCase() === 'usa' ||
              c.name.toLowerCase() === 'us' ||
              c.iso_code === 'US' ||
              c.iso_code === 'USA'
          );

          if (usaCountry && !uniqueCountriesMap.has(usaCountry.phone_code)) {
            uniqueCountriesMap.set(usaCountry.phone_code, usaCountry);
          } else if (!usaCountry) {
            // If USA not found, add it manually
            uniqueCountriesMap.set('+1', {
              id: 0,
              name: 'United States',
              phone_code: '+1',
              iso_code: 'US'
            });
          }

          // Convert map to array and sort by phone code (matching CreateNewLead sorting)
          const uniqueCountries = Array.from(uniqueCountriesMap.values())
            .sort((a, b) => {
              // Sort ID 234 first (highest priority)
              if (a.id === 234 && b.id !== 234) return -1;
              if (b.id === 234 && a.id !== 234) return 1;
              // Sort ID 249 second
              if (a.id === 249 && b.id !== 249 && b.id !== 234) return -1;
              if (b.id === 249 && a.id !== 249 && a.id !== 234) return 1;
              // Sort ID 110 third
              if (a.id === 110 && b.id !== 110 && b.id !== 234 && b.id !== 249) return -1;
              if (b.id === 110 && a.id !== 110 && a.id !== 234 && a.id !== 249) return 1;
              // Then sort USA (+1) next
              if (a.phone_code === '+1') return -1;
              if (b.phone_code === '+1') return 1;
              // Then sort UK (+44) and South Africa (+27) after USA
              const isUK = a.name.toLowerCase().includes('united kingdom') ||
                a.name.toLowerCase() === 'uk' ||
                a.iso_code === 'GB' ||
                a.iso_code === 'UK' ||
                a.phone_code === '+44';
              const isSouthAfrica = a.name.toLowerCase().includes('south africa') ||
                a.iso_code === 'ZA' ||
                a.phone_code === '+27';
              const isBUK = b.name.toLowerCase().includes('united kingdom') ||
                b.name.toLowerCase() === 'uk' ||
                b.iso_code === 'GB' ||
                b.iso_code === 'UK' ||
                b.phone_code === '+44';
              const isBSouthAfrica = b.name.toLowerCase().includes('south africa') ||
                b.iso_code === 'ZA' ||
                b.phone_code === '+27';

              if (isUK && !isBUK) return -1;
              if (isBUK && !isUK) return 1;
              if (isSouthAfrica && !isBSouthAfrica) return -1;
              if (isBSouthAfrica && !isSouthAfrica) return 1;
              // Then sort by phone code
              return a.phone_code.localeCompare(b.phone_code);
            });

          setCountryOptions(uniqueCountries);
        }
      } catch (error) {
        console.error('Error fetching country codes:', error);
      }
    };

    const fetchCountries = async () => {
      try {
        const { data: countriesData, error: countriesError } = await supabase
          .from('misc_country')
          .select('id, name, iso_code')
          .order('order', { ascending: true })
          .order('name', { ascending: true });

        if (!countriesError && countriesData) {
          const processedCountries = countriesData
            .filter(country => country?.name)
            .map(country => ({
              id: country.id,
              name: country.name,
              iso_code: country.iso_code || null
            }));

          // Ensure United States is included - check if it exists
          const hasUnitedStates = processedCountries.some(
            c => c.name.toLowerCase().includes('united states') ||
              c.name.toLowerCase() === 'usa' ||
              c.name.toLowerCase() === 'us' ||
              c.iso_code === 'US' ||
              c.iso_code === 'USA'
          );

          // If United States doesn't exist, try to find it in countryCodes (which includes phone_code filter)
          if (!hasUnitedStates) {
            // Fetch countries with phone_code to find USA
            const { data: countriesWithPhoneCode } = await supabase
              .from('misc_country')
              .select('id, name, iso_code')
              .not('phone_code', 'is', null)
              .order('order', { ascending: true })
              .order('name', { ascending: true });

            const usaFromPhoneCode = countriesWithPhoneCode?.find(
              c => c.name.toLowerCase().includes('united states') ||
                c.name.toLowerCase() === 'usa' ||
                c.name.toLowerCase() === 'us' ||
                c.iso_code === 'US' ||
                c.iso_code === 'USA'
            );

            if (usaFromPhoneCode) {
              processedCountries.push({
                id: usaFromPhoneCode.id,
                name: usaFromPhoneCode.name,
                iso_code: usaFromPhoneCode.iso_code || 'US'
              });
            }
          }

          setCountries(processedCountries.sort((a, b) => a.name.localeCompare(b.name)));
        }
      } catch (error) {
        console.error('Error fetching countries:', error);
      }
    };

    fetchCountryCodes();
    fetchCountries();
  }, []);

  // Update contacts when client data changes
  useEffect(() => {
    if (!client?.id) return;

    const clientKey = String(client.id);

    // When lead changes: clear stale contacts so we never show previous lead's contacts first.
    // Contracts are keyed by client.id in usePersistedState; remount on client change handles that.
    if (prevClientIdRef.current !== clientKey) {
      prevClientIdRef.current = clientKey;
      setContacts([]);
      contractsFetchedRef.current.clear();
    }

    // Restore from cache so switching back to this tab shows data immediately
    const cached = restoreContactInfoCache(clientKey);
    if (cached && cached.length > 0) {
      setContacts(cached);
    }

    const fetchContacts = async () => {
      // Check if this is a legacy lead
      const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

      if (isLegacyLead) {
        // For legacy leads, fetch contacts from leads_contact and lead_leadcontact tables
        const legacyId = client.id.toString().replace('legacy_', '');

        try {
          // Process contacts from lead_leadcontact and leads_contact tables
          const contactEntries: ContactEntry[] = [];

          // For legacy leads, we should NOT add the main contact from leads_lead table
          // because it's already in the leads_contact table and linked via lead_leadcontact
          // This prevents duplicate entries

          // Single joined query: lead_leadcontact with leads_contact (no separate fetch + map)
          const { data: leadContactsWithContact, error: leadContactsError } = await supabase
            .from('lead_leadcontact')
            .select(`
              id,
              main,
              contact_id,
              lead_id,
              leads_contact (
                id,
                name,
                mobile,
                phone,
                email,
                notes,
                address,
                additional_phones,
                additional_emails,
                country_id,
                portal_profile_image_path,
                id_passport
              )
            `)
            .eq('lead_id', legacyId);

          if (leadContactsError) {
            console.error('❌ Error fetching legacy lead contacts:', leadContactsError);
            return;
          }

          const leadContacts = leadContactsWithContact || [];
          if (leadContacts.length > 0) {
            let mainContactFound = false;
            let mainContactId: number | null = null;

            const mainContacts = leadContacts.filter((lc: any) => {
              const isMarkedAsMain = lc.main === 'true' || lc.main === true || lc.main === 't';
              if (isMarkedAsMain && !mainContactFound) {
                mainContactFound = true;
                mainContactId = lc.contact_id;
              }
              return isMarkedAsMain;
            });

            if (mainContacts.length > 1) {
              const firstMainContact = mainContacts[0];
              mainContactId = firstMainContact.contact_id;
              for (const otherMain of mainContacts.slice(1)) {
                await supabase
                  .from('lead_leadcontact')
                  .update({ main: 'false' })
                  .eq('lead_id', legacyId)
                  .eq('contact_id', otherMain.contact_id);
                otherMain.main = 'false';
              }
            }

            const shouldTreatFirstAsMain = !mainContactFound && leadContacts.length === 1;
            if (shouldTreatFirstAsMain && leadContacts.length > 0) {
              const firstLeadContact = leadContacts[0];
              await supabase
                .from('lead_leadcontact')
                .update({ main: 'true' })
                .eq('lead_id', legacyId)
                .eq('contact_id', firstLeadContact.contact_id);
              firstLeadContact.main = 'true';
              mainContactFound = true;
              mainContactId = firstLeadContact.contact_id;
            }

            for (let index = 0; index < leadContacts.length; index++) {
              const leadContact = leadContacts[index];
              const raw = leadContact.leads_contact;
              const contact = Array.isArray(raw) ? raw[0] : raw;
              if (!contact) continue;

              const isMainContact = (mainContactId !== null && contact.id === mainContactId) || (shouldTreatFirstAsMain && index === 0);

              contactEntries.push({
                id: contact.id,
                name: contact.name || '---',
                mobile: contact.mobile || '---',
                phone: contact.phone || '---',
                email: contact.email || '---',
                id_passport: contact.id_passport || '---',
                address: normalizeContactAddress(contact.address) || '---',
                country_id: contact.country_id || null,
                portal_profile_image_path: contact.portal_profile_image_path ?? null,
                isMain: isMainContact,
              });
            }
          }

          // If no contacts were found in the database, create a fallback main contact from client data
          if (contactEntries.length === 0) {
            const fallbackContact: ContactEntry = {
              id: 1,
              name: client.name || '---',
              mobile: client.mobile || '---',
              phone: client.phone || '---',
              email: client.email || '---',
              id_passport: '---',
              address: '---',
              isMain: true,
            };
            contactEntries.push(fallbackContact);
          } else {
          }

          // Remove duplicates by ID before sorting, merging data to keep the most complete version
          const uniqueContacts = contactEntries.reduce((acc, contact) => {
            const existingIndex = acc.findIndex(c => c.id === contact.id);
            if (existingIndex === -1) {
              // Contact doesn't exist yet, add it
              acc.push(contact);
            } else {
              // Contact already exists, merge to keep the most complete data
              const existing = acc[existingIndex];
              acc[existingIndex] = {
                ...existing,
                // Keep existing value if it's not '---' or null, otherwise use new value
                name: (existing.name && existing.name !== '---') ? existing.name : (contact.name && contact.name !== '---' ? contact.name : existing.name),
                mobile: (existing.mobile && existing.mobile !== '---') ? existing.mobile : (contact.mobile && contact.mobile !== '---' ? contact.mobile : existing.mobile),
                phone: (existing.phone && existing.phone !== '---') ? existing.phone : (contact.phone && contact.phone !== '---' ? contact.phone : existing.phone),
                email: (existing.email && existing.email !== '---') ? existing.email : (contact.email && contact.email !== '---' ? contact.email : existing.email),
                id_passport:
                  (existing.id_passport && existing.id_passport !== '---')
                    ? existing.id_passport
                    : (contact.id_passport && contact.id_passport !== '---' ? contact.id_passport : existing.id_passport),
                address:
                  (existing.address && existing.address !== '---')
                    ? existing.address
                    : (contact.address && contact.address !== '---' ? contact.address : existing.address),
                country_id: existing.country_id || contact.country_id,
                portal_profile_image_path:
                  existing.portal_profile_image_path || contact.portal_profile_image_path || null,
                // If either is marked as main, keep it as main
                isMain: existing.isMain || contact.isMain,
              };
            }
            return acc;
          }, [] as ContactEntry[]);

          // Sort contacts: main contact first, then others by ID
          uniqueContacts.sort((a, b) => {
            // Main contact always comes first
            if (a.isMain && !b.isMain) return -1;
            if (!a.isMain && b.isMain) return 1;
            // If both are main or both are not main, sort by ID
            return a.id - b.id;
          });

          setContacts((prev) => mergeFetchedContactsWithLocalEdits(uniqueContacts, prev));

        } catch (error) {
          console.error('❌ Error fetching legacy contacts:', error);
          // Fallback to basic contact structure
          const mainContact: ContactEntry = {
            id: 1,
            name: client.name || '---',
            mobile: client.mobile || '---',
            phone: client.phone || '---',
            email: client.email || '---',
            isMain: true,
          };
          setContacts((prev) => mergeFetchedContactsWithLocalEdits([mainContact], prev));
        }
      } else {
        // For new leads, fetch contacts from leads_contact and lead_leadcontact tables using newlead_id
        try {
          const newLeadId = client.id; // UUID for new leads

          // Process contacts from lead_leadcontact and leads_contact tables
          const contactEntries: ContactEntry[] = [];

          // Single joined query: lead_leadcontact with leads_contact (no separate fetch + map)
          const { data: leadContactsWithContact, error: leadContactsError } = await supabase
            .from('lead_leadcontact')
            .select(`
              id,
              main,
              contact_id,
              newlead_id,
              leads_contact (
                id,
                name,
                mobile,
                phone,
                email,
                notes,
                address,
                additional_phones,
                additional_emails,
                country_id,
                portal_profile_image_path,
                id_passport
              )
            `)
            .eq('newlead_id', newLeadId);

          if (leadContactsError) {
            console.error('❌ Error fetching new lead contacts:', leadContactsError);
            const mainContact: ContactEntry = {
              id: 1,
              name: client.name || '---',
              mobile: client.mobile || '---',
              phone: client.phone || '---',
              email: client.email || '---',
              id_passport: '---',
              isMain: true,
            };
            setContacts((prev) => mergeFetchedContactsWithLocalEdits([mainContact], prev));
            return;
          }

          const leadContacts = leadContactsWithContact || [];
          const { data: leadData } = await supabase.from('leads').select('country_id').eq('id', newLeadId).maybeSingle();
          const leadCountryId = leadData?.country_id ?? null;

          if (leadContacts.length > 0) {

            let mainContactFound = false;
            let mainContactId: number | null = null;

            const mainContacts = leadContacts.filter((lc: any) => {
              const isMarkedAsMain = lc.main === 'true' || lc.main === true || lc.main === 't';
              if (isMarkedAsMain && !mainContactFound) {
                mainContactFound = true;
                mainContactId = lc.contact_id;
              }
              return isMarkedAsMain;
            });

            if (mainContacts.length > 1) {
              const firstMainContact = mainContacts[0];
              mainContactId = firstMainContact.contact_id;
              for (const otherMain of mainContacts.slice(1)) {
                await supabase
                  .from('lead_leadcontact')
                  .update({ main: 'false' })
                  .eq('newlead_id', newLeadId)
                  .eq('contact_id', otherMain.contact_id);
                otherMain.main = 'false';
              }
            }

            const shouldTreatFirstAsMain = !mainContactFound && leadContacts.length === 1;
            if (shouldTreatFirstAsMain && leadContacts.length > 0) {
              const firstLeadContact = leadContacts[0];
              await supabase
                .from('lead_leadcontact')
                .update({ main: 'true' })
                .eq('newlead_id', newLeadId)
                .eq('contact_id', firstLeadContact.contact_id);
              firstLeadContact.main = 'true';
              mainContactFound = true;
              mainContactId = firstLeadContact.contact_id;
            }

            for (let index = 0; index < leadContacts.length; index++) {
              const leadContact = leadContacts[index];
              const raw = leadContact.leads_contact;
              const contact = Array.isArray(raw) ? raw[0] : raw;
              if (!contact) continue;

              const isMainContact = (mainContactId !== null && contact.id === mainContactId) || (shouldTreatFirstAsMain && index === 0);
              const countryId = contact.country_id || leadCountryId || null;

              contactEntries.push({
                id: contact.id,
                name: contact.name || '---',
                mobile: contact.mobile || '---',
                phone: contact.phone || '---',
                email: contact.email || '---',
                id_passport: contact.id_passport || '---',
                address: normalizeContactAddress(contact.address) || '---',
                country_id: countryId,
                portal_profile_image_path: contact.portal_profile_image_path ?? null,
                isMain: isMainContact,
              });
            }
          }

          // If no contacts were found in the database, check if one exists but wasn't found, or create a new one
          if (contactEntries.length === 0) {
            console.log('🔍 No contacts found in database, checking if contact exists or creating main contact from client data');

            // First, try to find an existing contact for this lead (in case it was created by SQL function but query didn't find it)
            const { data: existingContacts, error: existingError } = await supabase
              .from('leads_contact')
              .select('id, name, mobile, phone, email, address, country_id, portal_profile_image_path, id_passport')
              .eq('newlead_id', newLeadId)
              .limit(1);

            if (existingContacts && existingContacts.length > 0) {
              console.log('🔍 Found existing contact that was missed in previous query:', existingContacts);
              const existingContact = existingContacts[0];

              // Check if this contact was already added to contactEntries
              const alreadyAdded = contactEntries.some(c => c.id === existingContact.id);
              if (alreadyAdded) {
                console.log('🔍 Contact already exists in contactEntries, skipping fallback addition:', existingContact.id);
                // Don't add it again, it will be handled by the deduplication logic
              } else {
                // Check if relationship exists
                const { data: existingRelationship } = await supabase
                  .from('lead_leadcontact')
                  .select('id, main')
                  .eq('newlead_id', newLeadId)
                  .eq('contact_id', existingContact.id)
                  .single();

                // Get country_id from leads table as fallback if contact doesn't have it
                let countryId = existingContact.country_id;
                if (!countryId) {
                  const { data: leadData } = await supabase
                    .from('leads')
                    .select('country_id')
                    .eq('id', newLeadId)
                    .single();
                  countryId = leadData?.country_id || null;
                }

                const mainContact: ContactEntry = {
                  id: existingContact.id,
                  name: existingContact.name || client.name || '---',
                  mobile: existingContact.mobile || client.mobile || '---',
                  phone: existingContact.phone || client.phone || '---',
                  email: existingContact.email || client.email || '---',
                  id_passport: existingContact.id_passport || '---',
                  address: normalizeContactAddress(existingContact.address) || '---',
                  country_id: countryId,
                  portal_profile_image_path: existingContact.portal_profile_image_path ?? null,
                  isMain: existingRelationship?.main === true || existingRelationship?.main === 'true' || existingRelationship?.main === 't',
                };
                contactEntries.push(mainContact);
              }
            } else {
              // No existing contact found, create a new one
              // Get country_id from leads table first
              const { data: leadData } = await supabase
                .from('leads')
                .select('country_id')
                .eq('id', newLeadId)
                .single();

              const insertData: Record<string, any> = {
                name: client.name || '',
                mobile: client.mobile || null,
                phone: client.phone || null,
                email: client.email || null,
                newlead_id: newLeadId,
                country_id: leadData?.country_id || null,
                cdate: new Date().toISOString().split('T')[0],
                udate: new Date().toISOString().split('T')[0]
              };

              let newContact: any = null;
              let contactError: any = null;

              try {
                const result = await supabase
                  .from('leads_contact')
                  .insert([insertData])
                  .select('id')
                  .single();

                newContact = result.data;
                contactError = result.error;

                // If duplicate key error, try to get the existing contact
                if (contactError && contactError.code === '23505') {
                  console.warn('Duplicate key error when creating contact. Fetching existing contact...');

                  const { data: maxIdData } = await supabase
                    .from('leads_contact')
                    .select('id')
                    .order('id', { ascending: false })
                    .limit(1)
                    .single();

                  const nextId = maxIdData ? maxIdData.id + 1 : 1;

                  // Try insert with explicit ID
                  const resultWithId = await supabase
                    .from('leads_contact')
                    .insert([{ ...insertData, id: nextId }])
                    .select('id')
                    .single();

                  newContact = resultWithId.data;
                  contactError = resultWithId.error;

                  // If still error, try to fetch existing contact by newlead_id
                  if (contactError) {
                    const { data: fetchedContact } = await supabase
                      .from('leads_contact')
                      .select('id, name, mobile, phone, email, address, country_id, portal_profile_image_path, id_passport')
                      .eq('newlead_id', newLeadId)
                      .limit(1)
                      .single();

                    if (fetchedContact) {
                      newContact = { id: fetchedContact.id };
                      contactError = null;
                    }
                  }
                }
              } catch (err) {
                console.error('Insert failed:', err);
                contactError = err;
              }

              if (contactError) {
                console.error('Error creating main contact:', contactError);
                // Fallback to temporary contact entry with country_id from leads table
                const { data: leadDataForFallback } = await supabase
                  .from('leads')
                  .select('country_id')
                  .eq('id', newLeadId)
                  .single();

                const fallbackContact: ContactEntry = {
                  id: 1,
                  name: client.name || '---',
                  mobile: client.mobile || '---',
                  phone: client.phone || '---',
                  email: client.email || '---',
                  country_id: leadDataForFallback?.country_id || null,
                  isMain: true,
                };
                contactEntries.push(fallbackContact);
              } else if (newContact) {
                // Create relationship in lead_leadcontact table with main = 'true'
                let relationshipError: any = null;

                try {
                  const result = await supabase
                    .from('lead_leadcontact')
                    .insert([{
                      contact_id: newContact.id,
                      newlead_id: newLeadId,
                      main: 'true'
                    }]);

                  relationshipError = result.error;

                  // If duplicate key error, try to get next available ID
                  if (relationshipError && relationshipError.code === '23505') {
                    console.warn('Duplicate key error for relationship. Getting next available ID...');

                    const { data: maxIdData } = await supabase
                      .from('lead_leadcontact')
                      .select('id')
                      .order('id', { ascending: false })
                      .limit(1)
                      .single();

                    const nextId = maxIdData ? maxIdData.id + 1 : 1;

                    const resultWithId = await supabase
                      .from('lead_leadcontact')
                      .insert([{
                        id: nextId,
                        contact_id: newContact.id,
                        newlead_id: newLeadId,
                        main: 'true'
                      }]);

                    relationshipError = resultWithId.error;
                  }
                } catch (err) {
                  console.error('Relationship insert failed:', err);
                  relationshipError = err;
                }

                if (relationshipError) {
                  console.error('Error creating main contact relationship:', relationshipError);
                }

                // Get country_id from leads table for the newly created contact
                const { data: leadDataForNewContact } = await supabase
                  .from('leads')
                  .select('country_id')
                  .eq('id', newLeadId)
                  .single();

                const mainContact: ContactEntry = {
                  id: newContact.id,
                  name: client.name || '---',
                  mobile: client.mobile || '---',
                  phone: client.phone || '---',
                  email: client.email || '---',
                  country_id: leadDataForNewContact?.country_id || null,
                  isMain: true,
                };
                contactEntries.push(mainContact);
              }
            }
          } else {
          }

          // Remove duplicates by ID before sorting, merging data to keep the most complete version
          const uniqueContacts = contactEntries.reduce((acc, contact) => {
            const existingIndex = acc.findIndex(c => c.id === contact.id);
            if (existingIndex === -1) {
              // Contact doesn't exist yet, add it
              acc.push(contact);
            } else {
              // Contact already exists, merge to keep the most complete data
              const existing = acc[existingIndex];
              acc[existingIndex] = {
                ...existing,
                // Keep existing value if it's not '---' or null, otherwise use new value
                name: (existing.name && existing.name !== '---') ? existing.name : (contact.name && contact.name !== '---' ? contact.name : existing.name),
                mobile: (existing.mobile && existing.mobile !== '---') ? existing.mobile : (contact.mobile && contact.mobile !== '---' ? contact.mobile : existing.mobile),
                phone: (existing.phone && existing.phone !== '---') ? existing.phone : (contact.phone && contact.phone !== '---' ? contact.phone : existing.phone),
                email: (existing.email && existing.email !== '---') ? existing.email : (contact.email && contact.email !== '---' ? contact.email : existing.email),
                id_passport:
                  (existing.id_passport && existing.id_passport !== '---')
                    ? existing.id_passport
                    : (contact.id_passport && contact.id_passport !== '---' ? contact.id_passport : existing.id_passport),
                address:
                  (existing.address && existing.address !== '---')
                    ? existing.address
                    : (contact.address && contact.address !== '---' ? contact.address : existing.address),
                country_id: existing.country_id || contact.country_id,
                portal_profile_image_path:
                  existing.portal_profile_image_path || contact.portal_profile_image_path || null,
                // If either is marked as main, keep it as main
                isMain: existing.isMain || contact.isMain,
              };
            }
            return acc;
          }, [] as ContactEntry[]);

          // Sort contacts: main contact first, then others by ID
          uniqueContacts.sort((a, b) => {
            // Main contact always comes first
            if (a.isMain && !b.isMain) return -1;
            if (!a.isMain && b.isMain) return 1;
            // If both are main or both are not main, sort by ID
            return a.id - b.id;
          });

          setContacts((prev) => mergeFetchedContactsWithLocalEdits(uniqueContacts, prev));

        } catch (error) {
          console.error('❌ Error fetching new lead contacts:', error);
          // Fallback to basic contact structure
          const mainContact: ContactEntry = {
            id: 1,
            name: client.name || '---',
            mobile: client.mobile || '---',
            phone: client.phone || '---',
            email: client.email || '---',
            isMain: true,
          };
          setContacts((prev) => mergeFetchedContactsWithLocalEdits([mainContact], prev));
        }
      }

      // Don't initialize editedMainContact here - it will be set when Edit button is clicked
    };

    // Expose the latest silent reload to the realtime subscription declared near the top.
    fetchContactsRef.current = fetchContacts;

    fetchContacts();
  }, [client?.id]); // Only depend on client.id to prevent unnecessary re-fetches

  // Persist contacts to sessionStorage so switching away and back restores state
  useEffect(() => {
    if (!client?.id || contacts.length === 0) return;
    persistContactInfoCache(client.id, contacts);
  }, [client?.id, contacts]);

  // Fetch current stage for legacy leads to ensure we have the latest value
  useEffect(() => {
    const fetchCurrentStage = async () => {
      const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

      console.log('🔍 fetchCurrentStage called:', {
        isLegacyLead,
        clientId: client?.id,
        clientStage: client?.stage,
        leadType: client?.lead_type
      });

      if (isLegacyLead && client?.id) {
        try {
          const legacyId = client.id.toString().replace('legacy_', '');
          console.log('🔍 Fetching stage for legacy lead, legacyId:', legacyId);

          const { data, error } = await supabase
            .from('leads_lead')
            .select('stage')
            .eq('id', legacyId)
            .single();

          console.log('🔍 Stage fetch result:', { data, error });

          if (!error && data) {
            const stageValue = data.stage;
            console.log('🔍 Stage value from DB:', stageValue, 'type:', typeof stageValue);

            if (stageValue !== null && stageValue !== undefined) {
              const parsed = typeof stageValue === 'number' ? stageValue : parseInt(String(stageValue), 10);
              console.log('🔍 Parsed stage:', parsed, 'isNaN:', isNaN(parsed), 'isFinite:', isFinite(parsed));

              if (!isNaN(parsed) && isFinite(parsed)) {
                console.log('✅ Setting currentStage to:', parsed);
                setCurrentStage(parsed);
                return;
              } else {
                console.warn('⚠️ Failed to parse stage value:', stageValue);
              }
            } else {
              console.warn('⚠️ Stage value is null or undefined');
            }
          } else {
            console.error('❌ Error fetching stage:', error);
          }

          // If fetch failed or returned invalid data, try fallback to client.stage
          console.log('🔍 Trying fallback to client.stage:', client?.stage);
          if (client?.stage !== null && client?.stage !== undefined) {
            const stageValue = client.stage;
            const parsed = typeof stageValue === 'number' ? stageValue : parseInt(String(stageValue), 10);
            if (!isNaN(parsed) && isFinite(parsed)) {
              console.log('✅ Using fallback client.stage:', parsed);
              setCurrentStage(parsed);
              return;
            }
          }

          // If all else fails, set to null
          console.warn('⚠️ Could not determine stage, setting to null');
          setCurrentStage(null);
        } catch (error) {
          console.error('❌ Exception fetching stage for legacy lead:', error);
          // Try fallback to client.stage
          if (client?.stage !== null && client?.stage !== undefined) {
            const stageValue = client.stage;
            const parsed = typeof stageValue === 'number' ? stageValue : parseInt(String(stageValue), 10);
            if (!isNaN(parsed) && isFinite(parsed)) {
              console.log('✅ Using fallback client.stage after exception:', parsed);
              setCurrentStage(parsed);
            } else {
              setCurrentStage(null);
            }
          } else {
            setCurrentStage(null);
          }
        }
      } else {
        // For new leads, use client.stage
        console.log('🔍 New lead, using client.stage:', client?.stage);
        if (client?.stage !== null && client?.stage !== undefined) {
          const stageValue = client.stage;
          const parsed = typeof stageValue === 'number' ? stageValue : parseInt(String(stageValue), 10);
          if (!isNaN(parsed) && isFinite(parsed)) {
            setCurrentStage(parsed);
          } else {
            setCurrentStage(null);
          }
        } else {
          setCurrentStage(null);
        }
      }
    };

    fetchCurrentStage();
  }, [client?.id, client?.stage, client?.lead_type]);

  // Fetch contract templates when component mounts
  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        // Fetch contract templates from both tables
        const [newTemplatesResult, legacyTemplatesResult] = await Promise.all([
          supabase
            .from('contract_templates')
            .select('id, name, content, default_pricing_tiers, default_pricing_tiers_usd, default_pricing_tiers_nis, default_currency, default_country, active')
            .eq('active', true)
            .order('name', { ascending: true }),
          supabase
            .from('misc_contracttemplate')
            .select('id, name, content, default_pricing_tiers_usd, default_pricing_tiers_nis, active')
            .order('name', { ascending: true })
        ]);

        const newTemplates: ContractTemplate[] = [];
        const legacyTemplates: ContractTemplate[] = [];

        // Process new templates
        if (newTemplatesResult.error) {
          console.error('Error fetching contract_templates:', newTemplatesResult.error);
        } else if (newTemplatesResult.data) {
          newTemplates.push(...newTemplatesResult.data.map((template: any) => ({
            ...template,
            id: String(template.id), // Ensure ID is string for consistency
            sourceTable: 'contract_templates' as const // Track source table
          })));
          console.log(`✅ Loaded ${newTemplates.length} templates from contract_templates`);
        }

        // Process legacy templates
        if (legacyTemplatesResult.error) {
          console.error('Error fetching misc_contracttemplate:', legacyTemplatesResult.error);
        } else if (legacyTemplatesResult.data) {
          // Filter for active templates - handle both boolean true and string 't'
          const activeLegacyTemplates = legacyTemplatesResult.data.filter((template: any) => {
            // Handle boolean true, string 't', or truthy values
            return template.active === true || template.active === 't' || template.active === 1 || (template.active !== false && template.active !== 'f' && template.active !== 0);
          });

          legacyTemplates.push(...activeLegacyTemplates.map((template: any) => ({
            ...template,
            id: String(template.id), // Convert numeric ID to string for consistency
            default_currency: null, // misc_contracttemplate doesn't have default_currency
            default_country: null, // misc_contracttemplate doesn't have default_country
            default_pricing_tiers: null, // misc_contracttemplate doesn't have this column, only _usd and _nis
            default_pricing_tiers_usd: template.default_pricing_tiers_usd || null,
            default_pricing_tiers_nis: template.default_pricing_tiers_nis || null,
            sourceTable: 'misc_contracttemplate' as const // Track source table
          })));
          console.log(`✅ Loaded ${legacyTemplates.length} active templates from misc_contracttemplate (out of ${legacyTemplatesResult.data.length} total)`);
          console.log('Legacy templates:', legacyTemplates.map(t => ({ id: t.id, name: t.name })));
        }

        // Combine both template arrays
        const allTemplates = [...newTemplates, ...legacyTemplates];
        console.log(`✅ Total templates loaded: ${allTemplates.length} (${newTemplates.length} new + ${legacyTemplates.length} legacy)`);
        setContractTemplates(allTemplates);
      } catch (error) {
        console.error('Error fetching contract templates:', error);
        setContractTemplates([]);
      }
    };

    fetchTemplates();
  }, []);

  // Fetch contract statuses when contacts change
  useEffect(() => {
    const fetchContractStatuses = async () => {
      if (!client?.id) return;

      // Check if this is a legacy lead
      const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

      if (isLegacyLead) {
        // For legacy leads, contract statuses are handled in the main contract fetching logic
        // No need to fetch from contracts table
        return;
      }

      try {
        const { data, error } = await supabase
          .from('contracts')
          .select('id, status, signed_at')
          .eq('client_id', client.id);

        if (error) throw error;

        const statusMap: { [id: string]: { status: string; signed_at?: string } } = {};
        data?.forEach(contract => {
          statusMap[contract.id] = {
            status: contract.status,
            signed_at: contract.signed_at
          };
        });

        setContractStatuses(statusMap);
      } catch (error) {
        console.error('Error fetching contract statuses:', error);
      }
    };

    fetchContractStatuses();
  }, [client?.id]);

  const contactCarouselRef = useRef<HTMLDivElement>(null);
  const pendingScrollContactIdRef = useRef<number | null>(null);

  const handleCreateNewContact = () => {
    const newContact: ContactEntry = {
      id: Date.now(),
      name: '',
      mobile: '',
      phone: '',
      email: '',
      id_passport: '',
      address: '',
      isEditing: true,
    };
    setContacts((prev) => {
      const existingDraft = prev.find((c) => isTempContactId(c.id) && c.isEditing);
      if (existingDraft) {
        pendingScrollContactIdRef.current = existingDraft.id;
        return prev;
      }
      pendingScrollContactIdRef.current = newContact.id;
      return [...prev, newContact];
    });
  };

  useLayoutEffect(() => {
    const contactId = pendingScrollContactIdRef.current;
    if (contactId == null) return;
    if (window.matchMedia('(min-width: 768px)').matches) {
      pendingScrollContactIdRef.current = null;
      return;
    }
    const root = contactCarouselRef.current;
    const card = root?.querySelector(`[data-contact-card="${contactId}"]`) as HTMLElement | null;
    if (!root || !card) return;
    pendingScrollContactIdRef.current = null;
    const left =
      root.scrollLeft +
      (card.getBoundingClientRect().left - root.getBoundingClientRect().left) -
      12;
    root.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  }, [contacts]);

  const handleSaveMainContact = async () => {
    // Check if this is a legacy lead
    const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

    if (isLegacyLead) {
      // For legacy leads, update the leads_contact table (not leads_lead)
      try {
        const legacyId = client.id.toString().replace('legacy_', '');

        // Find the main contact from the current contacts list
        const mainContactFromList = contacts.find(c => c.isMain);

        if (!mainContactFromList) {
          console.error('No main contact found in contacts list');
          alert('Failed to find main contact to update');
          return;
        }

        console.log('Updating main contact:', mainContactFromList.id);
        console.log('Updated data:', editedMainContact);

        // Update the contact in leads_contact table using the contact ID from the list
        const { error } = await supabase
          .from('leads_contact')
          .update({
            name: editedMainContact.name,
            mobile: phoneForSave(editedMainContact.mobile),
            phone: phoneForSave(editedMainContact.phone),
            email: editedMainContact.email || null,
            id_passport: editedMainContact.id_passport?.trim() || null,
            address: contactAddressForSave(editedMainContact.address),
            country_id: editedMainContact.country_id || null,
            udate: new Date().toISOString().split('T')[0]
          })
          .eq('id', mainContactFromList.id);

        if (error) {
          console.error('Error updating contact:', error);
          throw error;
        }

        console.log('Contact updated successfully');

        // Also update leads_lead table with main contact details (country_id doesn't exist in leads_lead table)
        const { error: updateLeadError } = await supabase
          .from('leads_lead')
          .update({
            name: editedMainContact.name,
            mobile: phoneForSave(editedMainContact.mobile),
            phone: phoneForSave(editedMainContact.phone),
            email: editedMainContact.email || null
            // Note: country_id doesn't exist in leads_lead table, so we don't update it
          })
          .eq('id', parseInt(legacyId));

        if (updateLeadError) {
          console.error('Error updating leads_lead with main contact details:', updateLeadError);
          // Don't throw - this is a secondary update, contact update already succeeded
          toast.error('Contact details were saved, but the lead record could not be updated.');
        } else {
          console.log('✅ Updated leads_lead table with main contact details');
          toast.success('Contact details saved');
        }

        // Update the local contacts state to reflect the changes immediately
        setContacts(contacts.map(c =>
          c.isMain ? {
            ...c,
            name: editedMainContact.name,
            mobile: editedMainContact.mobile || '---',
            phone: editedMainContact.phone || '---',
            email: editedMainContact.email || '---',
            id_passport: editedMainContact.id_passport || '---',
            address: normalizeContactAddress(editedMainContact.address) || '---',
            country_id: editedMainContact.country_id || null
          } : c
        ));

        setIsEditingMainContact(false);

        // Refresh client data in parent component
        if (onClientUpdate) {
          await onClientUpdate();
        }
      } catch (error) {
        console.error('Error updating legacy main contact:', error);
        alert('Failed to update contact information: ' + (error as any).message);
      }
    } else {
      // For new leads, update leads_contact and lead_leadcontact tables
      try {
        const newLeadId = client.id; // UUID for new leads

        // Find the main contact from the current contacts list
        const mainContactFromList = contacts.find(c => c.isMain);

        if (!mainContactFromList) {
          console.error('No main contact found in contacts list');
          alert('Failed to find main contact to update');
          return;
        }

        console.log('Updating main contact for new lead:', mainContactFromList.id);
        console.log('Updated data:', editedMainContact);

        // Update the contact in leads_contact table using the contact ID from the list
        const { error } = await supabase
          .from('leads_contact')
          .update({
            name: editedMainContact.name,
            mobile: phoneForSave(editedMainContact.mobile),
            phone: phoneForSave(editedMainContact.phone),
            email: editedMainContact.email || null,
            id_passport: editedMainContact.id_passport?.trim() || null,
            address: contactAddressForSave(editedMainContact.address),
            country_id: editedMainContact.country_id || null,
            udate: new Date().toISOString().split('T')[0]
          })
          .eq('id', mainContactFromList.id);

        if (error) {
          console.error('Error updating contact:', error);
          throw error;
        }

        console.log('Contact updated successfully');

        // Also update leads table with main contact details (including country_id)
        const { error: updateLeadError } = await supabase
          .from('leads')
          .update({
            name: editedMainContact.name,
            mobile: phoneForSave(editedMainContact.mobile),
            phone: phoneForSave(editedMainContact.phone),
            email: editedMainContact.email || null,
            country_id: editedMainContact.country_id || null
          })
          .eq('id', newLeadId);

        if (updateLeadError) {
          console.error('Error updating leads table with main contact details:', updateLeadError);
          // Don't throw - this is a secondary update, contact update already succeeded
          toast.error('Contact details were saved, but the lead record could not be updated.');
        } else {
          console.log('✅ Updated leads table with main contact details');
          toast.success('Contact details saved');
        }

        // Update the local contacts state to reflect the changes immediately
        setContacts(contacts.map(c =>
          c.isMain ? {
            ...c,
            name: editedMainContact.name,
            mobile: editedMainContact.mobile || '---',
            phone: editedMainContact.phone || '---',
            email: editedMainContact.email || '---',
            id_passport: editedMainContact.id_passport || '---',
            address: normalizeContactAddress(editedMainContact.address) || '---',
            country_id: editedMainContact.country_id || null
          } : c
        ));

        setIsEditingMainContact(false);

        // Refresh client data in parent component
        if (onClientUpdate) {
          await onClientUpdate();
        }
      } catch (error) {
        console.error('Error updating new lead main contact:', error);
        alert('Failed to update contact information: ' + (error as any).message);
      }
    }
  };

  const handleCancelMainContact = () => {
    // Find the main contact to get its country_id
    const mainContact = contacts.find(c => c.isMain);
    setEditedMainContact({
      name: client.name || '',
      mobile: client.mobile || '',
      phone: client.phone || '',
      email: client.email || '',
      id_passport: mainContact?.id_passport && mainContact.id_passport !== '---' ? mainContact.id_passport : '',
      address: normalizeContactAddress(mainContact?.address),
      country_id: mainContact?.country_id || null
    });
    setIsEditingMainContact(false);
    // Reset country search term
    const countryName = mainContact?.country_id ? countries.find(c => c.id === mainContact.country_id)?.name || '' : '';
    setMainContactCountrySearchTerm(countryName);
    setShowMainContactCountryDropdown(false);
  };

  // Filter country options based on search term (for main contact)
  const filteredMainContactCountryOptions = countries.filter(country => {
    const searchTerm = mainContactCountrySearchTerm.toLowerCase();
    const countryName = country.name.toLowerCase();
    const isoCode = (country.iso_code || '').toLowerCase();

    // Check if search term matches country name or ISO code
    if (countryName.includes(searchTerm) || isoCode.includes(searchTerm)) {
      return true;
    }

    // Special handling for United States aliases
    const isUnitedStates = countryName.includes('united states') ||
      countryName === 'usa' ||
      isoCode === 'us' ||
      isoCode === 'usa';
    if (isUnitedStates) {
      return searchTerm === 'usa' ||
        searchTerm === 'us' ||
        searchTerm === 'america' ||
        searchTerm.includes('united states');
    }

    return false;
  });

  // Filter country options for a specific contact
  const getFilteredContactCountryOptions = (contactId: number) => {
    const searchTerm = (contactCountrySearchTerms[contactId] || '').toLowerCase();
    return countries.filter(country => {
      const countryName = country.name.toLowerCase();
      const isoCode = (country.iso_code || '').toLowerCase();

      // Check if search term matches country name or ISO code
      if (countryName.includes(searchTerm) || isoCode.includes(searchTerm)) {
        return true;
      }

      // Special handling for United States aliases
      const isUnitedStates = countryName.includes('united states') ||
        countryName === 'usa' ||
        isoCode === 'us' ||
        isoCode === 'usa';
      if (isUnitedStates) {
        return searchTerm === 'usa' ||
          searchTerm === 'us' ||
          searchTerm === 'america' ||
          searchTerm.includes('united states');
      }

      return false;
    });
  };

  // Handle country select for main contact
  const handleMainContactCountrySelect = (countryId: number, countryName: string) => {
    setEditedMainContact({ ...editedMainContact, country_id: countryId });
    setMainContactCountrySearchTerm(countryName);
    setShowMainContactCountryDropdown(false);
  };

  // Handle country select for regular contact
  const handleContactCountrySelect = (contactId: number, countryId: number, countryName: string) => {
    setContacts(contacts.map(c =>
      c.id === contactId ? { ...c, country_id: countryId } : c
    ));
    setContactCountrySearchTerms({ ...contactCountrySearchTerms, [contactId]: countryName });
    setShowContactCountryDropdowns({ ...showContactCountryDropdowns, [contactId]: false });
  };

  // Filter country code options based on search term
  const getFilteredCountryCodeOptions = (searchTerm: string) => {
    return countryOptions.filter(country => {
      const searchLower = searchTerm.toLowerCase();
      const phoneCode = country.phone_code.toLowerCase();
      const countryName = country.name.toLowerCase();

      // Direct matches
      if (phoneCode.includes(searchLower) || countryName.includes(searchLower)) {
        return true;
      }

      // Special handling for USA/United States/America
      const usaSearchTerms = ['usa', 'us', 'america', 'united states'];
      const isUSASearch = usaSearchTerms.some(term => searchLower.includes(term) || term.includes(searchLower));

      if (isUSASearch) {
        return countryName.includes('united states') ||
          countryName.includes('america') ||
          countryName === 'usa' ||
          countryName === 'us' ||
          country.iso_code === 'US' ||
          country.iso_code === 'USA' ||
          phoneCode === '+1';
      }

      return false;
    });
  };

  // Click outside handler for country dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (mainContactCountryInputRef.current && !mainContactCountryInputRef.current.contains(event.target as Node)) {
        setShowMainContactCountryDropdown(false);
      }

      if (mainContactMobileCodeInputRef.current && !mainContactMobileCodeInputRef.current.contains(event.target as Node)) {
        setShowMainContactMobileCodeDropdown(false);
        setMainContactMobileCodeSearchTerm('');
      }

      if (mainContactPhoneCodeInputRef.current && !mainContactPhoneCodeInputRef.current.contains(event.target as Node)) {
        setShowMainContactPhoneCodeDropdown(false);
        setMainContactPhoneCodeSearchTerm('');
      }

      // Check all contact country dropdowns
      Object.keys(contactCountryInputRefs.current).forEach(contactIdStr => {
        const contactId = parseInt(contactIdStr, 10);
        const ref = contactCountryInputRefs.current[contactId];
        if (ref && !ref.contains(event.target as Node)) {
          setShowContactCountryDropdowns(prev => ({ ...prev, [contactId]: false }));
        }
      });

      // Check all contact mobile code dropdowns
      Object.keys(contactMobileCodeInputRefs.current).forEach(contactIdStr => {
        const contactId = parseInt(contactIdStr, 10);
        const ref = contactMobileCodeInputRefs.current[contactId];
        if (ref && !ref.contains(event.target as Node)) {
          setShowContactMobileCodeDropdowns(prev => ({ ...prev, [contactId]: false }));
          setContactMobileCodeSearchTerms(prev => ({ ...prev, [contactId]: '' }));
        }
      });

      // Check all contact phone code dropdowns
      Object.keys(contactPhoneCodeInputRefs.current).forEach(contactIdStr => {
        const contactId = parseInt(contactIdStr, 10);
        const ref = contactPhoneCodeInputRefs.current[contactId];
        if (ref && !ref.contains(event.target as Node)) {
          setShowContactPhoneCodeDropdowns(prev => ({ ...prev, [contactId]: false }));
          setContactPhoneCodeSearchTerms(prev => ({ ...prev, [contactId]: '' }));
        }
      });
    };

    const hasAnyDropdownOpen = showMainContactCountryDropdown ||
      showMainContactMobileCodeDropdown ||
      showMainContactPhoneCodeDropdown ||
      Object.values(showContactCountryDropdowns).some(open => open) ||
      Object.values(showContactMobileCodeDropdowns).some(open => open) ||
      Object.values(showContactPhoneCodeDropdowns).some(open => open);

    if (hasAnyDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showMainContactCountryDropdown, showMainContactMobileCodeDropdown, showMainContactPhoneCodeDropdown, showContactCountryDropdowns, showContactMobileCodeDropdowns, showContactPhoneCodeDropdowns]);

  // Sync country search term when editing main contact starts
  useEffect(() => {
    if (isEditingMainContact) {
      const countryName = editedMainContact.country_id
        ? countries.find(c => c.id === editedMainContact.country_id)?.name || ''
        : '';
      setMainContactCountrySearchTerm(countryName);
    }
  }, [isEditingMainContact, editedMainContact.country_id, countries]);

  // Sync country search term when editing a contact starts
  useEffect(() => {
    contacts.forEach(contact => {
      if (contact.isEditing && !contactCountrySearchTerms[contact.id]) {
        const countryName = contact.country_id
          ? countries.find(c => c.id === contact.country_id)?.name || ''
          : '';
        setContactCountrySearchTerms(prev => ({ ...prev, [contact.id]: countryName }));
      }
    });
  }, [contacts, countries]);

  // Sync country code search terms when editing main contact starts
  useEffect(() => {
    if (isEditingMainContact) {
      const mobileCode = parsePhoneNumber(editedMainContact.mobile).countryCode;
      const phoneCode = parsePhoneNumber(editedMainContact.phone).countryCode;
      setSelectedMainContactMobileCode(mobileCode);
      setSelectedMainContactPhoneCode(phoneCode);
      setMainContactMobileCodeSearchTerm('');
      setMainContactPhoneCodeSearchTerm('');
    }
  }, [isEditingMainContact]);

  // Sync country code search terms when editing a contact starts
  useEffect(() => {
    contacts.forEach(contact => {
      if (contact.isEditing) {
        const mobileCode = parsePhoneNumber(contact.mobile).countryCode;
        const phoneCode = parsePhoneNumber(contact.phone).countryCode;
        if (!selectedContactMobileCodes[contact.id]) {
          setSelectedContactMobileCodes(prev => ({ ...prev, [contact.id]: mobileCode }));
          setSelectedContactPhoneCodes(prev => ({ ...prev, [contact.id]: phoneCode }));
          setContactMobileCodeSearchTerms(prev => ({ ...prev, [contact.id]: '' }));
          setContactPhoneCodeSearchTerms(prev => ({ ...prev, [contact.id]: '' }));
        }
      }
    });
  }, [contacts]);

  const handleCancelContact = (contact: ContactEntry) => {
    // Check if this is a newly created contact (temporary ID from Date.now())
    // Database IDs are typically much smaller than timestamps
    // Date.now() returns a timestamp in milliseconds (e.g., 1734567890123)
    // Database IDs are usually sequential numbers (1, 2, 3, etc.)
    const isNewContact = isTempContactId(contact.id);

    if (isNewContact && contact.isEditing) {
      // This is a newly created contact that hasn't been saved, remove it from the list
      setContacts(contacts.filter(c => c.id !== contact.id));
    } else {
      // This is an existing contact being edited, just exit edit mode
      setContacts(contacts.map(c => c.id === contact.id ? { ...c, isEditing: false } : c));
    }
  };

  const handleSaveContact = async (id: number, contact: ContactEntry) => {
    if (contact.isMain) {
      await handleSaveMainContact();
      return;
    }

    // Check if this is a legacy lead
    const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

    if (isLegacyLead) {
      // For legacy leads, we need to save to leads_contact and lead_leadcontact tables
      try {
        const legacyId = client.id.toString().replace('legacy_', '');
        const originalContact = contacts.find(c => c.id === id);
        // Check if this is a newly created contact (temporary ID from Date.now())
        // Database IDs are typically much smaller than timestamps
        const isNewContact = id > 1000000000000; // Roughly year 2001 in milliseconds

        if (isNewContact) {
          console.log('Creating new legacy contact with data:', contact);

          // Prepare the insert data WITHOUT the timestamp ID
          // We cannot include the id from contact (which is a timestamp)
          const insertData: Record<string, any> = {
            name: contact.name || '',
            mobile: contact.mobile || null,
            phone: contact.phone || null,
            email: contact.email || null,
            id_passport: contact.id_passport && contact.id_passport !== '---' ? contact.id_passport.trim() : null,
            address: contactAddressForSave(contact.address),
            country_id: contact.country_id || null,
            cdate: new Date().toISOString().split('T')[0],
            udate: new Date().toISOString().split('T')[0]
          };

          // console.log('Insert data (without ID):', insertData);
          // console.log('Contact timestamp ID to ignore:', contact.id);

          // Always get the next highest available ID before inserting to avoid duplicate key errors
          let newContact: any = null;
          let contactError: any = null;

          try {
            // Get the max ID from the table to ensure we use the next available ID
            const { data: maxIdData, error: maxIdError } = await supabase
              .from('leads_contact')
              .select('id')
              .order('id', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (maxIdError) {
              console.error('Error fetching max ID:', maxIdError);
              contactError = maxIdError;
            } else {
              const nextId = maxIdData ? maxIdData.id + 1 : 1;
              console.log('Next available contact ID:', nextId);

              // Insert with explicit ID to avoid duplicate key errors
              const result = await supabase
                .from('leads_contact')
                .insert([{ ...insertData, id: nextId }])
                .select('id')
                .single();

              newContact = result.data;
              contactError = result.error;

              console.log('Contact insert result:', { newContact, contactError });

              // If still duplicate key error, try incrementing the ID
              if (contactError && contactError.code === '23505') {
                console.warn('Duplicate key error even with calculated ID. Trying next ID...');
                const retryId = nextId + 1;
                const retryResult = await supabase
                  .from('leads_contact')
                  .insert([{ ...insertData, id: retryId }])
                  .select('id')
                  .single();

                newContact = retryResult.data;
                contactError = retryResult.error;
                console.log('Retry insert result:', { newContact, contactError });
              }
            }
          } catch (err) {
            console.error('Insert failed:', err);
            contactError = err;
          }

          console.log('Contact insert result:', { newContact, contactError });

          if (contactError) {
            console.error('Error creating contact:', contactError);
            throw contactError;
          }

          // Create relationship in lead_leadcontact table
          if (!newContact || !newContact.id) {
            throw new Error('Failed to get new contact ID');
          }

          let relationshipError: any = null;
          let isMainContact = false;

          try {
            // First, check if there are existing main contacts
            // New contacts should NOT be main if there's already a main contact
            const { data: existingMainContacts } = await supabase
              .from('lead_leadcontact')
              .select('id, contact_id')
              .eq('lead_id', legacyId)
              .eq('main', 'true');

            // Only set main=true if there are NO existing main contacts
            isMainContact = !existingMainContacts || existingMainContacts.length === 0;

            // Always get the next highest available ID before inserting to avoid duplicate key errors
            const { data: maxIdData, error: maxIdError } = await supabase
              .from('lead_leadcontact')
              .select('id')
              .order('id', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (maxIdError) {
              console.error('Error fetching max relationship ID:', maxIdError);
              relationshipError = maxIdError;
            } else {
              const nextId = maxIdData ? maxIdData.id + 1 : 1;
              console.log('Next available relationship ID:', nextId);

              // Insert with explicit ID to avoid duplicate key errors
              // New contacts should NOT be main if there's already a main contact
              const result = await supabase
                .from('lead_leadcontact')
                .insert([{
                  id: nextId,
                  contact_id: newContact.id,
                  lead_id: legacyId,
                  main: isMainContact ? 'true' : 'false'
                }]);

              relationshipError = result.error;

              // If still duplicate key error, try incrementing the ID
              if (relationshipError && relationshipError.code === '23505') {
                console.warn('Duplicate key error even with calculated ID. Trying next ID...');
                const retryId = nextId + 1;
                const retryResult = await supabase
                  .from('lead_leadcontact')
                  .insert([{
                    id: retryId,
                    contact_id: newContact.id,
                    lead_id: legacyId,
                    main: isMainContact ? 'true' : 'false'
                  }]);

                relationshipError = retryResult.error;
                console.log('Retry relationship insert result:', { relationshipError });
              }
            }
          } catch (err) {
            console.error('Relationship insert failed:', err);
            relationshipError = err;
          }

          console.log('Relationship insert result:', { relationshipError });

          if (relationshipError) {
            console.error('Error creating relationship:', relationshipError);
            throw relationshipError;
          }

          // Update local state with the new contact ID - use functional update to prevent duplicates
          setContacts(prevContacts => {
            // Remove the old temporary contact and add the new one with real ID
            const filtered = prevContacts.filter(c => c.id !== id && c.id !== newContact.id);
            return [...filtered, { ...contact, id: newContact.id, isEditing: false, isMain: isMainContact }];
          });

          toast.success('New contact saved');
          console.log('New legacy contact created successfully');

          // Don't call onClientUpdate to prevent duplicate fetching
        } else {
          // Update existing contact in leads_contact table
          // Find the contact_id from the current contacts list
          const contactToUpdate = contacts.find(c => c.id === id);

          if (!contactToUpdate) {
            console.error('Contact not found for update');
            return;
          }

          // Update the contact in leads_contact table using the contact ID
          const { error: updateError } = await supabase
            .from('leads_contact')
            .update({
              name: contact.name,
              mobile: contact.mobile,
              phone: contact.phone,
              email: contact.email,
              id_passport: contact.id_passport && contact.id_passport !== '---' ? contact.id_passport.trim() : null,
              address: contactAddressForSave(contact.address),
              country_id: contact.country_id || null,
              udate: new Date().toISOString().split('T')[0]
            })
            .eq('id', contactToUpdate.id);

          if (updateError) {
            console.error('Error updating legacy contact:', updateError);
            throw updateError;
          }
          // Use functional update to avoid stale state - preserve isMain status
          setContacts(prevContacts =>
            prevContacts.map(c =>
              c.id === id ? { ...contact, isEditing: false, isMain: c.isMain } : c
            )
          );

          toast.success('Contact details saved');
          console.log('Legacy contact updated in local state');
        }

        // Don't call onClientUpdate to prevent unnecessary re-fetches
      } catch (error) {
        console.error('Error saving legacy contact:', error);
        alert('Failed to save legacy contact');
      }
    } else {
      // For new leads, save to leads_contact and lead_leadcontact tables
      try {
        const newLeadId = client.id; // UUID for new leads
        const originalContact = contacts.find(c => c.id === id);
        // Check if this is a newly created contact (temporary ID from Date.now())
        // Database IDs are typically much smaller than timestamps
        const isNewContact = id > 1000000000000; // Roughly year 2001 in milliseconds

        if (isNewContact) {
          console.log('Creating new contact for new lead with data:', contact);

          // Prepare the insert data - explicitly exclude ID to let database auto-generate it
          const insertData: Record<string, any> = {
            name: contact.name || '',
            mobile: contact.mobile || null,
            phone: contact.phone || null,
            email: contact.email || null,
            id_passport: contact.id_passport && contact.id_passport !== '---' ? contact.id_passport.trim() : null,
            address: contactAddressForSave(contact.address),
            country_id: contact.country_id || null,
            newlead_id: newLeadId,
            cdate: new Date().toISOString().split('T')[0],
            udate: new Date().toISOString().split('T')[0]
          };

          // Always get the next highest available ID before inserting to avoid duplicate key errors
          let newContact: any = null;
          let contactError: any = null;

          try {
            // Get the max ID from the table to ensure we use the next available ID
            const { data: maxIdData, error: maxIdError } = await supabase
              .from('leads_contact')
              .select('id')
              .order('id', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (maxIdError) {
              console.error('Error fetching max ID:', maxIdError);
              contactError = maxIdError;
            } else {
              const nextId = maxIdData ? maxIdData.id + 1 : 1;
              console.log('Next available contact ID:', nextId);

              // Insert with explicit ID to avoid duplicate key errors
              const result = await supabase
                .from('leads_contact')
                .insert([{ ...insertData, id: nextId }])
                .select('id')
                .single();

              newContact = result.data;
              contactError = result.error;

              console.log('Contact insert result:', { newContact, contactError });

              // If still duplicate key error, try incrementing the ID
              if (contactError && contactError.code === '23505') {
                console.warn('Duplicate key error even with calculated ID. Trying next ID...');
                const retryId = nextId + 1;
                const retryResult = await supabase
                  .from('leads_contact')
                  .insert([{ ...insertData, id: retryId }])
                  .select('id')
                  .single();

                newContact = retryResult.data;
                contactError = retryResult.error;
                console.log('Retry insert result:', { newContact, contactError });
              }
            }
          } catch (err) {
            console.error('Insert failed:', err);
            contactError = err;
          }

          if (contactError) {
            console.error('Error creating contact:', contactError);
            throw contactError;
          }

          if (!newContact || !newContact.id) {
            throw new Error('Failed to get new contact ID');
          }

          // Create relationship in lead_leadcontact table
          let relationshipError: any = null;

          try {
            // Always get the next highest available ID before inserting to avoid duplicate key errors
            const { data: maxIdData, error: maxIdError } = await supabase
              .from('lead_leadcontact')
              .select('id')
              .order('id', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (maxIdError) {
              console.error('Error fetching max relationship ID:', maxIdError);
              relationshipError = maxIdError;
            } else {
              const nextId = maxIdData ? maxIdData.id + 1 : 1;
              console.log('Next available relationship ID:', nextId);

              // Insert with explicit ID to avoid duplicate key errors
              const result = await supabase
                .from('lead_leadcontact')
                .insert([{
                  id: nextId,
                  contact_id: newContact.id,
                  newlead_id: newLeadId,
                  main: 'false'
                }]);

              relationshipError = result.error;

              // If still duplicate key error, try incrementing the ID
              if (relationshipError && relationshipError.code === '23505') {
                console.warn('Duplicate key error even with calculated ID. Trying next ID...');
                const retryId = nextId + 1;
                const retryResult = await supabase
                  .from('lead_leadcontact')
                  .insert([{
                    id: retryId,
                    contact_id: newContact.id,
                    newlead_id: newLeadId,
                    main: 'false'
                  }]);

                relationshipError = retryResult.error;
                console.log('Retry relationship insert result:', { relationshipError });
              }
            }
          } catch (err) {
            console.error('Relationship insert failed:', err);
            relationshipError = err;
          }

          if (relationshipError) {
            console.error('Error creating relationship:', relationshipError);
            throw relationshipError;
          }

          // Update local state with the new contact ID - use functional update to avoid stale state
          setContacts(prevContacts => {
            // Remove the old temporary contact (by the temporary ID) and add the new one with real ID
            // Also check if contact with new ID already exists to prevent duplicates
            const filtered = prevContacts.filter(c => c.id !== id && c.id !== newContact.id);
            return [...filtered, { ...contact, id: newContact.id, isEditing: false, isMain: false }];
          });

          toast.success('New contact saved');
          console.log('New contact created successfully');

          // Don't call onClientUpdate here as it will trigger fetchContacts which might cause duplicates
          // The state is already updated, so the UI will reflect the change immediately
          // If we need to refresh other parts of the client data, we can do it more selectively
        } else {
          // Update existing contact in leads_contact table
          const contactToUpdate = contacts.find(c => c.id === id);

          if (!contactToUpdate) {
            console.error('Contact not found for update');
            return;
          }

          // Update the contact in leads_contact table using the contact ID
          const { error: updateError } = await supabase
            .from('leads_contact')
            .update({
              name: contact.name,
              mobile: contact.mobile || null,
              phone: contact.phone || null,
              email: contact.email || null,
              id_passport: contact.id_passport && contact.id_passport !== '---' ? contact.id_passport.trim() : null,
              address: contactAddressForSave(contact.address),
              country_id: contact.country_id || null,
              udate: new Date().toISOString().split('T')[0]
            })
            .eq('id', contactToUpdate.id);

          if (updateError) {
            console.error('Error updating contact:', updateError);
            throw updateError;
          }

          // Use functional update to avoid stale state - preserve isMain status
          setContacts(prevContacts =>
            prevContacts.map(c =>
              c.id === id ? { ...contact, isEditing: false, isMain: c.isMain } : c
            )
          );

          toast.success('Contact details saved');
          console.log('Contact updated in local state');

          // Don't call onClientUpdate to prevent unnecessary re-fetches
        }
      } catch (error) {
        console.error('Error saving new lead contact:', error);
        alert('Failed to save contact');
      }
    }
  };

  // Function to change which contact is marked as main
  const handleSetMainContact = async (contactId: number) => {
    // Check if this is a legacy lead
    const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

    try {
      if (isLegacyLead) {
        const legacyId = client.id.toString().replace('legacy_', '');

        // First, set all contacts for this lead to main = 'false'
        const { error: clearError } = await supabase
          .from('lead_leadcontact')
          .update({ main: 'false' })
          .eq('lead_id', legacyId);

        if (clearError) throw clearError;

        // Then set the selected contact to main = 'true'
        const { error: setError } = await supabase
          .from('lead_leadcontact')
          .update({ main: 'true' })
          .eq('lead_id', legacyId)
          .eq('contact_id', contactId);

        if (setError) throw setError;
      } else {
        const newLeadId = client.id; // UUID for new leads

        // First, set all contacts for this lead to main = 'false'
        const { error: clearError } = await supabase
          .from('lead_leadcontact')
          .update({ main: 'false' })
          .eq('newlead_id', newLeadId);

        if (clearError) throw clearError;

        // Then set the selected contact to main = 'true'
        const { error: setError } = await supabase
          .from('lead_leadcontact')
          .update({ main: 'true' })
          .eq('newlead_id', newLeadId)
          .eq('contact_id', contactId);

        if (setError) throw setError;
      }

      // Update local state
      setContacts(contacts.map(c => ({
        ...c,
        isMain: c.id === contactId
      })));

      // Refresh client data in parent component
      if (onClientUpdate) {
        await onClientUpdate();
      }

      toast.success('Main contact saved');
    } catch (error) {
      console.error('Error setting main contact:', error);
      toast.error('Failed to update main contact');
    }
  };

  const handleDeleteContact = async (id: number) => {
    if (contacts.find(c => c.id === id)?.isMain) {
      alert('Cannot delete the main contact');
      return;
    }

    // Check if this is a legacy lead
    const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

    if (isLegacyLead) {
      // For legacy leads, delete from lead_leadcontact table
      try {
        const legacyId = client.id.toString().replace('legacy_', '');

        // Find the contact to get its contact_id
        const contactToDelete = contacts.find(c => c.id === id);
        if (!contactToDelete) {
          throw new Error('Contact not found');
        }

        // Delete the relationship from lead_leadcontact table
        const { error: relationshipError } = await supabase
          .from('lead_leadcontact')
          .delete()
          .eq('lead_id', legacyId)
          .eq('contact_id', contactToDelete.id);

        if (relationshipError) throw relationshipError;

        // Note: We don't delete from leads_contact table as the contact might be used by other leads
        // Only the relationship is deleted

        setContacts(contacts.filter(c => c.id !== id));

        console.log('Legacy contact relationship deleted successfully');

        // Refresh client data in parent component
        if (onClientUpdate) {
          await onClientUpdate();
        }
      } catch (error) {
        console.error('Error deleting legacy contact:', error);
        alert('Failed to delete legacy contact');
      }
    } else {
      // For new leads, delete from lead_leadcontact table
      try {
        const newLeadId = client.id; // UUID for new leads

        // Find the contact to get its contact_id
        const contactToDelete = contacts.find(c => c.id === id);
        if (!contactToDelete) {
          throw new Error('Contact not found');
        }

        // Delete the relationship from lead_leadcontact table
        const { error: relationshipError } = await supabase
          .from('lead_leadcontact')
          .delete()
          .eq('newlead_id', newLeadId)
          .eq('contact_id', contactToDelete.id);

        if (relationshipError) throw relationshipError;

        // Note: We don't delete from leads_contact table as the contact might be used by other leads
        // Only the relationship is deleted

        setContacts(contacts.filter(c => c.id !== id));

        console.log('Contact relationship deleted successfully');

        // Refresh client data in parent component
        if (onClientUpdate) {
          await onClientUpdate();
        }
      } catch (error) {
        console.error('Error deleting new lead contact:', error);
        alert('Failed to delete contact');
      }
    }
  };

  // Select contract template (for the modal)
  const handleSelectContract = async (template: ContractTemplate) => {
    // Set the selected template in the form and open the creation modal
    setContractForm(prev => ({
      ...prev,
      selectedTemplateId: template.id
    }));
    setShowContractCreation(true); // Open the creation modal
  };

  // Utility to extract default pricing and plan from template and form
  // (No longer needed for contract creation, but may be used elsewhere)

  // Create contract with minimal fields
  const handleCreateContract = async () => {
    console.log('handleCreateContract called with:', { contractForm, clientId: client?.id });

    // Check if stage is >= 40 (Waiting for mtng sum and on)
    // Use currentStage state which is fetched from DB for legacy leads
    const stage = currentStage !== null ? currentStage : 0;

    if (stage < 40) {
      toast.error('Contracts can only be created from stage 40 (Waiting for mtng sum) onwards.');
      return;
    }

    if (!contractForm.selectedTemplateId || !client?.id || contractForm.contactId == null) {
      console.log('handleCreateContract: Missing required data, returning early');
      return;
    }

    try {
      // Get the contact details
      let contactName = '';
      let contactEmail = '';
      let contactPhone = '';
      let contactMobile = '';

      if (contractForm.contactId === 0) {
        // Main contact
        contactName = client.name || 'Main Contact';
        contactEmail = client.email || '';
        contactPhone = client.phone || '';
        contactMobile = client.mobile || '';
      } else {
        // Additional contact
        const contact = contacts.find(c => c.id === contractForm.contactId);
        contactName = contact?.name || `Contact ${contractForm.contactId}`;
        contactEmail = contact?.email || '';
        contactPhone = contact?.phone || '';
        contactMobile = contact?.mobile || '';
      }

      // Get the selected template to use its default pricing
      const selectedTemplate = contractTemplates.find(t => t.id === contractForm.selectedTemplateId);

      // Check if template is from legacy table (misc_contracttemplate) - these have numeric IDs, not UUIDs
      const isLegacyTemplate = selectedTemplate?.sourceTable === 'misc_contracttemplate';

      const initialCustomPricing = {
        applicant_count: 1,
        pricing_tiers:
          selectedTemplate?.default_pricing_tiers_nis ||
          selectedTemplate?.default_pricing_tiers_usd ||
          selectedTemplate?.default_pricing_tiers ||
          {},
        total_amount: 0,
        discount_percentage: 0,
        discount_amount: 0,
        final_amount: 0,
        payment_plan: [],
        currency: null,
        archival_research_fee: 0,
        include_vat: false,
        // Store legacy template ID in custom_pricing for future reference
        ...(isLegacyTemplate && { legacy_template_id: contractForm.selectedTemplateId }),
      };

      // Check if this is a legacy lead
      const isLegacyLead = client?.lead_type === 'legacy' || client?.id?.toString().startsWith('legacy_');

      console.log('handleCreateContract: Debug info:', {
        clientId: client?.id,
        clientLeadType: client?.lead_type,
        isLegacyLead,
        clientIdType: typeof client?.id
      });

      // Check if there's already a contract for this specific contact (one contract per contact allowed)
      if (!isLegacyLead && contractForm.contactId !== null && contractForm.contactId !== 0) {
        const { data: existingContracts, error: checkError } = await supabase
          .from('contracts')
          .select('id')
          .eq('client_id', client.id)
          .eq('contact_id', contractForm.contactId)
          // Archived contracts are history; they must not block the amended one.
          .is('archived_at', null)
          .limit(1);

        if (checkError) {
          console.error('Error checking existing contracts:', checkError);
        } else if (existingContracts && existingContracts.length > 0) {
          toast.error('This contact already has a contract. Please delete the existing contract first.');
          return;
        }
      }

      // Create contract data with contact association
      const clientContractType = await fetchContractTypeBySlug('client_contract').catch(() => null);
      const contractData: any = {
        // For legacy templates, template_id must be NULL since contracts.template_id is UUID type
        // Legacy template ID is stored in custom_pricing.legacy_template_id
        template_id: isLegacyTemplate ? null : contractForm.selectedTemplateId,
        status: 'draft',
        contact_id: contractForm.contactId, // Associate with specific contact
        contact_name: contactName, // Save the actual contact name
        contact_email: contactEmail, // Save contact email
        contact_phone: contactPhone, // Save contact phone
        contact_mobile: contactMobile, // Save contact mobile
        applicant_count: 1,
        client_country: null,
        custom_pricing: initialCustomPricing, // Save initial customPricing with legacy_template_id if needed
        contract_type_id: clientContractType?.id ?? null,
      };

      // Set the appropriate ID field based on lead type
      if (isLegacyLead) {
        const legacyId = client.id.toString().replace('legacy_', '');
        console.log('handleCreateContract: Legacy lead detected, legacyId:', legacyId);
        contractData.legacy_id = parseInt(legacyId);
        contractData.client_id = null; // Set to null for legacy leads
        console.log('handleCreateContract: Set legacy_id to:', contractData.legacy_id, 'and client_id to null');
      } else {
        console.log('handleCreateContract: New lead detected, using client_id:', client.id);
        contractData.client_id = client.id; // Use UUID for new leads
        contractData.legacy_id = null; // Set to null for new leads
      }
      console.log('handleCreateContract: Inserting contract data:', contractData);

      // Create the contract record
      const { data: contract, error } = await supabase
        .from('contracts')
        .insert([contractData])
        .select()
        .single();

      console.log('handleCreateContract: Insert result:', { contract, error });

      if (error) throw error;

      // Assign the contract only to the selected contact
      const contractInfo = {
        id: contract.id,
        name: contractTemplates.find(t => t.id === contractForm.selectedTemplateId)?.name || 'Contract',
        status: 'draft',
        signed_at: undefined
      };

      setContactContracts(prev => {
        const updated = { ...prev };
        // Only assign contract to the specific contact that was selected
        if (contractForm.contactId !== null && contractForm.contactId !== 0) {
          updated[contractForm.contactId] = contractInfo;
        } else {
          // If contactId is 0 or null, assign to main contact
          const mainContact = contacts.find(c => c.isMain);
          if (mainContact) {
            updated[mainContact.id] = contractInfo;
          }
        }
        return updated;
      });

      setShowContractCreation(false);
      setTemplateSearchQuery(''); // Reset search when closing
      setShowTemplateDropdown(false); // Close dropdown when closing
      setContractForm({
        selectedTemplateId: '',
        contactId: null,
      });

      // Automatically navigate to the contract page using just contractId
      if (contract && contract.id) {
        navigate(`/contract/${contract.id}`);
      }
    } catch (error) {
      console.error('Error creating contract:', error);
      alert('Failed to create contract. Please try again.');
    }
  };

  // Handle contract signing (for testing/development)
  const handleDeleteContract = async (contractId: string) => {
    try {
      console.log('handleDeleteContract called with contractId:', contractId);

      // Check if this is a legacy contract
      const isLegacyContract = contractId.startsWith('legacy_');

      if (isLegacyContract) {
        // For legacy contracts, update lead_leadcontact to clear contract fields
        const legacyContractId = contractId.replace('legacy_', '');
        console.log('Deleting legacy contract, legacyContractId:', legacyContractId);

        const { error } = await supabase
          .from('lead_leadcontact')
          .update({
            contract_html: null,
            signed_contract_html: null
          })
          .eq('id', legacyContractId);

        if (error) throw error;

        console.log('Legacy contract deleted successfully');
      } else {
        // For new contracts, delete from contracts table
        const { error } = await supabase
          .from('contracts')
          .delete()
          .eq('id', contractId);

        if (error) throw error;

        console.log('Contract deleted successfully');
      }

      // Update the local state to remove the contract
      setContactContracts(prev => {
        const updated = { ...prev };
        // Find and remove the contract from the contactContracts
        Object.keys(updated).forEach(contactId => {
          if (updated[Number(contactId)]?.id === contractId) {
            updated[Number(contactId)] = null;
          }
        });
        return updated;
      });

      toast.success('Contract deleted successfully');

      // Refresh client data
      if (onClientUpdate) {
        await onClientUpdate();
      }

    } catch (error) {
      console.error('Error deleting contract:', error);
      toast.error('Failed to delete contract. Please try again.');
    }
  };

  /**
   * Archive the signed contract and open a fresh draft cloned from it. The clone keeps
   * the deal (template, pricing, contact details) but drops the signature, the signed
   * date and the public link, so it can be edited and sent for signing again.
   */
  const handleArchiveContract = async (contractId: string) => {
    if (archivingContractId) return;
    setArchivingContractId(contractId);
    try {
      const { newContractId } = await archiveAndAmendContract({ contractId });

      // Refetch so the card shows the amended draft and the archived list picks up the original.
      contractsFetchedRef.current.clear();
      setContractsRefreshKey((k) => k + 1);

      if (newContractId) {
        toast.success('Contract archived. A new draft was created from it.');
      } else {
        toast.success('Contract archived. You can now create a new contract.');
      }

      if (onClientUpdate) {
        await onClientUpdate();
      }
    } catch (error) {
      const pgError = error as { code?: string; message?: string; details?: string; hint?: string };
      console.error('Error archiving contract:', {
        code: pgError?.code,
        message: pgError?.message,
        details: pgError?.details,
        hint: pgError?.hint,
        error,
      });
      // 42703 = undefined column: the archive migration has not been applied yet.
      if (pgError?.code === '42703') {
        toast.error('Archiving is not set up on the database yet. Run the contracts archive migration.');
      } else {
        toast.error(`Failed to archive contract${pgError?.message ? `: ${pgError.message}` : '. Please try again.'}`);
      }
    } finally {
      setArchivingContractId(null);
    }
  };

  const handleSignContract = async (contractId: string) => {
    try {
      console.log('handleSignContract called with contractId:', contractId);

      // First, get the current contract data
      const { data: currentContract, error: fetchError } = await supabase
        .from('contracts')
        .select('*')
        .eq('id', contractId)
        .single();

      if (fetchError) {
        console.error('Error fetching contract:', fetchError);
        throw fetchError;
      }

      console.log('Current contract data:', currentContract);

      // Update contract status to signed
      const { data: contract, error } = await supabase
        .from('contracts')
        .update({
          status: 'signed',
          signed_at: new Date().toISOString()
        })
        .eq('id', contractId)
        .select()
        .single();

      if (error) throw error;

      console.log('Contract updated to signed:', contract);

      // Trigger the automation
      console.log('Contract created:', contract);
      // NOTE: Do not auto-generate payment plans/proformas on contract creation/sign.

      console.log('Contract signing automation completed successfully');
      alert('Contract signed! Payment plan has been automatically generated.');

    } catch (error) {
      console.error('Error signing contract:', error);
      alert('Failed to sign contract. Please try again.');
    }
  };

  const handleViewContract = async (contractId?: string) => {
    console.log('🔍 handleViewContract called with contractId:', contractId);

    // Check if this is a legacy contract
    if (contractId && contractId.startsWith('legacy_')) {
      console.log('🔍 Legacy contract detected');

      // For legacy contracts, find the contract data and display it in a modal
      const legacyContractId = contractId.replace('legacy_', '');
      console.log('🔍 Legacy contract ID:', legacyContractId);

      // Find the contract data in the live contracts, then in the archived list.
      const contractData =
        Object.values(contactContracts).find(contract => contract && contract.id === contractId) ||
        Object.values(archivedContracts)
          .flat()
          .find(contract => contract && contract.id === contractId);

      console.log('🔍 Found contract data:', contractData);

      if (contractData && contractData.isLegacy) {
        console.log('🔍 Setting up legacy contract modal');

        // Use public_token from contractData if available, otherwise fetch from database
        let publicToken = (contractData as any).public_token;

        // If not in contractData, fetch from database
        if (!publicToken) {
          const { data: contractWithToken, error: tokenError } = await supabase
            .from('lead_leadcontact')
            .select('public_token')
            .eq('id', legacyContractId)
            .maybeSingle();

          if (tokenError) {
            console.error('Error fetching public_token:', tokenError);
          } else {
            publicToken = contractWithToken?.public_token || undefined;
          }
        }

        // Determine if contract is signed or draft
        const hasSignedContract = contractData.signedContractHtml &&
          contractData.signedContractHtml.trim() !== '' &&
          contractData.signedContractHtml !== '\\N';
        const hasDraftContract = contractData.contractHtml && contractData.contractHtml.trim() !== '';

        console.log('🔍 Contract status check:', { hasSignedContract, hasDraftContract, publicToken });

        if (hasSignedContract || hasDraftContract) {
          // Set the contract data for viewing in modal
          const contractContent = hasSignedContract ? contractData.signedContractHtml : contractData.contractHtml;
          console.log('🔍 Contract content being set:', contractContent?.substring(0, 500) + '...');

          setViewingContract({
            id: contractId,
            mode: hasSignedContract ? 'view' : 'edit', // If signed, view only; if draft, editable
            contractHtml: contractContent,
            signedContractHtml: contractData.signedContractHtml,
            status: hasSignedContract ? 'signed' : 'draft',
            public_token: publicToken,
            signed_at: contractData.signed_at
          });

          console.log('🔍 Set viewingContract with mode:', hasSignedContract ? 'view' : 'edit', 'and status:', hasSignedContract ? 'signed' : 'draft', 'and public_token:', publicToken);
          return;
        } else {
          console.log('🔍 No contract content found');
          alert('No contract content found for this legacy contract.');
          return;
        }
      }
    }

    // For new contracts, use the existing navigation logic
    if (client.lead_number) {
      // Check if this is a sub-lead and if the contract belongs to the master lead
      const isSubLead = client.lead_number.includes('/');
      let targetLeadNumber = client.lead_number;

      if (isSubLead && contractId) {
        // Fetch the contract to check which client_id it belongs to
        const { data: contractData } = await supabase
          .from('contracts')
          .select('client_id')
          .eq('id', contractId)
          .maybeSingle();

        if (contractData?.client_id) {
          // Extract master lead number
          const masterLeadNumber = client.lead_number.split('/')[0];

          // Fetch master lead to get its UUID
          const { data: masterLead } = await supabase
            .from('leads')
            .select('id, lead_number')
            .eq('lead_number', masterLeadNumber)
            .maybeSingle();

          // If contract belongs to master lead, use master lead number in URL
          if (masterLead && masterLead.id === contractData.client_id && masterLead.lead_number) {
            targetLeadNumber = masterLead.lead_number;
            console.log('🔍 Contract belongs to master lead, using master lead number:', targetLeadNumber);
          }
        }
      }

      // Navigate to contract using just contractId - simpler link
      if (contractId) {
        navigate(`/contract/${contractId}`);
      } else if (mostRecentContract?.id) {
        navigate(`/contract/${mostRecentContract.id}`);
      } else {
        alert('No contract found for this client.');
      }
    } else if (contractId) {
      // Navigate to contract using just contractId
      navigate(`/contract/${contractId}`);
    } else if (mostRecentContract?.id) {
      navigate(`/contract/${mostRecentContract.id}`);
    } else {
      alert('No contract found for this client.');
    }
  };

  return (
    <Fragment>
      <div className="w-full md:overflow-x-hidden md:overflow-y-auto">
        <div className="p-1 sm:p-2 md:p-3 max-w-full">
          <ClientTabPageHeader
            className="mb-6"
            icon={UserIcon}
            title="Contact Information"
            subtitle="Manage client contacts and contracts"
          />

          <div className="mb-4 md:hidden">
            <button
              type="button"
              onClick={handleCreateNewContact}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#d5d9e2] bg-white/60 px-6 py-6 text-center transition-colors hover:border-primary/40 hover:bg-white"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gray-50 text-gray-500">
                <PlusIcon className="h-7 w-7" />
              </span>
              <span className="text-lg font-semibold text-gray-800">Add another contact</span>
              <span className="max-w-[240px] text-sm text-gray-500">
                Create a secondary contact for this client
              </span>
            </button>
          </div>

          <div
            ref={contactCarouselRef}
            className={`grid w-full grid-cols-1 items-stretch gap-5 pb-6 sm:grid-cols-2 2xl:grid-cols-3 ${
              contacts.length > 1 ? 'info-box-carousel info-box-carousel-free contact-box-carousel' : ''
            } ${
              openContactMenuId != null || openDocsAddMenuId != null || openContractMenuId != null
                ? 'max-md:!overflow-visible'
                : ''
            }`}
          >
            {contacts.map((contact, index) => {
              const editing = isContactEditing(contact);
              const cardContract =
                contact.id === mainContactId ? contractForMainCard : contactContracts[contact.id];
              const canCreateContract = (() => {
                if (contact.id !== mainContactId || cardContract) return false;
                let stage = currentStage;
                if (stage === null || stage === undefined) {
                  if (client?.stage !== null && client?.stage !== undefined) {
                    const parsed =
                      typeof client.stage === 'number'
                        ? client.stage
                        : parseInt(String(client.stage), 10);
                    if (!isNaN(parsed) && isFinite(parsed)) stage = parsed;
                  }
                }
                return (stage !== null && stage !== undefined ? stage : 0) >= 40;
              })();

              const startEdit = async () => {
                setOpenContactMenuId(null);
                if (contact.isMain) {
                  const editedData = {
                    name: contact.name && contact.name !== '---' ? contact.name : '',
                    mobile: contact.mobile && contact.mobile !== '---' ? contact.mobile : '',
                    phone: contact.phone && contact.phone !== '---' ? contact.phone : '',
                    email: contact.email && contact.email !== '---' ? contact.email : '',
                    id_passport:
                      contact.id_passport && contact.id_passport !== '---'
                        ? contact.id_passport
                        : '',
                    address: normalizeContactAddress(contact.address),
                    country_id: contact.country_id || null,
                  };
                  setEditedMainContact(editedData);
                  setIsEditingMainContact(true);
                  const countryName = contact.country_id
                    ? countries.find((c) => c.id === contact.country_id)?.name || ''
                    : '';
                  setMainContactCountrySearchTerm(countryName);
                } else {
                  setContacts(
                    contacts.map((c) => (c.id === contact.id ? { ...c, isEditing: true } : c)),
                  );
                  const countryName = contact.country_id
                    ? countries.find((c) => c.id === contact.country_id)?.name || ''
                    : '';
                  setContactCountrySearchTerms({
                    ...contactCountrySearchTerms,
                    [contact.id]: countryName,
                  });
                }
              };

              const cardMenuOpen =
                openContactMenuId === contact.id ||
                openDocsAddMenuId === contact.id ||
                (cardContract != null && openContractMenuId === cardContract.id);

              return (
                <div
                  key={contact.id}
                  data-contact-card={contact.id}
                  className={[
                    'info-carousel-card h-full min-w-0 bg-white border border-[#e8eaf0] rounded-2xl shadow-[0_4px_18px_rgba(20,24,40,0.04)] overflow-visible flex flex-col',
                    cardMenuOpen ? 'relative z-40' : 'relative z-0',
                  ].join(' ')}
                >
                  {/* Compact contact header */}
                  <div className="min-w-0 px-5 pt-[18px] pb-4 shrink-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <ContactProfileAvatar
                          name={contact.name}
                          imageUrl={
                            contact.portal_profile_image_path
                              ? contactProfileImageUrls[contact.portal_profile_image_path]
                              : undefined
                          }
                          className="h-12 w-12 text-sm shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-lg font-semibold text-gray-900 truncate">
                              {contact.name && contact.name !== '---' ? contact.name : 'Contact'}
                            </h4>
                            {contact.isMain && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-primary/10 text-primary whitespace-nowrap">
                                Main contact
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {editing ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-circle text-green-600 hover:bg-green-50"
                              onClick={async () => {
                                if (contact.isMain) await handleSaveMainContact();
                                else await handleSaveContact(contact.id, contact);
                              }}
                              title="Save changes"
                            >
                              <CheckIcon className="w-5 h-5" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm btn-circle text-gray-500 hover:bg-gray-100"
                              onClick={() =>
                                contact.isMain
                                  ? handleCancelMainContact()
                                  : handleCancelContact(contact)
                              }
                              title="Cancel editing"
                            >
                              <XMarkIcon className="w-5 h-5" />
                            </button>
                          </>
                        ) : (
                          <div className="relative">
                            <button
                              type="button"
                              className="btn btn-ghost btn-circle min-h-10 min-w-10 h-10 w-10 text-gray-500 hover:bg-gray-100"
                              aria-label="Contact actions"
                              onClick={() =>
                                setOpenContactMenuId((id) =>
                                  id === contact.id ? null : contact.id,
                                )
                              }
                            >
                              <EllipsisHorizontalIcon className="w-7 h-7 stroke-[2]" />
                            </button>
                            {openContactMenuId === contact.id && (
                              <>
                                <button
                                  type="button"
                                  className="fixed inset-0 z-40 cursor-default"
                                  aria-label="Close menu"
                                  onClick={() => setOpenContactMenuId(null)}
                                />
                                <div className="absolute right-0 top-full mt-1 z-50 min-w-[160px] rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                                  <button
                                    type="button"
                                    className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                                    onClick={() => void startEdit()}
                                  >
                                    Edit
                                  </button>
                                  {!contact.isMain && (
                                    <>
                                      <button
                                        type="button"
                                        className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                                        onClick={() => {
                                          setOpenContactMenuId(null);
                                          if (
                                            window.confirm(
                                              'Set this contact as the main contact?',
                                            )
                                          ) {
                                            handleSetMainContact(contact.id);
                                          }
                                        }}
                                      >
                                        Set as main
                                      </button>
                                      <button
                                        type="button"
                                        className="w-full px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50"
                                        onClick={() => {
                                          setOpenContactMenuId(null);
                                          if (
                                            window.confirm(
                                              'Are you sure you want to delete this contact?',
                                            )
                                          ) {
                                            handleDeleteContact(contact.id);
                                          }
                                        }}
                                      >
                                        Delete
                                      </button>
                                    </>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* View / edit details */}
                    {editing ? (
                      <div className="mt-4 min-w-0 space-y-0">
                      {/* Name */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Name</label>
                        <div className="min-w-0 flex-1">
                          {contact.isMain && isEditingMainContact ? (
                            <input
                              type="text"
                              placeholder="Enter name"
                              className="input input-bordered w-full min-w-0"
                              value={editedMainContact.name}
                              onChange={(e) => setEditedMainContact({ ...editedMainContact, name: e.target.value })}
                            />
                          ) : contact.isEditing ? (
                            <input
                              type="text"
                              placeholder="Enter name"
                              className="input input-bordered w-full min-w-0"
                              value={contact.name}
                              onChange={(e) => setContacts(contacts.map(c => c.id === contact.id ? { ...c, name: e.target.value } : c))}
                            />
                          ) : (
                            <div className="text-base font-semibold text-gray-900 text-right">{contact.name}</div>
                          )}
                        </div>
                      </div>

                      {/* Mobile */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Mobile</label>
                        <div className="flex min-w-0 flex-1 justify-end">
                          {contact.isMain && isEditingMainContact ? (
                            <div className="flex w-full min-w-0 gap-1.5 sm:gap-2">
                              <div className="relative w-[4.5rem] shrink-0 sm:w-20" ref={mainContactMobileCodeInputRef}>
                                <input
                                  type="text"
                                  className="input input-bordered w-full px-2 text-sm"
                                  value={mainContactMobileCodeSearchTerm}
                                  onChange={(e) => {
                                    setMainContactMobileCodeSearchTerm(e.target.value);
                                    setShowMainContactMobileCodeDropdown(true);
                                  }}
                                  onFocus={() => {
                                    setShowMainContactMobileCodeDropdown(true);
                                    setMainContactMobileCodeSearchTerm('');
                                  }}
                                  placeholder={selectedMainContactMobileCode || '+972'}
                                />
                                {showMainContactMobileCodeDropdown && getFilteredCountryCodeOptions(mainContactMobileCodeSearchTerm).length > 0 && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 max-h-60 w-max min-w-[14rem] overflow-y-auto rounded-lg border border-base-300 bg-base-100 shadow-lg">
                                    {getFilteredCountryCodeOptions(mainContactMobileCodeSearchTerm).map(country => (
                                      <button
                                        key={`${country.phone_code}-${country.id}`}
                                        type="button"
                                        className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                        onClick={() => {
                                          setSelectedMainContactMobileCode(country.phone_code);
                                          setMainContactMobileCodeSearchTerm(country.phone_code);
                                          setShowMainContactMobileCodeDropdown(false);
                                          const currentParsed = parsePhoneNumber(editedMainContact.mobile);
                                          const newNumber = currentParsed.number ? formatPhoneNumber(country.phone_code, currentParsed.number) : country.phone_code;
                                          setEditedMainContact({
                                            ...editedMainContact,
                                            mobile: newNumber
                                          });
                                        }}
                                      >
                                        {country.phone_code} {country.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {showMainContactMobileCodeDropdown && getFilteredCountryCodeOptions(mainContactMobileCodeSearchTerm).length === 0 && mainContactMobileCodeSearchTerm && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 w-max min-w-[14rem] rounded-lg border border-base-300 bg-base-100 p-4 text-center text-base-content/60 shadow-lg">
                                    No country codes found
                                  </div>
                                )}
                              </div>
                              <input
                                type="tel"
                                placeholder="Enter mobile"
                                className="input input-bordered min-w-0 flex-1"
                                value={parsePhoneNumber(editedMainContact.mobile).number}
                                onChange={(e) => {
                                  const { countryCode } = parsePhoneNumber(editedMainContact.mobile);
                                  setEditedMainContact({
                                    ...editedMainContact,
                                    mobile: formatPhoneNumber(countryCode, e.target.value)
                                  });
                                }}
                              />
                            </div>
                          ) : contact.isEditing ? (
                            <div className="flex w-full min-w-0 gap-1.5 sm:gap-2">
                              <div
                                className="relative w-[4.5rem] shrink-0 sm:w-20"
                                ref={(el) => {
                                  if (el) {
                                    contactMobileCodeInputRefs.current[contact.id] = el;
                                  } else {
                                    delete contactMobileCodeInputRefs.current[contact.id];
                                  }
                                }}
                              >
                                <input
                                  type="text"
                                  className="input input-bordered w-full px-2 text-sm"
                                  value={contactMobileCodeSearchTerms[contact.id] || ''}
                                  onChange={(e) => {
                                    setContactMobileCodeSearchTerms({ ...contactMobileCodeSearchTerms, [contact.id]: e.target.value });
                                    setShowContactMobileCodeDropdowns({ ...showContactMobileCodeDropdowns, [contact.id]: true });
                                  }}
                                  onFocus={() => {
                                    setShowContactMobileCodeDropdowns({ ...showContactMobileCodeDropdowns, [contact.id]: true });
                                    setContactMobileCodeSearchTerms({ ...contactMobileCodeSearchTerms, [contact.id]: '' });
                                  }}
                                  placeholder={selectedContactMobileCodes[contact.id] || parsePhoneNumber(contact.mobile).countryCode || '+972'}
                                />
                                {showContactMobileCodeDropdowns[contact.id] && getFilteredCountryCodeOptions(contactMobileCodeSearchTerms[contact.id] || '').length > 0 && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 max-h-60 w-max min-w-[14rem] overflow-y-auto rounded-lg border border-base-300 bg-base-100 shadow-lg">
                                    {getFilteredCountryCodeOptions(contactMobileCodeSearchTerms[contact.id] || '').map(country => (
                                      <button
                                        key={`${country.phone_code}-${country.id}`}
                                        type="button"
                                        className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                        onClick={() => {
                                          setSelectedContactMobileCodes({ ...selectedContactMobileCodes, [contact.id]: country.phone_code });
                                          setContactMobileCodeSearchTerms({ ...contactMobileCodeSearchTerms, [contact.id]: country.phone_code });
                                          setShowContactMobileCodeDropdowns({ ...showContactMobileCodeDropdowns, [contact.id]: false });
                                          const currentParsed = parsePhoneNumber(contact.mobile);
                                          const newNumber = currentParsed.number ? formatPhoneNumber(country.phone_code, currentParsed.number) : country.phone_code;
                                          setContacts(contacts.map(c => c.id === contact.id ? {
                                            ...c,
                                            mobile: newNumber
                                          } : c));
                                        }}
                                      >
                                        {country.phone_code} {country.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {showContactMobileCodeDropdowns[contact.id] && getFilteredCountryCodeOptions(contactMobileCodeSearchTerms[contact.id] || '').length === 0 && contactMobileCodeSearchTerms[contact.id] && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 w-max min-w-[14rem] rounded-lg border border-base-300 bg-base-100 p-4 text-center text-base-content/60 shadow-lg">
                                    No country codes found
                                  </div>
                                )}
                              </div>
                              <input
                                type="tel"
                                placeholder="Enter mobile"
                                className="input input-bordered min-w-0 flex-1"
                                value={parsePhoneNumber(contact.mobile).number}
                                onChange={(e) => {
                                  const { countryCode } = parsePhoneNumber(contact.mobile);
                                  setContacts(contacts.map(c => c.id === contact.id ? {
                                    ...c,
                                    mobile: formatPhoneNumber(countryCode, e.target.value)
                                  } : c));
                                }}
                              />
                            </div>
                          ) : contact.mobile && contact.mobile !== '---' ? (
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => {
                                  // Show modal for US (+1), Australia (+61), UK (+44), and South Africa (+27) numbers
                                  const normalizedPhone = contact.mobile.replace(/[\s\-\(\)]/g, '');
                                  const isSupportedCountry =
                                    normalizedPhone.startsWith('+1') || (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10) || // US/Canada
                                    normalizedPhone.startsWith('+61') || (normalizedPhone.startsWith('61') && normalizedPhone.length >= 10) || // Australia
                                    normalizedPhone.startsWith('+44') || (normalizedPhone.startsWith('44') && normalizedPhone.length >= 10) || // UK
                                    normalizedPhone.startsWith('+27') || (normalizedPhone.startsWith('27') && normalizedPhone.length >= 10); // South Africa

                                  if (isSupportedCountry) {
                                    setCallPhoneNumber(contact.mobile);
                                    setCallContactName(contact.name || '');
                                    setIsCallModalOpen(true);
                                  } else {
                                    // For other countries, call directly
                                    window.open(`tel:${contact.mobile}`, '_self');
                                  }
                                }}
                                className="text-base text-gray-900 hover:text-purple-600 flex items-center justify-end gap-2 transition-colors cursor-pointer"
                              >
                                <span className="text-base font-medium">{contact.mobile}</span>
                              </button>
                              {renderContactCopyButton(contact.mobile, 'Mobile')}
                            </div>
                          ) : (
                            <div className="text-base text-gray-900 flex items-center justify-end gap-2">
                              <span className="text-base font-medium">{contact.mobile}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Phone */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Phone</label>
                        <div className="flex min-w-0 flex-1 justify-end">
                          {contact.isMain && isEditingMainContact ? (
                            <div className="flex w-full min-w-0 gap-1.5 sm:gap-2">
                              <div className="relative w-[4.5rem] shrink-0 sm:w-20" ref={mainContactPhoneCodeInputRef}>
                                <input
                                  type="text"
                                  className="input input-bordered w-full px-2 text-sm"
                                  value={mainContactPhoneCodeSearchTerm}
                                  onChange={(e) => {
                                    setMainContactPhoneCodeSearchTerm(e.target.value);
                                    setShowMainContactPhoneCodeDropdown(true);
                                  }}
                                  onFocus={() => {
                                    setShowMainContactPhoneCodeDropdown(true);
                                    setMainContactPhoneCodeSearchTerm('');
                                  }}
                                  placeholder={selectedMainContactPhoneCode || '+972'}
                                />
                                {showMainContactPhoneCodeDropdown && getFilteredCountryCodeOptions(mainContactPhoneCodeSearchTerm).length > 0 && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 max-h-60 w-max min-w-[14rem] overflow-y-auto rounded-lg border border-base-300 bg-base-100 shadow-lg">
                                    {getFilteredCountryCodeOptions(mainContactPhoneCodeSearchTerm).map(country => (
                                      <button
                                        key={`${country.phone_code}-${country.id}`}
                                        type="button"
                                        className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                        onClick={() => {
                                          setSelectedMainContactPhoneCode(country.phone_code);
                                          setMainContactPhoneCodeSearchTerm(country.phone_code);
                                          setShowMainContactPhoneCodeDropdown(false);
                                          const currentParsed = parsePhoneNumber(editedMainContact.phone);
                                          const newNumber = currentParsed.number ? formatPhoneNumber(country.phone_code, currentParsed.number) : country.phone_code;
                                          setEditedMainContact({
                                            ...editedMainContact,
                                            phone: newNumber
                                          });
                                        }}
                                      >
                                        {country.phone_code} {country.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {showMainContactPhoneCodeDropdown && getFilteredCountryCodeOptions(mainContactPhoneCodeSearchTerm).length === 0 && mainContactPhoneCodeSearchTerm && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 w-max min-w-[14rem] rounded-lg border border-base-300 bg-base-100 p-4 text-center text-base-content/60 shadow-lg">
                                    No country codes found
                                  </div>
                                )}
                              </div>
                              <input
                                type="tel"
                                placeholder="Enter phone"
                                className="input input-bordered min-w-0 flex-1"
                                value={parsePhoneNumber(editedMainContact.phone).number}
                                onChange={(e) => {
                                  const { countryCode } = parsePhoneNumber(editedMainContact.phone);
                                  setEditedMainContact({
                                    ...editedMainContact,
                                    phone: formatPhoneNumber(countryCode, e.target.value)
                                  });
                                }}
                              />
                            </div>
                          ) : contact.isEditing ? (
                            <div className="flex w-full min-w-0 gap-1.5 sm:gap-2">
                              <div
                                className="relative w-[4.5rem] shrink-0 sm:w-20"
                                ref={(el) => {
                                  if (el) {
                                    contactPhoneCodeInputRefs.current[contact.id] = el;
                                  } else {
                                    delete contactPhoneCodeInputRefs.current[contact.id];
                                  }
                                }}
                              >
                                <input
                                  type="text"
                                  className="input input-bordered w-full px-2 text-sm"
                                  value={contactPhoneCodeSearchTerms[contact.id] || ''}
                                  onChange={(e) => {
                                    setContactPhoneCodeSearchTerms({ ...contactPhoneCodeSearchTerms, [contact.id]: e.target.value });
                                    setShowContactPhoneCodeDropdowns({ ...showContactPhoneCodeDropdowns, [contact.id]: true });
                                  }}
                                  onFocus={() => {
                                    setShowContactPhoneCodeDropdowns({ ...showContactPhoneCodeDropdowns, [contact.id]: true });
                                    setContactPhoneCodeSearchTerms({ ...contactPhoneCodeSearchTerms, [contact.id]: '' });
                                  }}
                                  placeholder={selectedContactPhoneCodes[contact.id] || parsePhoneNumber(contact.phone).countryCode || '+972'}
                                />
                                {showContactPhoneCodeDropdowns[contact.id] && getFilteredCountryCodeOptions(contactPhoneCodeSearchTerms[contact.id] || '').length > 0 && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 max-h-60 w-max min-w-[14rem] overflow-y-auto rounded-lg border border-base-300 bg-base-100 shadow-lg">
                                    {getFilteredCountryCodeOptions(contactPhoneCodeSearchTerms[contact.id] || '').map(country => (
                                      <button
                                        key={`${country.phone_code}-${country.id}`}
                                        type="button"
                                        className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                        onClick={() => {
                                          setSelectedContactPhoneCodes({ ...selectedContactPhoneCodes, [contact.id]: country.phone_code });
                                          setContactPhoneCodeSearchTerms({ ...contactPhoneCodeSearchTerms, [contact.id]: country.phone_code });
                                          setShowContactPhoneCodeDropdowns({ ...showContactPhoneCodeDropdowns, [contact.id]: false });
                                          const currentParsed = parsePhoneNumber(contact.phone);
                                          const newNumber = currentParsed.number ? formatPhoneNumber(country.phone_code, currentParsed.number) : country.phone_code;
                                          setContacts(contacts.map(c => c.id === contact.id ? {
                                            ...c,
                                            phone: newNumber
                                          } : c));
                                        }}
                                      >
                                        {country.phone_code} {country.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {showContactPhoneCodeDropdowns[contact.id] && getFilteredCountryCodeOptions(contactPhoneCodeSearchTerms[contact.id] || '').length === 0 && contactPhoneCodeSearchTerms[contact.id] && (
                                  <div className="absolute bottom-full left-0 z-[9999] mb-1 w-max min-w-[14rem] rounded-lg border border-base-300 bg-base-100 p-4 text-center text-base-content/60 shadow-lg">
                                    No country codes found
                                  </div>
                                )}
                              </div>
                              <input
                                type="tel"
                                placeholder="Enter phone"
                                className="input input-bordered min-w-0 flex-1"
                                value={parsePhoneNumber(contact.phone).number}
                                onChange={(e) => {
                                  const { countryCode } = parsePhoneNumber(contact.phone);
                                  setContacts(contacts.map(c => c.id === contact.id ? {
                                    ...c,
                                    phone: formatPhoneNumber(countryCode, e.target.value)
                                  } : c));
                                }}
                              />
                            </div>
                          ) : contact.phone && contact.phone !== '---' ? (
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => {
                                  // Show modal for US (+1), Australia (+61), UK (+44), and South Africa (+27) numbers
                                  const normalizedPhone = contact.phone.replace(/[\s\-\(\)]/g, '');
                                  const isSupportedCountry =
                                    normalizedPhone.startsWith('+1') || (normalizedPhone.startsWith('1') && normalizedPhone.length >= 10) || // US/Canada
                                    normalizedPhone.startsWith('+61') || (normalizedPhone.startsWith('61') && normalizedPhone.length >= 10) || // Australia
                                    normalizedPhone.startsWith('+44') || (normalizedPhone.startsWith('44') && normalizedPhone.length >= 10) || // UK
                                    normalizedPhone.startsWith('+27') || (normalizedPhone.startsWith('27') && normalizedPhone.length >= 10); // South Africa

                                  if (isSupportedCountry) {
                                    setCallPhoneNumber(contact.phone);
                                    setCallContactName(contact.name || '');
                                    setIsCallModalOpen(true);
                                  } else {
                                    // For other countries, call directly
                                    window.open(`tel:${contact.phone}`, '_self');
                                  }
                                }}
                                className="text-base text-gray-900 hover:text-purple-600 flex items-center justify-end gap-2 transition-colors cursor-pointer"
                              >
                                <span className="text-base font-medium">{contact.phone}</span>
                              </button>
                              {renderContactCopyButton(contact.phone, 'Phone')}
                            </div>
                          ) : (
                            <div className="text-base text-gray-900 flex items-center justify-end gap-2">
                              <span className="text-base font-medium">{contact.phone}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Email */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Email</label>
                        <div className="min-w-0 flex-1">
                          {contact.isMain && isEditingMainContact ? (
                            <input
                              type="email"
                              placeholder="Enter email"
                              className="input input-bordered w-full min-w-0"
                              value={editedMainContact.email}
                              onChange={(e) => setEditedMainContact({ ...editedMainContact, email: e.target.value })}
                            />
                          ) : contact.isEditing ? (
                            <input
                              type="email"
                              placeholder="Enter email"
                              className="input input-bordered w-full min-w-0"
                              value={contact.email}
                              onChange={(e) => setContacts(contacts.map(c => c.id === contact.id ? { ...c, email: e.target.value } : c))}
                            />
                          ) : contact.email && contact.email !== '---' ? (
                            <div className="flex items-center justify-end gap-1">
                              <a href={`mailto:${contact.email}`} className="text-base text-gray-900 hover:text-purple-600 flex items-center justify-end gap-2 transition-colors">
                                <span className="text-base font-medium">{contact.email}</span>
                              </a>
                              {renderContactCopyButton(contact.email, 'Email')}
                            </div>
                          ) : (
                            <div className="text-base text-gray-900 flex items-center justify-end gap-2">
                              <span className="text-base font-medium">{contact.email}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* ID / Passport */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">ID / Passport</label>
                        <div className="min-w-0 flex-1">
                          {contact.isMain && isEditingMainContact ? (
                            <input
                              type="text"
                              placeholder="Enter ID or passport number"
                              className="input input-bordered w-full min-w-0"
                              value={editedMainContact.id_passport}
                              onChange={(e) => setEditedMainContact({ ...editedMainContact, id_passport: e.target.value })}
                            />
                          ) : contact.isEditing ? (
                            <input
                              type="text"
                              placeholder="Enter ID or passport number"
                              className="input input-bordered w-full min-w-0"
                              value={contact.id_passport && contact.id_passport !== '---' ? contact.id_passport : ''}
                              onChange={(e) => setContacts(contacts.map(c => c.id === contact.id ? { ...c, id_passport: e.target.value } : c))}
                            />
                          ) : (
                            <div className="text-base text-gray-900 text-right">
                              <span className="text-base font-medium">{contact.id_passport || '---'}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Address */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Address</label>
                        <div className="min-w-0 flex-1">
                          {contact.isMain && isEditingMainContact ? (
                            <input
                              type="text"
                              placeholder="Enter address"
                              className="input input-bordered w-full min-w-0"
                              value={editedMainContact.address}
                              onChange={(e) => setEditedMainContact({ ...editedMainContact, address: e.target.value })}
                            />
                          ) : contact.isEditing ? (
                            <input
                              type="text"
                              placeholder="Enter address"
                              className="input input-bordered w-full min-w-0"
                              value={contact.address && contact.address !== '---' ? contact.address : ''}
                              onChange={(e) => setContacts(contacts.map(c => c.id === contact.id ? { ...c, address: e.target.value } : c))}
                            />
                          ) : (
                            <div className="flex items-center justify-end gap-1">
                              <span className="text-base font-medium text-right">{normalizeContactAddress(contact.address) || '---'}</span>
                              {normalizeContactAddress(contact.address) ? renderContactCopyButton(normalizeContactAddress(contact.address), 'Address') : null}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Country */}
                      <div className="flex min-w-0 items-start justify-between gap-2 py-2.5 sm:gap-3">
                        <label className="w-16 shrink-0 pt-2.5 text-sm font-medium text-gray-400 sm:w-28">Country</label>
                        <div className="min-w-0 flex-1">
                          {contact.isMain && isEditingMainContact ? (
                            <div className="relative" ref={mainContactCountryInputRef}>
                              <input
                                type="text"
                                className="input input-bordered w-full min-w-0"
                                value={mainContactCountrySearchTerm}
                                onChange={(e) => {
                                  setMainContactCountrySearchTerm(e.target.value);
                                  setShowMainContactCountryDropdown(true);
                                  if (e.target.value !== countries.find(c => c.id === editedMainContact.country_id)?.name) {
                                    setEditedMainContact({ ...editedMainContact, country_id: null });
                                  }
                                }}
                                onFocus={() => setShowMainContactCountryDropdown(true)}
                                placeholder="Search or type country..."
                              />
                              {showMainContactCountryDropdown && filteredMainContactCountryOptions.length > 0 && (
                                <div className="absolute z-[9999] w-full bottom-full mb-1 bg-base-100 border border-base-300 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                                  {filteredMainContactCountryOptions.map(country => (
                                    <button
                                      key={country.id}
                                      type="button"
                                      className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                      onClick={() => handleMainContactCountrySelect(country.id, country.name)}
                                    >
                                      {country.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {showMainContactCountryDropdown && filteredMainContactCountryOptions.length === 0 && mainContactCountrySearchTerm && (
                                <div className="absolute z-[9999] w-full bottom-full mb-1 bg-base-100 border border-base-300 rounded-lg shadow-lg p-4 text-center text-base-content/60">
                                  No countries found
                                </div>
                              )}
                            </div>
                          ) : contact.isEditing ? (
                            <div
                              className="relative"
                              ref={(el) => {
                                if (el) {
                                  contactCountryInputRefs.current[contact.id] = el;
                                } else {
                                  delete contactCountryInputRefs.current[contact.id];
                                }
                              }}
                            >
                              <input
                                type="text"
                                className="input input-bordered w-full min-w-0"
                                value={contactCountrySearchTerms[contact.id] || ''}
                                onChange={(e) => {
                                  setContactCountrySearchTerms({ ...contactCountrySearchTerms, [contact.id]: e.target.value });
                                  setShowContactCountryDropdowns({ ...showContactCountryDropdowns, [contact.id]: true });
                                  if (e.target.value !== countries.find(c => c.id === contact.country_id)?.name) {
                                    setContacts(contacts.map(c => c.id === contact.id ? { ...c, country_id: null } : c));
                                  }
                                }}
                                onFocus={() => setShowContactCountryDropdowns({ ...showContactCountryDropdowns, [contact.id]: true })}
                                placeholder="Search or type country..."
                              />
                              {showContactCountryDropdowns[contact.id] && getFilteredContactCountryOptions(contact.id).length > 0 && (
                                <div className="absolute z-[9999] w-full bottom-full mb-1 bg-base-100 border border-base-300 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                                  {getFilteredContactCountryOptions(contact.id).map(country => (
                                    <button
                                      key={country.id}
                                      type="button"
                                      className="w-full text-left px-4 py-2 hover:bg-base-200 transition-colors"
                                      onClick={() => handleContactCountrySelect(contact.id, country.id, country.name)}
                                    >
                                      {country.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {showContactCountryDropdowns[contact.id] && getFilteredContactCountryOptions(contact.id).length === 0 && contactCountrySearchTerms[contact.id] && (
                                <div className="absolute z-[9999] w-full bottom-full mb-1 bg-base-100 border border-base-300 rounded-lg shadow-lg p-4 text-center text-base-content/60">
                                  No countries found
                                </div>
                              )}
                            </div>
                          ) : contact.country_id ? (
                            <div className="text-base text-gray-900 text-right">
                              {countries.find(c => c.id === contact.country_id)?.name || '---'}
                            </div>
                          ) : (
                            <div className="text-base text-gray-500 text-right">---</div>
                          )}
                        </div>
                      </div>
                      </div>
                    ) : (
                      <div className="mt-4 space-y-3">
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Mobile</div>
                          <div className="flex items-center gap-0.5 min-w-0">
                            {hasContactValue(contact.mobile) ? (
                              <button
                                type="button"
                                className="text-base text-gray-800 font-medium truncate hover:text-primary text-left"
                                onClick={() => openContactPhone(contact.mobile, contact.name || '')}
                              >
                                {displayContactValue(contact.mobile)}
                              </button>
                            ) : (
                              <span className="text-base text-gray-800 font-medium">-</span>
                            )}
                            {renderContactCopyButton(contact.mobile, 'Mobile')}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Phone</div>
                          <div className="flex items-center gap-0.5 min-w-0">
                            {hasContactValue(contact.phone) ? (
                              <button
                                type="button"
                                className="text-base text-gray-800 font-medium truncate hover:text-primary text-left"
                                onClick={() => openContactPhone(contact.phone, contact.name || '')}
                              >
                                {displayContactValue(contact.phone)}
                              </button>
                            ) : (
                              <span className="text-base text-gray-800 font-medium">-</span>
                            )}
                            {renderContactCopyButton(contact.phone, 'Phone')}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Email</div>
                          <div className="flex items-center gap-0.5 min-w-0">
                            {hasContactValue(contact.email) ? (
                              <a
                                href={`mailto:${contact.email}`}
                                className="text-base text-gray-800 font-medium truncate hover:text-primary"
                              >
                                {displayContactValue(contact.email)}
                              </a>
                            ) : (
                              <span className="text-base text-gray-800 font-medium">-</span>
                            )}
                            {renderContactCopyButton(contact.email, 'Email')}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Passport</div>
                          <div className="text-base text-gray-800 font-medium truncate">
                            {displayContactValue(contact.id_passport)}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Address</div>
                          <div className="flex items-center gap-0.5 min-w-0">
                            <div className="text-base text-gray-800 font-medium break-words">
                              {normalizeContactAddress(contact.address) || '-'}
                            </div>
                            {normalizeContactAddress(contact.address) ? renderContactCopyButton(normalizeContactAddress(contact.address), 'Address') : null}
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm text-gray-400 mb-0.5">Country</div>
                          <div className="text-base text-gray-800 font-medium truncate">
                            {contact.country_id
                              ? countries.find((c) => c.id === contact.country_id)?.name || '-'
                              : '-'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Documents */}
                  {!editing ? (
                    <div className="px-5 pt-4 pb-5 bg-[#fafbfc] border-t border-[#eef0f4] flex-1 flex flex-col">
                      <div className="flex items-center justify-between mb-3">
                        <h5 className="text-[11px] font-semibold tracking-wider text-gray-500 uppercase">
                          Documents
                        </h5>
                        <div className="relative">
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs h-7 min-h-7 gap-1 text-gray-600 hover:bg-white"
                            onClick={() =>
                              setOpenDocsAddMenuId((id) =>
                                id === contact.id ? null : contact.id,
                              )
                            }
                          >
                            <PlusIcon className="h-3.5 w-3.5" />
                            Add
                          </button>
                          {openDocsAddMenuId === contact.id && (
                            <>
                              <button
                                type="button"
                                className="fixed inset-0 z-40 cursor-default"
                                aria-label="Close menu"
                                onClick={() => setOpenDocsAddMenuId(null)}
                              />
                              <div className="absolute right-0 top-full mt-1 z-50 min-w-[170px] rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                                {canCreateContract && (
                                  <button
                                    type="button"
                                    className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                                    onClick={() => {
                                      setOpenDocsAddMenuId(null);
                                      setContractForm((prev) => ({
                                        ...prev,
                                        contactId: contact.id,
                                      }));
                                      setShowContractCreation(true);
                                    }}
                                  >
                                    Create contract
                                  </button>
                                )}
                                {typeof contact.id === 'number' && (
                                  <button
                                    type="button"
                                    className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                                    onClick={() => {
                                      setOpenDocsAddMenuId(null);
                                      poaOpenCreateByContactRef.current[contact.id]?.();
                                    }}
                                  >
                                    Add POA
                                  </button>
                                )}
                                {!canCreateContract && typeof contact.id !== 'number' && (
                                  <div className="px-3 py-2 text-sm text-gray-400">
                                    No options available
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {contact.id === mainContactId && cardContract && (
                        <div
                          role="button"
                          tabIndex={0}
                          className="grid grid-cols-[40px_minmax(0,1fr)_auto] gap-3 items-center p-3 bg-white rounded-[10px] cursor-pointer hover:bg-gray-50/80 transition-colors"
                          onClick={() => handleViewContract(cardContract.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleViewContract(cardContract.id);
                            }
                          }}
                        >
                          <div className="h-10 w-10 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                            <DocumentTextIcon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-gray-900 truncate">
                              {cardContract.name || 'Contract'}
                            </div>
                            <div className="mt-0.5 text-sm text-gray-500">Contract</div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={documentStatusBadgeClass(cardContract.status)}>
                              {cardContract.status}
                            </span>
                            <div className="relative" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-xs btn-square h-9 w-9 min-h-9 text-gray-500"
                                aria-label="Contract actions"
                                onClick={() =>
                                  setOpenContractMenuId((id) =>
                                    id === cardContract.id ? null : cardContract.id,
                                  )
                                }
                              >
                                <EllipsisHorizontalIcon className="h-5 w-5" />
                              </button>
                              {openContractMenuId === cardContract.id && (
                                <>
                                  <button
                                    type="button"
                                    className="fixed inset-0 z-40 cursor-default"
                                    aria-label="Close menu"
                                    onClick={() => setOpenContractMenuId(null)}
                                  />
                                  <div className="absolute right-0 top-full mt-1 z-50 min-w-[190px] rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                                    <button
                                      type="button"
                                      className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                                      disabled={!docsLeadNumber}
                                      onClick={() => {
                                        setOpenContractMenuId(null);
                                        openPhysicalContractDocs();
                                      }}
                                    >
                                      View physical contract
                                    </button>
                                    {cardContract.status === 'signed' && (
                                      <button
                                        type="button"
                                        className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                                        disabled={archivingContractId === cardContract.id}
                                        onClick={() => {
                                          setOpenContractMenuId(null);
                                          if (
                                            window.confirm(
                                              'Archive this signed contract and create a new draft from it? The signed copy is kept under Archived, and the new draft starts without the signature and date.',
                                            )
                                          ) {
                                            handleArchiveContract(cardContract.id);
                                          }
                                        }}
                                      >
                                        {archivingContractId === cardContract.id
                                          ? 'Archiving…'
                                          : 'Archive & create new'}
                                      </button>
                                    )}
                                    {cardContract.status === 'draft' && (
                                      <button
                                        type="button"
                                        className="w-full px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50"
                                        onClick={() => {
                                          setOpenContractMenuId(null);
                                          if (
                                            window.confirm(
                                              'Are you sure you want to delete this contract? This action cannot be undone.',
                                            )
                                          ) {
                                            handleDeleteContract(cardContract.id);
                                          }
                                        }}
                                      >
                                        Delete
                                      </button>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {typeof contact.id === 'number' && (
                        <div className={cardContract && contact.id === mainContactId ? 'mt-2' : ''}>
                          <ContactPoaSection
                            contactId={contact.id}
                            contact={{
                              name: contact.name,
                              email: contact.email,
                              phone: contact.phone,
                              mobile: contact.mobile,
                              id_passport: contact.id_passport,
                            }}
                            newLeadId={poaLeadIds.newLeadId}
                            legacyLeadId={poaLeadIds.legacyLeadId}
                            variant="compact"
                            hideAddButton
                            onRegisterActions={(actions) => {
                              if (actions) {
                                poaOpenCreateByContactRef.current[contact.id] = actions.openCreate;
                              } else {
                                delete poaOpenCreateByContactRef.current[contact.id];
                              }
                            }}
                          />
                        </div>
                      )}

                      {(archivedContracts[contact.id]?.length ?? 0) > 0 && (
                        <div className="mt-3 pt-3 border-t border-[#eef0f4]">
                          <h6 className="text-[11px] font-semibold tracking-wider text-gray-400 uppercase mb-2">
                            Archived
                          </h6>
                          <div className="flex flex-col gap-2">
                            {archivedContracts[contact.id].map((archived) => (
                              <div
                                key={archived.id}
                                role="button"
                                tabIndex={0}
                                className="grid grid-cols-[40px_minmax(0,1fr)_auto] gap-3 items-center p-3 bg-white/60 rounded-[10px] cursor-pointer hover:bg-white transition-colors"
                                onClick={() => handleViewContract(archived.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleViewContract(archived.id);
                                  }
                                }}
                              >
                                <div className="h-10 w-10 rounded-lg bg-gray-100 text-gray-400 flex items-center justify-center shrink-0">
                                  <ArchiveBoxIcon className="h-5 w-5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-sm font-medium text-gray-600 truncate">
                                    {archived.name || 'Contract'}
                                  </div>
                                  <div className="mt-0.5 text-xs text-gray-400">
                                    {archived.archived_at
                                      ? `Archived ${new Date(archived.archived_at).toLocaleDateString()}`
                                      : 'Archived'}
                                  </div>
                                </div>
                                <span className="text-xs text-gray-400 shrink-0">{archived.status}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {!(cardContract && contact.id === mainContactId) &&
                        (archivedContracts[contact.id]?.length ?? 0) === 0 &&
                        typeof contact.id !== 'number' && (
                          <p className="text-xs text-gray-400 py-1">No documents yet</p>
                        )}
                    </div>
                  ) : (
                    <div className="flex-1 bg-[#fafbfc] border-t border-[#eef0f4]" aria-hidden />
                  )}
                </div>
              );
            })}

            {/* Add Contact — same height as contact cards on desktop; mobile copy sits above the row */}
            <div className="hidden h-full min-h-0 self-stretch md:block">
              <button
                type="button"
                onClick={handleCreateNewContact}
                className="h-full w-full rounded-2xl border border-dashed border-[#d5d9e2] bg-white/60 hover:bg-white hover:border-primary/40 transition-colors flex flex-col items-center justify-center gap-2 px-6 py-8 text-center"
              >
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gray-50 text-gray-500">
                  <PlusIcon className="h-8 w-8" />
                </span>
                <span className="text-lg font-semibold text-gray-800">Add another contact</span>
                <span className="text-sm text-gray-500 max-w-[240px]">
                  Create a secondary contact for this client
                </span>
              </button>
            </div>
          </div>
        </div>

      </div>



      {/* Contract Creation Modal */}
      {showContractCreation && typeof window !== 'undefined' && createPortal(
        <>
          <div className="fixed inset-0 bg-black/30 transition-opacity duration-300 z-[9999]" onClick={() => {
            setShowContractCreation(false);
            setTemplateSearchQuery(''); // Reset search when closing
            setShowTemplateDropdown(false); // Close dropdown when closing
            setTemplateSearchQuery(''); // Reset search when closing
          }} />
          <div className="fixed top-0 right-0 h-screen w-full max-w-md bg-white shadow-2xl flex flex-col animate-slideInRight z-[10000] overflow-hidden">
            {/* Header - Fixed at top */}
            <div className="flex-shrink-0 p-8 pb-4 border-b border-gray-200">
              <button className="btn btn-ghost btn-circle absolute top-4 right-4" onClick={() => {
                setShowContractCreation(false);
                setTemplateSearchQuery(''); // Reset search when closing
                setShowTemplateDropdown(false); // Close dropdown when closing
              }}>
                <XMarkIcon className="w-6 h-6" />
              </button>
              <h2 className="text-2xl font-bold mb-2 pr-10">Create Contract</h2>
              {contractForm.contactId && (
                <p className="text-sm text-gray-600">
                  For: {contacts.find(c => c.id === contractForm.contactId)?.name || 'Unknown Contact'}
                </p>
              )}
            </div>

            {/* Scrollable Content Area */}
            <div className="flex-1 overflow-y-auto p-8 pt-6 space-y-6">

              {/* Template Selection */}
              <div className="relative">
                <label className="block text-sm font-medium text-gray-700 mb-2">Contract Template</label>

                {/* Searchable Input with Dropdown */}
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search and select a template..."
                    className="input input-bordered w-full"
                    value={
                      contractForm.selectedTemplateId && !templateSearchQuery
                        ? contractTemplates.find(t => t.id === contractForm.selectedTemplateId)?.name || ''
                        : templateSearchQuery
                    }
                    onChange={(e) => {
                      const value = e.target.value;
                      setTemplateSearchQuery(value);
                      setShowTemplateDropdown(true);
                      // Clear selected template if user starts typing
                      if (contractForm.selectedTemplateId) {
                        setContractForm(prev => ({ ...prev, selectedTemplateId: '' }));
                      }
                    }}
                    onFocus={(e) => {
                      setShowTemplateDropdown(true);
                      // If template is selected, select all text for easy replacement
                      if (contractForm.selectedTemplateId && !templateSearchQuery) {
                        e.target.select();
                      }
                    }}
                    onBlur={() => {
                      // Delay closing to allow click on dropdown item
                      setTimeout(() => setShowTemplateDropdown(false), 200);
                    }}
                  />

                  {/* Dropdown Arrow */}
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 btn btn-ghost btn-sm"
                    onClick={() => setShowTemplateDropdown(!showTemplateDropdown)}
                  >
                    <svg
                      className={`w-4 h-4 transition-transform ${showTemplateDropdown ? 'rotate-180' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {/* Dropdown Menu */}
                  {showTemplateDropdown && (
                    <div className="absolute z-50 w-full mt-1 bg-white border border-gray-300 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                      {contractTemplates
                        .filter(template => {
                          if (!templateSearchQuery.trim()) return true;
                          const searchLower = templateSearchQuery.toLowerCase();
                          return template.name.toLowerCase().includes(searchLower);
                        })
                        .length === 0 ? (
                        <div className="p-3 text-sm text-gray-500">
                          No templates found matching "{templateSearchQuery}"
                        </div>
                      ) : (
                        contractTemplates
                          .filter(template => {
                            if (!templateSearchQuery.trim()) return true;
                            const searchLower = templateSearchQuery.toLowerCase();
                            return template.name.toLowerCase().includes(searchLower);
                          })
                          .map(template => (
                            <div
                              key={template.id}
                              className={`px-4 py-2 cursor-pointer hover:bg-gray-100 ${contractForm.selectedTemplateId === template.id ? 'bg-blue-50' : ''
                                }`}
                              onMouseDown={(e) => {
                                e.preventDefault(); // Prevent input blur
                                setContractForm(prev => ({ ...prev, selectedTemplateId: template.id }));
                                setTemplateSearchQuery('');
                                setShowTemplateDropdown(false);
                              }}
                            >
                              {template.name}
                            </div>
                          ))
                      )}
                    </div>
                  )}
                </div>

                {/* Clear button if template is selected */}
                {contractForm.selectedTemplateId && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs mt-2"
                    onClick={() => {
                      setContractForm(prev => ({ ...prev, selectedTemplateId: '' }));
                      setTemplateSearchQuery('');
                    }}
                  >
                    Clear selection
                  </button>
                )}
              </div>
            </div>

            {/* Footer - Fixed at bottom */}
            <div className="flex-shrink-0 p-8 pt-4 border-t border-gray-200 bg-white">
              <div className="flex gap-3">
                <button
                  className="btn btn-primary flex-1"
                  onClick={handleCreateContract}
                  disabled={!contractForm.selectedTemplateId}
                >
                  Create Contract
                </button>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setShowContractCreation(false);
                    setTemplateSearchQuery(''); // Reset search when closing
                    setShowTemplateDropdown(false); // Close dropdown when closing
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Legacy Contract Viewing Modal */}
      {viewingContract && viewingContract.contractHtml && typeof window !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 bg-white flex flex-col">
          <style>
            {`
              .inline-input {
                display: inline-block !important;
                vertical-align: middle !important;
                border: 2px solid #3b82f6 !important;
                border-radius: 6px !important;
                padding: 4px 8px !important;
                margin: 0 4px !important;
                min-width: 150px !important;
                font-family: inherit !important;
                font-size: 14px !important;
                background: #ffffff !important;
                color: #374151 !important;
                box-shadow: 0 1px 3px rgba(0,0,0,0.1) !important;
                line-height: 1.5 !important;
                height: auto !important;
              }
              .text-field-wrapper {
                display: inline-block !important;
                position: relative !important;
                margin: 0 4px !important;
              }
              .text-field-remove-btn {
                position: absolute !important;
                top: -8px !important;
                right: -8px !important;
                width: 20px !important;
                height: 20px !important;
                border-radius: 50% !important;
                background: #ef4444 !important;
                color: white !important;
                border: none !important;
                cursor: pointer !important;
                display: flex !important;
                align-items: center !important;
                justify-content: center !important;
                font-size: 12px !important;
                line-height: 1 !important;
                padding: 0 !important;
                box-shadow: 0 2px 4px rgba(0,0,0,0.2) !important;
                z-index: 10 !important;
              }
              .text-field-remove-btn:hover {
                background: #dc2626 !important;
                transform: scale(1.1) !important;
              }
              .signature-pad {
                display: inline-block !important;
                vertical-align: middle !important;
                border: 2px dashed #3b82f6 !important;
                border-radius: 6px !important;
                padding: 12px !important;
                margin: 0 4px !important;
                min-width: 180px !important;
                min-height: 50px !important;
                background: #f8fafc !important;
                cursor: pointer !important;
                text-align: center !important;
                font-size: 14px !important;
                color: #6b7280 !important;
                font-weight: 500 !important;
                line-height: 1.5 !important;
              }
              .signature-input {
                display: inline-block !important;
                vertical-align: middle !important;
                border: 2px solid #3b82f6 !important;
                border-radius: 6px !important;
                padding: 4px 8px !important;
                margin: 0 4px !important;
                min-width: 150px !important;
                font-family: inherit !important;
                font-size: 14px !important;
                background: #ffffff !important;
                color: #374151 !important;
                box-shadow: 0 1px 3px rgba(0,0,0,0.1) !important;
                line-height: 1.5 !important;
                height: auto !important;
              }
              /* Auto-detect and right-align Hebrew text */
              .prose p,
              .prose h1,
              .prose h2,
              .prose h3,
              .prose h4,
              .prose h5,
              .prose h6,
              .prose div,
              .prose li,
              .prose span {
                unicode-bidi: plaintext;
                text-align: right !important;
                direction: rtl !important;
              }
              /* Right alignment for Hebrew text - explicit classes */
              .ql-align-right {
                text-align: right !important;
              }
              .ql-direction-rtl {
                direction: rtl !important;
              }
              /* Ensure paragraphs with right alignment are properly aligned */
              p.ql-align-right {
                text-align: right !important;
                direction: rtl !important;
              }
              /* Override any conflicting alignment */
              .prose p.ql-align-right {
                text-align: right !important;
                direction: rtl !important;
              }
              /* Specific styling for signature images */
              .signature-image {
                border: none !important;
                background: transparent !important;
                padding: 0 !important;
                margin: 0 !important;
                box-shadow: none !important;
                border-radius: 0 !important;
                display: inline-block !important;
                vertical-align: middle !important;
                max-width: 200px !important;
                max-height: 80px !important;
                object-fit: contain !important;
              }
              /* Right-align signatures in right-aligned paragraphs - use more specific selectors */
              p.ql-align-right .signature-pad,
              p.ql-align-right .signature-pad-placeholder,
              p.ql-align-right .signature-pad-container,
              p.ql-align-right img[alt="Signature"],
              .ql-align-right .signature-pad,
              .ql-align-right .signature-pad-placeholder,
              .ql-align-right .signature-pad-container,
              .ql-align-right img[alt="Signature"],
              .ql-direction-rtl .signature-pad,
              .ql-direction-rtl .signature-pad-placeholder,
              .ql-direction-rtl .signature-pad-container,
              .ql-direction-rtl img[alt="Signature"] {
                text-align: right !important;
                display: inline-block !important;
                direction: rtl !important;
                float: none !important;
              }
              /* Ensure signature images in right-aligned contexts are right-aligned */
              .prose p.ql-align-right img[alt="Signature"],
              .prose .ql-align-right img[alt="Signature"],
              .prose .ql-direction-rtl img[alt="Signature"],
              .prose p.ql-align-right .signature-pad,
              .prose p.ql-align-right .signature-pad-placeholder,
              .prose p.ql-align-right .signature-pad-container,
              .prose .ql-align-right .signature-pad,
              .prose .ql-align-right .signature-pad-placeholder,
              .prose .ql-align-right .signature-pad-container {
                display: inline-block !important;
                text-align: right !important;
                direction: rtl !important;
              }
              /* Right-align the parent paragraph content when it contains signatures */
              .prose p.ql-align-right,
              .prose .ql-align-right {
                text-align: right !important;
                direction: rtl !important;
              }
              /* Make sure all inline elements in RTL paragraphs align right */
              .prose p.ql-align-right *,
              .prose .ql-align-right * {
                text-align: inherit !important;
                direction: inherit !important;
              }
              /* Override for signature elements specifically */
              .prose p.ql-align-right .signature-pad,
              .prose p.ql-align-right .signature-pad-placeholder,
              .prose p.ql-align-right .signature-pad-container,
              .prose p.ql-align-right img[alt="Signature"],
              .prose .ql-align-right .signature-pad,
              .prose .ql-align-right .signature-pad-placeholder,
              .prose .ql-align-right .signature-pad-container,
              .prose .ql-align-right img[alt="Signature"] {
                text-align: right !important;
                direction: rtl !important;
              }
              /* Line breaks and paragraph spacing for contract content */
              .prose p {
                margin-top: 1em !important;
                margin-bottom: 1em !important;
                line-height: 1.75 !important;
              }
              .prose p:first-child {
                margin-top: 0 !important;
              }
              .prose p:last-child {
                margin-bottom: 0 !important;
              }
              .prose br {
                display: block !important;
                content: "" !important;
                margin-top: 0.5em !important;
              }
              .prose p + p {
                margin-top: 1em !important;
              }
              /* Ensure proper spacing for headings */
              .prose h1, .prose h2, .prose h3, .prose h4, .prose h5, .prose h6 {
                margin-top: 1.5em !important;
                margin-bottom: 0.75em !important;
                line-height: 1.5 !important;
              }
              .prose h1:first-child, .prose h2:first-child, .prose h3:first-child,
              .prose h4:first-child, .prose h5:first-child, .prose h6:first-child {
                margin-top: 0 !important;
              }
              /* Ensure lists have proper spacing */
              .prose ul, .prose ol {
                margin-top: 1em !important;
                margin-bottom: 1em !important;
                padding-left: 1.5em !important;
              }
              .prose li {
                margin-top: 0.5em !important;
                margin-bottom: 0.5em !important;
              }
              /* Ensure proper spacing for blockquotes */
              .prose blockquote {
                margin-top: 1.5em !important;
                margin-bottom: 1.5em !important;
                padding-left: 1em !important;
              }
            `}
          </style>
          <div className="flex flex-col h-full">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-gray-200 bg-gray-50 flex-shrink-0">
              <div>
                <h3 className="text-2xl font-bold text-gray-900">
                  {viewingContract.mode === 'edit' ? 'Edit Legacy Contract' : 'Legacy Contract'}
                </h3>
                <p className="text-sm text-gray-600 mt-1">
                  Status: <span className={`font-semibold ${viewingContract.status === 'signed' ? 'text-green-600' : 'text-yellow-600'}`}>
                    {viewingContract.status === 'signed' ? 'Signed' : 'Draft'}
                  </span>
                  {viewingContract.mode === 'edit' && (
                    <span className="ml-2 text-blue-600 font-semibold">(Editable)</span>
                  )}
                </p>
              </div>
              <button
                className="btn btn-ghost btn-lg"
                onClick={() => setViewingContract(null)}
              >
                <XMarkIcon className="w-8 h-8" />
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 p-6 overflow-y-auto">
              <div>
                <h4 className="text-lg font-semibold text-gray-800 mb-4">
                  {viewingContract.status === 'signed'
                    ? 'Signed Contract (Read Only)'
                    : viewingContract.mode === 'edit'
                      ? 'Contract Draft (Editable)'
                      : 'Contract Draft'
                  }
                </h4>
                {viewingContract.mode === 'edit' ? (
                  <div className="border border-gray-300 rounded-lg p-4 flex flex-col">
                    <div className="bg-white rounded-lg flex flex-col">
                      {/* Rich Text Toolbar */}
                      <div className="border-b border-gray-200 p-2 bg-gray-50">
                        <div className="flex flex-wrap gap-2">
                          <button
                            onClick={() => executeCommand('bold')}
                            className="btn btn-sm btn-ghost"
                            title="Bold"
                          >
                            <strong>B</strong>
                          </button>
                          <button
                            onClick={() => executeCommand('italic')}
                            className="btn btn-sm btn-ghost"
                            title="Italic"
                          >
                            <em>I</em>
                          </button>
                          <button
                            onClick={() => executeCommand('underline')}
                            className="btn btn-sm btn-ghost"
                            title="Underline"
                          >
                            <u>U</u>
                          </button>
                          <button
                            onClick={() => executeCommand('strikeThrough')}
                            className="btn btn-sm btn-ghost"
                            title="Strikethrough"
                          >
                            <s>S</s>
                          </button>
                          <div className="divider divider-horizontal mx-1"></div>
                          <button
                            onClick={() => executeCommand('formatBlock', 'p')}
                            className="btn btn-sm btn-ghost"
                            title="Paragraph"
                          >
                            P
                          </button>
                          <button
                            onClick={() => executeCommand('formatBlock', 'h1')}
                            className="btn btn-sm btn-ghost"
                            title="Heading 1"
                          >
                            H1
                          </button>
                          <button
                            onClick={() => executeCommand('formatBlock', 'h2')}
                            className="btn btn-sm btn-ghost"
                            title="Heading 2"
                          >
                            H2
                          </button>
                          <button
                            onClick={() => executeCommand('formatBlock', 'h3')}
                            className="btn btn-sm btn-ghost"
                            title="Heading 3"
                          >
                            H3
                          </button>
                          <div className="divider divider-horizontal mx-1"></div>
                          <button
                            onClick={() => executeCommand('insertUnorderedList')}
                            className="btn btn-sm btn-ghost"
                            title="Bullet List"
                          >
                            • List
                          </button>
                          <button
                            onClick={() => executeCommand('insertOrderedList')}
                            className="btn btn-sm btn-ghost"
                            title="Numbered List"
                          >
                            1. List
                          </button>
                          <div className="divider divider-horizontal mx-1"></div>
                          <button
                            onClick={() => executeCommand('justifyLeft')}
                            className="btn btn-sm btn-ghost"
                            title="Align Left"
                          >
                            ←
                          </button>
                          <button
                            onClick={() => executeCommand('justifyCenter')}
                            className="btn btn-sm btn-ghost"
                            title="Align Center"
                          >
                            ↔
                          </button>
                          <button
                            onClick={() => executeCommand('justifyRight')}
                            className="btn btn-sm btn-ghost"
                            title="Align Right"
                          >
                            →
                          </button>
                          <button
                            onClick={() => executeCommand('justifyFull')}
                            className="btn btn-sm btn-ghost"
                            title="Justify"
                          >
                            ≡
                          </button>
                          <div className="divider divider-horizontal mx-1"></div>
                          <button
                            onClick={insertTextField}
                            className="btn btn-sm btn-primary"
                            title="Add Text Field"
                          >
                            <PlusIcon className="w-4 h-4 mr-1" />
                            Add Field
                          </button>
                        </div>
                      </div>
                      <div
                        className="flex-1 prose prose-lg max-w-none p-4 overflow-y-auto"
                        style={{ maxHeight: 'calc(100vh - 300px)' }}
                      >
                        {viewingContract?.contractHtml && (
                          <div
                            ref={contractEditorRef}
                            className="prose prose-lg max-w-none"
                            contentEditable={viewingContract.mode === 'edit'}
                            suppressContentEditableWarning={true}
                            dangerouslySetInnerHTML={{
                              __html: viewingContract.mode === 'edit'
                                ? processHtmlForEditing(viewingContract.contractHtml)
                                : (viewingContract.status === 'signed' && viewingContract.signedContractHtml
                                  ? processSignedContractHtml(viewingContract.signedContractHtml, viewingContract.signed_at)
                                  : viewingContract.contractHtml)
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white p-6 rounded-lg h-full overflow-y-auto">
                    <div className="prose prose-lg max-w-none">
                      <div
                        className="font-sans text-base leading-relaxed text-gray-800"
                        dangerouslySetInnerHTML={{
                          __html: viewingContract.status === 'signed' && viewingContract.signedContractHtml
                            ? processSignedContractHtml(viewingContract.signedContractHtml, viewingContract.signed_at)
                            : viewingContract.contractHtml || ''
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex justify-end gap-3 p-6 border-t border-gray-200 flex-shrink-0">
              {/* Share button for both edit and signed modes */}
              <button
                className="btn btn-info"
                onClick={async () => {
                  try {
                    console.log('🔍 Creating share link for legacy contract');

                    // Extract the legacy contract ID from the viewingContract.id
                    const legacyContractId = viewingContract.id.replace('legacy_', '');
                    console.log('🔍 Legacy contract ID for sharing:', legacyContractId);

                    // Always fetch the token from database first (to get the latest value, even if state has it)
                    // Convert legacyContractId to number for the database query (lead_leadcontact.id is bigint)
                    const contractIdNum = parseInt(legacyContractId, 10);
                    if (isNaN(contractIdNum)) {
                      console.error('❌ Invalid contract ID:', legacyContractId);
                      toast.error('Invalid contract ID');
                      return;
                    }

                    console.log('🔍 Fetching public token from database with contractId:', contractIdNum);
                    const { data: contractData, error: fetchError } = await supabase
                      .from('lead_leadcontact')
                      .select('public_token')
                      .eq('id', contractIdNum)
                      .maybeSingle();

                    if (fetchError && fetchError.code !== 'PGRST116') {
                      console.error('❌ Error fetching public token:', fetchError);
                      toast.error('Failed to get share link.');
                      return;
                    }

                    let publicToken = contractData?.public_token;

                    // If no token exists in database, generate a new one (for both draft and signed contracts)
                    if (!publicToken) {
                      publicToken = crypto.randomUUID();
                      console.log('🔍 Generated new public token:', publicToken);

                      // Update the contract with the public token (use contractIdNum from above)
                      const { error: updateError } = await supabase
                        .from('lead_leadcontact')
                        .update({ public_token: publicToken })
                        .eq('id', contractIdNum);

                      if (updateError) {
                        console.error('❌ Error updating legacy contract with public token:', updateError);
                        toast.error('Failed to create share link.');
                        return;
                      }

                      // Update the state with the new token so subsequent clicks use the same token
                      setViewingContract(prev => prev ? { ...prev, public_token: publicToken } : null);
                    } else {
                      console.log('🔍 Found existing public token:', publicToken);
                      // Update state to ensure it's in sync
                      if (!viewingContract.public_token || viewingContract.public_token !== publicToken) {
                        setViewingContract(prev => prev ? { ...prev, public_token: publicToken } : null);
                      }
                    }

                    // Create the public URL - always use production domain
                    const publicUrl = `${getFrontendBaseUrl()}/public-legacy-contract/${legacyContractId}/${publicToken}`;
                    console.log('🔍 Public URL created:', publicUrl);

                    // Copy to clipboard - use multiple fallback methods
                    let copySuccess = false;

                    // Method 1: Try modern clipboard API first (works in most modern browsers)
                    try {
                      if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(publicUrl);
                        copySuccess = true;
                        toast.success('Share link copied to clipboard!');
                      }
                    } catch (clipboardError1) {
                      console.log('Modern clipboard API failed, trying fallback...', clipboardError1);
                    }

                    // Method 2: Fallback to execCommand if modern API failed
                    if (!copySuccess) {
                      try {
                        const textarea = document.createElement('textarea');
                        textarea.value = publicUrl;
                        textarea.style.position = 'fixed';
                        textarea.style.left = '0';
                        textarea.style.top = '0';
                        textarea.style.width = '2em';
                        textarea.style.height = '2em';
                        textarea.style.padding = '0';
                        textarea.style.border = 'none';
                        textarea.style.outline = 'none';
                        textarea.style.boxShadow = 'none';
                        textarea.style.background = 'transparent';
                        textarea.setAttribute('readonly', '');
                        document.body.appendChild(textarea);
                        textarea.focus();
                        textarea.select();
                        textarea.setSelectionRange(0, 99999); // For mobile devices
                        const successful = document.execCommand('copy');
                        document.body.removeChild(textarea);

                        if (successful) {
                          copySuccess = true;
                          toast.success('Share link copied to clipboard!');
                        }
                      } catch (clipboardError2) {
                        console.error('❌ Clipboard fallback also failed:', clipboardError2);
                      }
                    }

                    // Method 3: If both methods failed, show the URL in a way the user can easily copy
                    if (!copySuccess) {
                      // Create a temporary input field, show it briefly, and let user copy manually
                      const tempInput = document.createElement('input');
                      tempInput.type = 'text';
                      tempInput.value = publicUrl;
                      tempInput.style.position = 'fixed';
                      tempInput.style.top = '50%';
                      tempInput.style.left = '50%';
                      tempInput.style.transform = 'translate(-50%, -50%)';
                      tempInput.style.zIndex = '99999';
                      tempInput.style.padding = '10px';
                      tempInput.style.fontSize = '14px';
                      tempInput.style.border = '2px solid #3b82f6';
                      tempInput.style.borderRadius = '6px';
                      tempInput.style.width = '80%';
                      tempInput.style.maxWidth = '600px';
                      document.body.appendChild(tempInput);
                      tempInput.focus();
                      tempInput.select();

                      toast.success('Please copy the link from the input field above', { duration: 5000 });

                      // Remove the input after 10 seconds
                      setTimeout(() => {
                        if (document.body.contains(tempInput)) {
                          document.body.removeChild(tempInput);
                        }
                      }, 10000);
                    }

                  } catch (error) {
                    console.error('❌ Error creating share link:', error);
                    toast.error('Failed to create share link: ' + (error as Error).message);
                  }
                }}
              >
                <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.367 2.684 3 3 0 00-5.367-2.684z" />
                </svg>
                Share
              </button>

              {viewingContract.mode === 'edit' && (
                <button
                  className="btn btn-success"
                  disabled={isSavingContract}
                  onClick={async () => {
                    if (isSavingContract) {
                      console.log('⏸️ Save already in progress, ignoring click');
                      return;
                    }

                    setIsSavingContract(true);
                    try {
                      console.log('🔍 Saving edited legacy contract');

                      // Get the content from the contentEditable div using ref
                      if (!contractEditorRef.current) {
                        toast.error('Editor not found');
                        setIsSavingContract(false);
                        return;
                      }

                      // Get the current HTML from the editor (includes all user edits)
                      let htmlContent = contractEditorRef.current.innerHTML;
                      console.log('🔍 Content from editor (first 200 chars):', htmlContent.substring(0, 200));

                      // Get all input elements and their values from the original editor
                      const textInputs = Array.from(contractEditorRef.current.querySelectorAll('input.inline-input'));
                      const signatureInputs = Array.from(contractEditorRef.current.querySelectorAll('input.signature-input'));
                      const signaturePads = Array.from(contractEditorRef.current.querySelectorAll('.signature-pad'));

                      console.log('🔍 Found inputs:', { textInputs: textInputs.length, signatureInputs: signatureInputs.length, signaturePads: signaturePads.length });

                      // Create a temporary container to parse and modify the HTML
                      const tempContainer = document.createElement('div');
                      tempContainer.innerHTML = htmlContent;

                      // Replace text inputs - match by order
                      // Important: Always use {{text}} placeholder when saving to preserve editability
                      // Handle both wrapped inputs (in text-field-wrapper) and standalone inputs
                      const tempTextInputs = Array.from(tempContainer.querySelectorAll('input.inline-input'));
                      tempTextInputs.forEach((tempInput, index) => {
                        if (textInputs[index]) {
                          const value = (textInputs[index] as HTMLInputElement).value.trim();
                          // Always use {{text}} placeholder when saving, so it can be edited again later
                          const textNode = document.createTextNode('{{text}}');
                          // Check if input is wrapped in a text-field-wrapper
                          const wrapper = tempInput.closest('.text-field-wrapper');
                          if (wrapper) {
                            // Replace the entire wrapper with the placeholder
                            wrapper.parentNode?.replaceChild(textNode, wrapper);
                          } else {
                            // Replace just the input
                            tempInput.parentNode?.replaceChild(textNode, tempInput);
                          }
                        }
                      });

                      // Replace signature inputs - match by order
                      const tempSignatureInputs = Array.from(tempContainer.querySelectorAll('input.signature-input'));
                      tempSignatureInputs.forEach((tempInput, index) => {
                        if (signatureInputs[index]) {
                          const value = (signatureInputs[index] as HTMLInputElement).value.trim() || '{{sig}}';
                          const textNode = document.createTextNode(value);
                          tempInput.parentNode?.replaceChild(textNode, tempInput);
                        }
                      });

                      // Replace signature pads with placeholder
                      const tempSignaturePads = tempContainer.querySelectorAll('.signature-pad');
                      tempSignaturePads.forEach((tempPad) => {
                        const textNode = document.createTextNode('{{sig}}');
                        tempPad.parentNode?.replaceChild(textNode, tempPad);
                      });

                      // Get the final processed HTML
                      htmlContent = tempContainer.innerHTML;
                      console.log('🔍 Processed HTML content (first 500 chars):', htmlContent.substring(0, 500));
                      console.log('🔍 Processed HTML length:', htmlContent.length);

                      // Extract the legacy contract ID from the viewingContract.id
                      const legacyContractId = viewingContract.id.replace('legacy_', '');
                      console.log('🔍 Legacy contract ID to update:', legacyContractId);
                      console.log('🔍 HTML content to save length:', htmlContent.length);

                      // Update the contract_html in lead_leadcontact table
                      console.log('🔍 Sending update request to database...');
                      const { data, error } = await supabase
                        .from('lead_leadcontact')
                        .update({ contract_html: htmlContent })
                        .eq('id', legacyContractId)
                        .select('id, contract_html, signed_contract_html, main')
                        .single();

                      console.log('🔍 Update response:', { data: data ? 'received' : 'null', error: error ? error.message : 'none' });

                      if (error) {
                        console.error('❌ Error updating legacy contract:', error);
                        console.error('❌ Error details:', JSON.stringify(error, null, 2));
                        toast.error('Failed to save contract changes: ' + error.message);
                        setIsSavingContract(false);
                        return;
                      }

                      if (!data) {
                        console.error('❌ No data returned from update');
                        toast.error('Failed to save contract changes - no data returned.');
                        setIsSavingContract(false);
                        return;
                      }

                      if (!data.contract_html) {
                        console.error('❌ No contract_html in response data');
                        console.error('❌ Response data:', JSON.stringify(data, null, 2));
                        toast.error('Failed to save contract changes - no contract_html in response.');
                        setIsSavingContract(false);
                        return;
                      }

                      console.log('✅ Legacy contract updated successfully');
                      console.log('🔍 Saved HTML (first 500 chars):', data.contract_html.substring(0, 500));
                      console.log('🔍 Saved HTML length:', data.contract_html.length);
                      console.log('🔍 Saved data:', { id: data.id, hasSignedContract: !!data.signed_contract_html });

                      const savedHtml = data.contract_html;

                      // Update the contactContracts state immediately to reflect the saved changes
                      console.log('🔍 [CONTRACT DEBUG] Saving legacy contract - Updating state for contract:', viewingContract.id);
                      setContactContracts(prev => {
                        console.log('🔍 [CONTRACT DEBUG] Saving legacy contract - Current contracts before update:', prev);
                        const updated = { ...prev };
                        // Find which contact has this contract and update it
                        Object.keys(updated).forEach(contactIdStr => {
                          const contactId = Number(contactIdStr);
                          const contract = updated[contactId];
                          if (contract && contract.id === viewingContract.id) {
                            const hasSignedContract = data.signed_contract_html &&
                              data.signed_contract_html.trim() !== '' &&
                              data.signed_contract_html !== '\\N';
                            updated[contactId] = {
                              ...contract,
                              contractHtml: savedHtml,
                              signedContractHtml: data.signed_contract_html || contract.signedContractHtml,
                              status: hasSignedContract ? 'signed' : 'draft',
                            };
                            console.log('🔍 [CONTRACT DEBUG] ✅ Updated contactContracts state for contact:', contactId, updated[contactId]);
                            console.log('🔍 [CONTRACT DEBUG] ✅ Updated contract HTML length:', savedHtml.length);
                          }
                        });
                        console.log('🔍 [CONTRACT DEBUG] Saving legacy contract - Updated contracts:', updated);
                        return updated;
                      });

                      toast.success('Contract saved successfully!');

                      // Also update the viewingContract state so if the modal stays open, it shows the saved version
                      setViewingContract(prev => {
                        if (prev) {
                          return {
                            ...prev,
                            contractHtml: savedHtml,
                          };
                        }
                        return prev;
                      });

                      setIsSavingContract(false);

                      // Close the modal after a short delay to show the success message
                      setTimeout(() => {
                        setViewingContract(null);
                      }, 1000);

                    } catch (error) {
                      console.error('❌ Error saving legacy contract:', error);
                      console.error('❌ Error stack:', (error as Error).stack);
                      toast.error('Failed to save contract changes: ' + (error as Error).message);
                      setIsSavingContract(false);
                    }
                  }}
                >
                  Save Changes
                </button>
              )}

              <button
                className="btn btn-primary"
                onClick={() => {
                  // Get the raw HTML content
                  let rawHtmlContent = viewingContract.status === 'signed' && viewingContract.signedContractHtml
                    ? viewingContract.signedContractHtml
                    : viewingContract.contractHtml || '';

                  // Process the HTML to ensure signatures are properly displayed
                  if (viewingContract.status === 'signed' && viewingContract.signedContractHtml) {
                    rawHtmlContent = processSignedContractHtml(rawHtmlContent, viewingContract.signed_at);
                  }

                  // Create a complete HTML document with RTL support
                  const fullHtmlDocument = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Contract - ${viewingContract.id}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: Arial, Helvetica, sans-serif;
      direction: rtl;
      text-align: right;
      padding: 20px;
      background: white;
      color: #333;
      line-height: 1.6;
    }
    /* RTL support for Hebrew text */
    .ql-align-right, p.ql-align-right {
      text-align: right !important;
      direction: rtl !important;
    }
    .ql-direction-rtl {
      direction: rtl !important;
    }
    /* Paragraph spacing */
    p {
      margin-top: 1em;
      margin-bottom: 1em;
      line-height: 1.75;
    }
    p:first-child {
      margin-top: 0;
    }
    p:last-child {
      margin-bottom: 0;
    }
    /* Line breaks */
    br {
      display: block;
      content: "";
      margin-top: 0.5em;
    }
    /* Headings */
    h1, h2, h3, h4, h5, h6 {
      margin-top: 1.5em;
      margin-bottom: 0.75em;
      line-height: 1.5;
    }
    h1:first-child, h2:first-child, h3:first-child,
    h4:first-child, h5:first-child, h6:first-child {
      margin-top: 0;
    }
    /* Lists */
    ul, ol {
      margin-top: 1em;
      margin-bottom: 1em;
      padding-right: 1.5em;
      padding-left: 0;
    }
    li {
      margin-top: 0.5em;
      margin-bottom: 0.5em;
    }
    /* Signature images */
    img[alt="Signature"] {
      display: inline-block;
      vertical-align: middle;
      border: 2px solid #10b981;
      border-radius: 6px;
      padding: 4px;
      margin: 0 4px;
      background-color: #f0fdf4;
      max-width: 200px;
      max-height: 80px;
      object-fit: contain;
    }
    /* Print styles - minimize to fit on max 2 pages */
    @media print {
      body {
        padding: 0;
        font-size: 11px !important;
        line-height: 1.4 !important;
      }
      @page {
        margin: 0.8cm;
      }
      p {
        margin-top: 0.5em !important;
        margin-bottom: 0.5em !important;
        line-height: 1.4 !important;
        font-size: 11px !important;
      }
      h1, h2, h3, h4, h5, h6 {
        margin-top: 0.7em !important;
        margin-bottom: 0.5em !important;
        line-height: 1.4 !important;
        font-size: 12px !important;
      }
      ul, ol {
        margin-top: 0.5em !important;
        margin-bottom: 0.5em !important;
        padding-right: 1.2em !important;
      }
      li {
        margin-top: 0.3em !important;
        margin-bottom: 0.3em !important;
        line-height: 1.4 !important;
        font-size: 11px !important;
      }
      blockquote {
        margin-top: 0.7em !important;
        margin-bottom: 0.7em !important;
        padding-left: 0.6em !important;
        font-size: 11px !important;
      }
      br {
        margin-top: 0.3em !important;
      }
      img[alt="Signature"] {
        max-width: 160px !important;
        max-height: 65px !important;
        padding: 3px !important;
        margin: 0 3px !important;
      }
      /* Preserve text formatting in print */
      strong, b {
        font-weight: 700 !important;
      }
      em, i {
        font-style: italic !important;
      }
      u {
        text-decoration: underline !important;
      }
      s, strike {
        text-decoration: line-through !important;
      }
      * {
        font-size: inherit !important;
      }
    }
  </style>
</head>
<body>
  ${rawHtmlContent}
</body>
</html>`;

                  const blob = new Blob([fullHtmlDocument], { type: 'text/html' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `contract_${viewingContract.id}.html`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);

                  toast.success('Contract downloaded successfully!');
                }}
              >
                Download Contract
              </button>
              {viewingContract.status === 'signed' && (
                <button
                  className="btn btn-info"
                  onClick={() => {
                    // Get the raw HTML content
                    let rawHtmlContent = viewingContract.signedContractHtml || '';

                    // Process the HTML to ensure signatures are properly displayed
                    rawHtmlContent = processSignedContractHtml(rawHtmlContent, viewingContract.signed_at);

                    // Create a new window with the contract content for printing
                    const printWindow = window.open('', '_blank');
                    if (printWindow) {
                      printWindow.document.write(`<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Contract - ${viewingContract.id}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: Arial, Helvetica, sans-serif;
      direction: rtl;
      text-align: right;
      padding: 20px;
      background: white;
      color: #333;
      line-height: 1.6;
    }
    /* RTL support for Hebrew text */
    .ql-align-right, p.ql-align-right {
      text-align: right !important;
      direction: rtl !important;
    }
    .ql-direction-rtl {
      direction: rtl !important;
    }
    /* Paragraph spacing */
    p {
      margin-top: 1em;
      margin-bottom: 1em;
      line-height: 1.75;
    }
    p:first-child {
      margin-top: 0;
    }
    p:last-child {
      margin-bottom: 0;
    }
    /* Line breaks */
    br {
      display: block;
      content: "";
      margin-top: 0.5em;
    }
    /* Headings */
    h1, h2, h3, h4, h5, h6 {
      margin-top: 1.5em;
      margin-bottom: 0.75em;
      line-height: 1.5;
    }
    h1:first-child, h2:first-child, h3:first-child,
    h4:first-child, h5:first-child, h6:first-child {
      margin-top: 0;
    }
    /* Lists */
    ul, ol {
      margin-top: 1em;
      margin-bottom: 1em;
      padding-right: 1.5em;
      padding-left: 0;
    }
    li {
      margin-top: 0.5em;
      margin-bottom: 0.5em;
    }
    /* Signature images */
    img[alt="Signature"] {
      display: inline-block;
      vertical-align: middle;
      border: 2px solid #10b981;
      border-radius: 6px;
      padding: 4px;
      margin: 0 4px;
      background-color: #f0fdf4;
      max-width: 200px;
      max-height: 80px;
      object-fit: contain;
    }
    /* Print styles - minimize to fit on max 2 pages */
    @media print {
      body {
        padding: 0;
        font-size: 11px !important;
        line-height: 1.4 !important;
      }
      @page {
        margin: 0.8cm;
      }
      p {
        margin-top: 0.5em !important;
        margin-bottom: 0.5em !important;
        line-height: 1.4 !important;
        font-size: 11px !important;
      }
      h1, h2, h3, h4, h5, h6 {
        margin-top: 0.7em !important;
        margin-bottom: 0.5em !important;
        line-height: 1.4 !important;
        font-size: 12px !important;
      }
      ul, ol {
        margin-top: 0.5em !important;
        margin-bottom: 0.5em !important;
        padding-right: 1.2em !important;
      }
      li {
        margin-top: 0.3em !important;
        margin-bottom: 0.3em !important;
        line-height: 1.4 !important;
        font-size: 11px !important;
      }
      blockquote {
        margin-top: 0.7em !important;
        margin-bottom: 0.7em !important;
        padding-left: 0.6em !important;
        font-size: 11px !important;
      }
      br {
        margin-top: 0.3em !important;
      }
      img[alt="Signature"] {
        max-width: 160px !important;
        max-height: 65px !important;
        padding: 3px !important;
        margin: 0 3px !important;
      }
      /* Preserve text formatting in print */
      strong, b {
        font-weight: 700 !important;
      }
      em, i {
        font-style: italic !important;
      }
      u {
        text-decoration: underline !important;
      }
      s, strike {
        text-decoration: line-through !important;
      }
      * {
        font-size: inherit !important;
      }
    }
  </style>
</head>
<body>
  ${rawHtmlContent}
</body>
</html>`);
                      printWindow.document.close();

                      // Wait for content to load, then print
                      setTimeout(() => {
                        printWindow.print();
                      }, 250);
                    } else {
                      toast.error('Please allow pop-ups to print the contract');
                    }
                  }}
                >
                  <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                  </svg>
                  Print Contract
                </button>
              )}
              <button
                className="btn btn-ghost"
                onClick={() => setViewingContract(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Call Options Modal */}
      <CallOptionsModal
        isOpen={isCallModalOpen}
        onClose={() => setIsCallModalOpen(false)}
        phoneNumber={callPhoneNumber}
        leadName={callContactName}
      />

      <DocumentModal
        isOpen={physicalContractDocsModalOpen}
        onClose={() => setPhysicalContractDocsModalOpen(false)}
        leadNumber={docsLeadNumber}
        clientName={client.name ?? ''}
        onedriveSubFolder={CLIENT_HEADER_ONEDRIVE_SUBFOLDER}
        modalTitle="Case documents"
        requireCaseDocumentClassification
        enableFolders
        initialClassificationSlug="contract"
      />
    </Fragment>
  );
};

export default ContactInfoTab; 