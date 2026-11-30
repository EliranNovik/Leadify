import {
  applyCrmDocumentLinksToEmailDraft,
  fetchLeadCaseFileForAi,
  formatRequiredDocumentLinksBlock,
  parseFollowupDocumentLinks,
  shortenCrmLinksInEmailDraft,
} from './leadFollowupAiApi';
import { sendWordDocumentAiChatMessage } from './wordDocumentAiApi';
import { formatPlainEmailParagraphs, htmlToEmailDraftText } from './emailBodyHtml';
import {
  DETAILED_CLIENT_OUTREACH_INSTRUCTION,
  INCREMENTAL_EMAIL_EDIT_INSTRUCTION,
  isIncrementalEmailEditRequest,
} from './aiProfessionalWriting';
import { loadRmqAiSharedAdminContext } from './rmqAiV1';

export type EmailComposeAiChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  kind?: 'answer' | 'change';
};

export function stripAiEmailSignature(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trimEnd();
  const lines = normalized.split('\n');
  const closeRe =
    /^(best regards|kind regards|warm regards|with regards|with best regards|regards|sincerely|yours sincerely|yours truly|thanks|thank you|בברכה רבה|בברכה|בכבוד רב)\s*[,.]?\s*$/i;
  let closeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (closeRe.test(lines[i].trim())) closeIdx = i;
  }
  if (closeIdx >= 0) return lines.slice(0, closeIdx + 1).join('\n').trim();
  return normalized
    .replace(/\n+(?:\[your name\]|\[your position\]|decker,?\s*pex[\s\S]*)$/i, '')
    .trim();
}

export function splitAiEmailDraft(text: string): { subject?: string; body: string } {
  const trimmed = stripAiEmailSignature(
    text.replace(/\[\[\/?[A-Z]+(?::[^\]]+)?\]\]/g, '').replace(/\r\n/g, '\n').trim(),
  );
  const subjectMatch = trimmed.match(/^Subject:\s*(.+?)\n(?:\s*\n)?([\s\S]*)$/i);
  if (subjectMatch) {
    return {
      subject: subjectMatch[1].trim() || undefined,
      body: formatPlainEmailParagraphs(stripAiEmailSignature(subjectMatch[2])),
    };
  }
  return { body: formatPlainEmailParagraphs(trimmed) };
}

export function resolveLeadIdForComposeAi(contact: {
  id?: string | number | null;
  client_uuid?: string | null;
  lead_type?: string | null;
} | null | undefined): { leadId: string; isLegacy: boolean } | null {
  if (!contact) return null;
  const raw = String(contact.client_uuid || contact.id || '').trim();
  if (!raw) return null;
  const isLegacy = contact.lead_type === 'legacy' || raw.toLowerCase().startsWith('legacy_');
  return { leadId: raw.replace(/^legacy_/i, ''), isLegacy };
}

export async function runEmailComposeAiChat(params: {
  remarks: string;
  subject: string;
  body: string;
  clientName?: string | null;
  leadNumber?: string | null;
  language?: string | null;
  category?: string | null;
  leadId?: string | null;
  isLegacy?: boolean;
  chatHistory: EmailComposeAiChatMessage[];
  onThinking?: (text: string) => void;
}): Promise<{
  intent: 'action' | 'question';
  body?: string;
  subject?: string;
  summary: string;
}> {
  const remarks = params.remarks.trim();
  let caseContext = '';
  if (params.leadId) {
    params.onThinking?.('Opening the case file…');
    caseContext = await fetchLeadCaseFileForAi({
      leadId: params.leadId,
      isLegacy: params.isLegacy,
    }).catch(() => '');
  }
  let links = parseFollowupDocumentLinks(caseContext);
  if (params.leadId && !links.contractSigningUrl && !links.poaUrl && !links.invoiceUrl) {
    const fresh = await fetchLeadCaseFileForAi({
      leadId: params.leadId,
      isLegacy: params.isLegacy,
    }).catch(() => '');
    if (fresh) {
      caseContext = fresh;
      links = parseFollowupDocumentLinks(fresh);
    }
  }
  const requiredLinks = formatRequiredDocumentLinksBlock(links);
  params.onThinking?.('Loading RMQ AI rules, preferences, and past chats…');
  const rmqAiContext = await loadRmqAiSharedAdminContext({
    leadId: params.leadId,
    leadNumber: params.leadNumber,
    query: remarks,
  }).catch(() => '');
  params.onThinking?.('Reading the case and your request…');
  // Keep [label](url) / bare URLs so the model does not drop hyperlinks into plain labels.
  const draftBody = htmlToEmailDraftText(params.body);
  const bodyIsEmpty = !draftBody.trim();
  const incremental = isIncrementalEmailEditRequest(remarks, bodyIsEmpty);
  const currentDocumentText = `Subject: ${params.subject || `(email for ${params.clientName || 'the client'})`}\n\n${
    draftBody || '(empty email — draft one for this client)'
  }`;
  const userRemarks = [
    incremental ? INCREMENTAL_EMAIL_EDIT_INSTRUCTION : DETAILED_CLIENT_OUTREACH_INSTRUCTION,
    incremental
      ? 'Preserve the current draft above. Apply only this request; return the full updated email still including everything that was already there. Keep every existing https URL and [label](url) markdown link exactly — never replace a link with its label alone.'
      : 'When including a document/portal link, paste the exact https URL (or keep [label](url) markdown). Never write only the label without the URL.',
    remarks,
    requiredLinks,
    caseContext
      ? `[BACKGROUND CASE FILE — use these facts. When a document/portal link is needed, paste the exact https URL from REQUIRED LINKS on its own line; the CRM shortens it to a short clickable label. Do not dump this file into the email. Never use example.com.]\n${caseContext}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const result = await sendWordDocumentAiChatMessage(
    {
      currentDocumentText,
      userRemarks,
      clientName: params.clientName,
      leadNumber: params.leadNumber,
      language: params.language,
      category: params.category,
      // Keep prior change summaries so the model remembers what was already added.
      chatHistory: params.chatHistory.map((m) => ({
        role: m.role,
        content:
          m.role === 'assistant' && m.kind === 'change'
            ? `Applied to the email draft:\n${String(m.content || '').slice(0, 600)}`
            : m.content,
      })),
      caseContext: [requiredLinks, caseContext].filter(Boolean).join('\n\n'),
      rmqAiContext,
      leadId: params.leadId,
      purpose: 'email_followup',
    },
    params.onThinking,
  );
  if (result.intent === 'action') {
    // Use the raw staff ask for link-intent detection — not the scoped highlight blob,
    // which can mention a contract URL and accidentally re-insert another card.
    const linkIntentRemarks = remarks.includes('--- HIGHLIGHTED SECTION')
      ? remarks.replace(/^[\s\S]*?\nRequest:\s*/i, '').trim() || remarks
      : remarks;
    const withPreservedLinks = restoreDroppedEmailLinks(
      result.improvedDocumentText,
      draftBody,
    );
    const parsed = splitAiEmailDraft(
      applyCrmDocumentLinksToEmailDraft(withPreservedLinks, links, linkIntentRemarks),
    );
    // Normalize to draft text with markdown/bare URLs, then re-shorten so the
    // typewriter never streams raw HTML and always lands on clickable anchors.
    const draftForEditor = dedupeContractUrlsInDraft(
      htmlToEmailDraftText(formatPlainEmailParagraphs(parsed.body)),
    );
    const body =
      shortenCrmLinksInEmailDraft(draftForEditor, links) || draftForEditor;
    return {
      intent: 'action',
      subject: parsed.subject,
      body: formatPlainEmailParagraphs(dedupeContractPreviewHtml(body)),
      summary: result.changeSummary || 'Done — I updated the email.',
    };
  }
  return { intent: 'question', summary: result.answer };
}

/** Standalone CRM labels worth restoring — never CTA text from inside the contract card. */
const CRM_LINK_LABEL_DISPLAY: Record<string, string> = {
  'agreement link': 'Agreement Link',
  'contract link': 'Contract Link',
  'power of attorney': 'Power of Attorney',
  'client portal': 'Client Portal',
  invoice: 'Invoice',
};

const CONTRACT_CARD_ORPHAN_LABEL_RE =
  /(?:^|\n)[ \t]*(?:Contract Link(?:\s*·\s*Case\s+\S+)?|Agreement Link|Open contract|View contract)[ \t]*(?=\n|$)/gi;

const CONTRACT_URL_RE =
  /https?:\/\/[^\s<>"'）)]+\/(?:public-contract|public-legacy-contract)\/[^\s<>"'）)]+/i;

/** Keep only the first preview card / table per contract signing URL. */
function dedupeContractPreviewHtml(html: string): string {
  const seen = new Set<string>();
  let out = String(html || '');
  out = out.replace(
    /<(div|table)\b[^>]*\bdata-contract-preview\b[^>]*>[\s\S]*?<\/\1>/gi,
    (block) => {
      const href = (
        block.match(/\bdata-href=["']([^"']+)["']/i)?.[1] ||
        block.match(/\bhref=["'](https?:\/\/[^"']+)["']/i)?.[1] ||
        ''
      )
        .trim()
        .replace(/&amp;/g, '&')
        .toLowerCase();
      if (!href) return block;
      if (seen.has(href)) return '';
      seen.add(href);
      return block;
    },
  );
  return out.replace(/\n{3,}/g, '\n\n');
}

/** Collapse duplicate bare contract URLs / markdown contract links to a single occurrence. */
function dedupeContractUrlsInDraft(draft: string): string {
  let out = String(draft || '');
  const seen = new Set<string>();
  out = out.replace(/\[[^\]]+\]\((https?:\/\/[^)\s]+\/(?:public-contract|public-legacy-contract)\/[^)\s]+)\)/gi, (full, url: string) => {
    const key = String(url || '').trim().toLowerCase();
    if (!key) return full;
    if (seen.has(key)) return '';
    seen.add(key);
    return url; // normalize to one bare URL for the preview builder
  });
  out = out.replace(/\bhttps?:\/\/[^\s<>"'）)]+\/(?:public-contract|public-legacy-contract)\/[^\s<>"'）)]+/gi, (url) => {
    const key = url.replace(/[.,;)+]+$/, '').toLowerCase();
    if (seen.has(key)) return '';
    seen.add(key);
    return url;
  });
  // Drop leftover card chrome when a contract URL is already present.
  if (CONTRACT_URL_RE.test(out) || /data-contract-preview/i.test(out)) {
    out = out.replace(CONTRACT_CARD_ORPHAN_LABEL_RE, '\n');
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * If the model kept a link label but dropped its URL, put the previous URL back.
 * Never invent extra contract cards from "Open contract" CTA leftovers.
 */
function restoreDroppedEmailLinks(nextDraft: string, previousDraft: string): string {
  const prev = String(previousDraft || '');
  const next = String(nextDraft || '');
  if (!prev.trim() || !next.trim()) return next;

  const prevByLabel = new Map<string, string>();
  const md = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = md.exec(prev)) !== null) {
    const label = match[1].replace(/\s+/g, ' ').trim().toLowerCase();
    // Ignore card CTA labels — they are not standalone links.
    if (!label || label === 'open contract' || label === 'view contract') continue;
    prevByLabel.set(label, match[2]);
  }
  const bare = /\bhttps?:\/\/[^\s<>"'）)]+/gi;
  const prevUrls: string[] = [];
  while ((match = bare.exec(prev)) !== null) {
    prevUrls.push(match[0].replace(/[.,;)+]+$/, ''));
  }

  let out = next;
  // If the contract URL survived, strip orphan card labels instead of re-linking them.
  if (CONTRACT_URL_RE.test(out) || /data-contract-preview/i.test(out)) {
    out = out.replace(CONTRACT_CARD_ORPHAN_LABEL_RE, '\n');
  }

  const restoredUrls = new Set<string>();
  for (const [labelKey, display] of Object.entries(CRM_LINK_LABEL_DISPLAY)) {
    const url = prevByLabel.get(labelKey);
    if (!url || out.includes(url) || restoredUrls.has(url)) continue;
    const orphanRe = new RegExp(
      `(^|\\n)([ \\t]*)${display.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*·\\s*Case\\s+\\S+)?[ \\t]*(?=\\n|$)`,
      'gi',
    );
    if (!orphanRe.test(out)) continue;
    orphanRe.lastIndex = 0;
    out = out.replace(orphanRe, `$1$2${url}`);
    restoredUrls.add(url);
  }

  // If a previous bare URL vanished entirely, append it once before the sign-off.
  for (const url of prevUrls) {
    if (!url || out.includes(url) || restoredUrls.has(url)) continue;
    const related = /public-(?:legacy-)?contract/i.test(url)
      ? /contract link|agreement link/i
      : /poa|power of attorney|vollmacht/i.test(url)
        ? /power of attorney|\bpoa\b/i
        : /portal/i.test(url)
          ? /client portal|\bportal\b/i
          : /invoice|proforma/i.test(url)
            ? /invoice|proforma/i
            : null;
    // Do not treat "Open contract" CTA leftovers as a reason to re-insert.
    if (!related || !related.test(out)) continue;
    const closeRe =
      /^(best regards|kind regards|warm regards|with regards|regards|sincerely|yours sincerely|yours truly|thanks|thank you|בברכה|בכבוד רב)\s*,?\s*$/im;
    const close = out.match(closeRe);
    if (close && close.index != null) {
      out = `${out.slice(0, close.index).trimEnd()}\n\n${url}\n\n${out.slice(close.index)}`;
    } else {
      out = `${out.trimEnd()}\n\n${url}\n`;
    }
    restoredUrls.add(url);
  }

  return dedupeContractUrlsInDraft(out);
}
