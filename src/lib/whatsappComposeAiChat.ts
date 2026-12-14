import { fetchLeadCaseFileForAi } from './leadFollowupAiApi';
import { sendWordDocumentAiChatMessage } from './wordDocumentAiApi';
import { loadRmqAiSharedAdminContext } from './rmqAiV1';
import type { EmailComposeAiChatMessage } from './emailComposeAiChat';

export const WHATSAPP_WINDOW_CLOSED_MESSAGE =
  'The 24-hour WhatsApp window is closed for this chat. I can’t send a free-text message. Use an approved template, or wait until the client replies and the window opens again.';

function isChatOnlyRequest(remarks: string): boolean {
  return /chat-only|do not draft|do not write a whatsapp|answer in the chat only/i.test(remarks);
}

function wantsSendableDraft(remarks: string): boolean {
  if (isChatOnlyRequest(remarks)) return false;
  return /\b(write|draft|send|reply|rewrite|shorten|translate|follow[\s-]?up|compose)\b/i.test(remarks);
}

/** Turn model output into a plain WhatsApp body. Drops email subject lines and signature closings. */
export function plainWhatsAppDraft(text: string): string {
  const withoutMarkers = text
    .replace(/\[\[\/?[A-Z]+(?::[^\]]+)?\]\]/g, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^\s*subject\s*:.+$/gim, '')
    .replace(/\r\n/g, '\n');
  const lines = withoutMarkers.split('\n');
  const closeRe =
    /^(best regards|kind regards|warm regards|regards|sincerely|yours sincerely|בברכה רבה|בברכה|בכבוד רב)\s*[,.]?\s*$/i;
  const kept: string[] = [];
  for (const line of lines) {
    if (closeRe.test(line.trim())) break;
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Drafts WhatsApp text into the composer. Never calls the WhatsApp send API.
 * When the 24-hour window is closed, a send/draft request is answered in chat and nothing is written to the composer.
 */
export async function runWhatsAppComposeAiChat(params: {
  windowClosed: boolean;
  body: string;
  remarks: string;
  clientName?: string | null;
  leadNumber?: string | null;
  language?: string | null;
  category?: string | null;
  leadId?: string | null;
  isLegacy?: boolean;
  recentTranscript?: string | null;
  chatHistory: EmailComposeAiChatMessage[];
  onThinking?: (text: string) => void;
}): Promise<{ intent: 'action' | 'question'; body?: string; summary: string }> {
  const remarks = params.remarks.trim();
  if (!remarks) throw new Error('Type what you want the assistant to do');

  if (params.windowClosed && wantsSendableDraft(remarks)) {
    return { intent: 'question', summary: WHATSAPP_WINDOW_CLOSED_MESSAGE };
  }

  let caseContext = '';
  if (params.leadId) {
    params.onThinking?.('Opening the case file…');
    caseContext = await fetchLeadCaseFileForAi({
      leadId: params.leadId,
      isLegacy: params.isLegacy,
    }).catch(() => '');
  }

  params.onThinking?.('Loading RMQ AI rules, preferences, and past chats…');
  const rmqAiContext = await loadRmqAiSharedAdminContext({
    leadId: params.leadId,
    leadNumber: params.leadNumber,
    query: remarks,
  }).catch(() => '');

  params.onThinking?.('Reading the case and your request…');
  const windowNote = params.windowClosed
    ? 'The 24-hour WhatsApp window is CLOSED. Do not write a sendable message. Answer in chat that a free-text WhatsApp message cannot be sent and that staff must use an approved template or wait for the client to reply.'
    : 'The 24-hour WhatsApp window is OPEN. You may draft a free-text message. You must not say you sent it. Staff will press Send themselves.';

  const result = await sendWordDocumentAiChatMessage(
    {
      purpose: 'whatsapp',
      currentDocumentText: params.body.trim(),
      userRemarks: `${windowNote}\n\nRecent WhatsApp messages:\n${params.recentTranscript?.trim() || '(none)'}\n\nStaff request:\n${remarks}`,
      clientName: params.clientName,
      leadNumber: params.leadNumber,
      language: params.language,
      category: params.category,
      chatHistory: params.chatHistory.map((m) => ({ role: m.role, content: m.content })),
      caseContext,
      rmqAiContext,
      leadId: params.leadId,
    },
    params.onThinking,
  );

  if (params.windowClosed || result.intent === 'question') {
    const answer = result.intent === 'question' ? result.answer : WHATSAPP_WINDOW_CLOSED_MESSAGE;
    const summary =
      params.windowClosed && !/24-hour/i.test(answer)
        ? `${WHATSAPP_WINDOW_CLOSED_MESSAGE}\n\n${answer}`
        : answer;
    return { intent: 'question', summary };
  }

  const body = plainWhatsAppDraft(result.improvedDocumentText);
  if (!body) {
    return { intent: 'question', summary: result.changeSummary || 'No message text returned.' };
  }
  return { intent: 'action', body, summary: result.changeSummary };
}
