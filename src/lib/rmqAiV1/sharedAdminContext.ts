import { RMQ_AI_REPLY_PRESENTATION_PROMPT } from '../aiChatMessageFormat';
import { activeChatGuidePrompt } from './guides';
import { formatPreferencesForPrompt, isTaskDump } from './memoryCheck';
import {
  listActiveFirmMemories,
  listActiveUserMemories,
  workingContextFromMemories,
} from './memory';
import { buildContinuingFromPriorChatBlock, fetchRelatedChatsForLead } from './pastChats';
import { formatRelatedChatLine } from './prompt';
import { parseChatSummary } from './chatSummary';

export type RmqAiSharedAdminContextInput = {
  leadId?: string | null;
  leadNumber?: string | null;
  /** Free-text hint (staff request) so past-chat search can rank relevant history. */
  query?: string | null;
  /** Default true when a lead or query is present. */
  includePastChats?: boolean;
};

/**
 * Portable RMQ AI Control Center context for specialized AI surfaces
 * (email compose, meeting brief/summary, contract AI) that do not run the full chat tool loop.
 * Same Rules / Behaviour / Service, saved preferences, firm lessons, and related past chats
 * as AIChatWindow.
 */
export async function loadRmqAiSharedAdminContext(
  input?: RmqAiSharedAdminContextInput,
): Promise<string> {
  const leadId = input?.leadId != null ? String(input.leadId).trim() : '';
  const leadNumber = input?.leadNumber != null ? String(input.leadNumber).trim() : '';
  const query = String(input?.query || '').trim();
  const includePastChats =
    input?.includePastChats ?? Boolean(leadId || leadNumber || query);

  const [guides, memoryRows, firm, pastChats] = await Promise.all([
    activeChatGuidePrompt().catch((error) => {
      console.error('RMQ AI admin guides failed to load for specialized AI', error);
      return '';
    }),
    listActiveUserMemories(40).then(
      (rows) => ({ ok: true as const, rows }),
      () => ({ ok: false as const, rows: [] }),
    ),
    listActiveFirmMemories(8).catch(() => []),
    includePastChats
      ? fetchRelatedChatsForLead({
          query: query || leadNumber || undefined,
          leadId: leadId || null,
          leadNumber: leadNumber || null,
          limit: 5,
        }).catch((error) => {
          console.error('RMQ AI past chats failed to load for specialized AI', error);
          return [];
        })
      : Promise.resolve([]),
  ]);

  const continuing =
    includePastChats && pastChats.length > 0
      ? await buildContinuingFromPriorChatBlock(pastChats, { messageLimit: 6 }).catch(() => '')
      : '';

  const parts: string[] = [RMQ_AI_REPLY_PRESENTATION_PROMPT];
  if (guides) {
    parts.push(guides);
    parts.push(
      'If an ADMIN GUIDES block is present above, treat every active RULE, BEHAVIOUR, and SERVICE line as mandatory for this reply.',
    );
  }

  if (memoryRows.ok) {
    const memories = memoryRows.rows.filter((row) => !isTaskDump(row.fact));
    const block = formatPreferencesForPrompt(memories.map((row) => row.fact));
    const working = workingContextFromMemories(memories);
    if (block) parts.push(block);
    if (working) parts.push(working);
  }

  if (firm.length > 0) {
    parts.push('APPROVED FIRM LESSONS: ' + firm.map((row) => row.fact).join(' | '));
  }

  if (pastChats.length > 0) {
    const lines = pastChats
      .map((hit) => {
        const line = formatRelatedChatLine(hit);
        if (line) return line;
        const parsed = parseChatSummary(hit.summary);
        const text = parsed?.summary || hit.matchingSnippet || hit.title || '';
        return text ? `RECENT RELATED CHAT: ${text}` : '';
      })
      .filter(Boolean);
    if (lines.length) {
      parts.push(
        'PRIOR RMQ AI CHATS ABOUT THIS WORK (historical — confirm live facts with the CRM case file; reuse draft style, decisions, and what the user already asked for): ' +
          lines.join(' || '),
      );
    }
  }
  if (continuing) parts.push(continuing);

  return parts.filter(Boolean).join('\n\n').slice(0, 24000);
}
