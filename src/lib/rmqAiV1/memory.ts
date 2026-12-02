import { supabase } from '../supabase';
import { isTaskDump } from './memoryCheck';
import type { MemoryDurability, MemoryPolicy, UserMemoryCategory } from './types';

const AUTO_LEARN_PER_TURN = 3;
const CATEGORY_PRIORITY: Record<UserMemoryCategory, number> = {
  language: 100,
  tone: 90,
  format: 80,
  workflow: 70,
  preference: 60,
};

export type AiUserMemoryRow = {
  id: string;
  fact: string;
  category: UserMemoryCategory;
  source_type?: string;
  confidence?: number;
  evidence_count?: number;
  durability?: MemoryDurability;
  expires_at?: string | null;
  active?: boolean;
  supersedes_memory_id?: string | null;
};

const MEMORY_POLICY_BY_CATEGORY: Record<UserMemoryCategory, MemoryPolicy> = {
  tone: 'allowed',
  language: 'allowed',
  format: 'allowed',
  workflow: 'allowed',
  preference: 'allowed',
};

export function memoryPolicyFor(category: UserMemoryCategory): MemoryPolicy {
  return MEMORY_POLICY_BY_CATEGORY[category] || 'explicit_only';
}

function normalizeFact(fact: string): string {
  return fact.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function similarFacts(a: string, b: string): boolean {
  const left = new Set(normalizeFact(a).split(' ').filter((word) => word.length > 3));
  const right = new Set(normalizeFact(b).split(' ').filter((word) => word.length > 3));
  if (left.size === 0 || right.size === 0) return normalizeFact(a) === normalizeFact(b);
  let overlap = 0;
  for (const word of left) if (right.has(word)) overlap += 1;
  return overlap / Math.min(left.size, right.size) >= 0.7;
}

export async function listActiveFirmMemories(limit = 8): Promise<Array<{ id: string; fact: string }>> {
  const { data, error } = await supabase
    .from('ai_firm_memory')
    .select('id, fact')
    .eq('active', true)
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as Array<{ id: string; fact: string }>).filter((row) => String(row.fact || '').trim());
}

export async function listActiveUserMemories(limit = 12): Promise<AiUserMemoryRow[]> {
  const { data, error } = await supabase
    .from('ai_user_memory')
    .select(
      'id, fact, category, source_type, confidence, evidence_count, durability, expires_at, active, supersedes_memory_id, updated_at',
    )
    .eq('active', true)
    .order('updated_at', { ascending: false })
    .limit(80);
  if (error || !data) return [];
  const now = Date.now();
  return rankUserMemories(
    (data as Array<AiUserMemoryRow & { updated_at?: string | null }>).filter(
      (row) => !row.expires_at || Date.parse(row.expires_at) > now,
    ),
  ).slice(0, limit);
}

export type AdminUserMemoryRow = {
  id: string;
  user_id: string;
  fact: string;
  category: string;
  source_type: string | null;
  evidence_count: number | null;
  durability: string | null;
  expires_at: string | null;
  updated_at: string | null;
  created_at: string | null;
  active?: boolean | null;
};

/** Superuser-only: reads every employee's active prefs via SECURITY DEFINER RPC. */
export async function listAdminUserMemories(limit = 400): Promise<{
  rows: AdminUserMemoryRow[];
  error: string | null;
  via: 'rpc' | 'table' | 'none';
}> {
  const capped = Math.max(1, Math.min(limit, 1000));
  const rpc = await supabase.rpc('list_ai_user_memory_admin', { p_limit: capped });
  const table = await supabase
    .from('ai_user_memory')
    .select(
      'id, user_id, fact, category, source_type, evidence_count, durability, expires_at, updated_at, created_at, active',
    )
    .eq('active', true)
    .order('updated_at', { ascending: false })
    .limit(capped);

  const rpcRows = !rpc.error && Array.isArray(rpc.data) ? (rpc.data as AdminUserMemoryRow[]) : [];
  const tableRows = !table.error && Array.isArray(table.data) ? (table.data as AdminUserMemoryRow[]) : [];

  // Prefer RPC when it returns rows (true firm-wide view). If RPC is empty because
  // is_app_superuser() failed, fall back to table RLS (own rows) instead of hiding them.
  if (rpcRows.length > 0) {
    return { rows: rpcRows, error: null, via: 'rpc' };
  }
  if (tableRows.length > 0) {
    return {
      rows: tableRows,
      error: rpc.error
        ? `Admin memory RPC failed — showing rows visible under table RLS. Run sql/2026-12-01_ai_user_memory_superuser_read_fix.sql (${rpc.error.message})`
        : null,
      via: 'table',
    };
  }
  if (table.error && rpc.error) {
    return {
      rows: [],
      error:
        table.error.message ||
        rpc.error.message ||
        'Could not load preferences. Run sql/2026-12-01_ai_user_memory_superuser_read_fix.sql',
      via: 'none',
    };
  }
  return {
    rows: [],
    error: rpc.error
      ? `Admin memory RPC missing/empty. Run sql/2026-12-01_ai_user_memory_superuser_read_fix.sql (${rpc.error.message})`
      : null,
    via: !rpc.error ? 'rpc' : 'table',
  };
}

/** Superuser-only: save a preference for another employee (chat backfill). */
export async function adminInsertUserMemory(input: {
  userId: string;
  fact: string;
  category: UserMemoryCategory;
  sourceType?: string;
}): Promise<string | null> {
  const { data, error } = await supabase.rpc('admin_insert_ai_user_memory', {
    p_user_id: input.userId,
    p_fact: input.fact,
    p_category: input.category,
    p_source_type: input.sourceType || 'admin_chat_backfill',
  });
  if (error) {
    console.error('admin_insert_ai_user_memory failed', error);
    return null;
  }
  return typeof data === 'string' ? data : data ? String(data) : null;
}

export function plainTextFromChatContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as { text?: string }).text || '');
        }
        return '';
      })
      .join(' ');
  }
  if (content && typeof content === 'object' && 'text' in content) {
    return String((content as { text?: string }).text || '');
  }
  return '';
}

function categoryFromToolArg(raw: unknown): UserMemoryCategory {
  const value = String(raw || 'preference').toLowerCase();
  if (value === 'tone' || value === 'language' || value === 'format' || value === 'workflow' || value === 'preference') {
    return value;
  }
  return 'preference';
}

function prefsFromSaveUserMemoryToolCalls(
  message: {
    role?: string;
    content?: unknown;
    tool_calls?: Array<{ function?: { name?: string; arguments?: string }; name?: string; arguments?: string }>;
  },
): Array<{ fact: string; category: UserMemoryCategory }> {
  const out: Array<{ fact: string; category: UserMemoryCategory }> = [];
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  for (const call of calls) {
    const name = String(call?.function?.name || call?.name || '');
    if (name !== 'save_user_memory') continue;
    const rawArgs = call?.function?.arguments || call?.arguments || '';
    try {
      const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;
      const fact = String(args?.fact || '').replace(/\s+/g, ' ').trim().slice(0, 220);
      if (fact.length < 8 || isTaskDump(fact)) continue;
      out.push({ fact, category: categoryFromToolArg(args?.category) });
    } catch {
      // ignore malformed tool args
    }
  }
  if (message.role === 'tool') {
    const text = plainTextFromChatContent(message.content);
    if (/save_user_memory|"saved"\s*:/.test(text)) {
      try {
        const parsed = JSON.parse(text) as { saved?: { fact?: string; category?: string }; fact?: string; category?: string };
        const fact = String(parsed?.saved?.fact || parsed?.fact || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 220);
        if (fact.length >= 8 && !isTaskDump(fact)) {
          out.push({ fact, category: categoryFromToolArg(parsed?.saved?.category || parsed?.category) });
        }
      } catch {
        // ignore
      }
    }
  }
  return out;
}

/** Pull durable preference candidates out of saved chat transcripts. */
export function preferenceCandidatesFromChatMessages(
  messages: Array<{
    role?: string;
    content?: unknown;
    promptContent?: unknown;
    tool_calls?: Array<{ function?: { name?: string; arguments?: string }; name?: string; arguments?: string }>;
  }>,
): Array<{ fact: string; category: UserMemoryCategory }> {
  const seen = new Set<string>();
  const out: Array<{ fact: string; category: UserMemoryCategory }> = [];
  const add = (item: { fact: string; category: UserMemoryCategory }) => {
    const key = item.fact.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const message of messages) {
    for (const item of prefsFromSaveUserMemoryToolCalls(message)) add(item);
    if (message.role !== 'user') continue;
    const text = (
      plainTextFromChatContent(message.promptContent) || plainTextFromChatContent(message.content)
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    for (const item of memoriesFromUserText(text)) add(item);
  }
  return out;
}

/** Recent user asks for admin diagnosis when no prefs were saved. */
export function recentUserAsksFromChatMessages(
  messages: Array<{ role?: string; content?: unknown; promptContent?: unknown }>,
  limit = 6,
): string[] {
  const asks: string[] = [];
  for (let i = messages.length - 1; i >= 0 && asks.length < limit; i -= 1) {
    const message = messages[i];
    if (message?.role !== 'user') continue;
    const text = (
      plainTextFromChatContent(message.promptContent) || plainTextFromChatContent(message.content)
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === 'AI is thinking...' || text === 'Looking up CRM data...') continue;
    if (isCannedAsk(text)) continue;
    asks.push(text.length > 160 ? `${text.slice(0, 160).trim()}…` : text);
  }
  return asks;
}

/** language/tone/format first, then confidence × evidence, then recency. */
export function rankUserMemories<T extends AiUserMemoryRow & { updated_at?: string | null }>(
  rows: T[],
): T[] {
  return [...rows].sort((a, b) => {
    const cat =
      (CATEGORY_PRIORITY[b.category] || 0) - (CATEGORY_PRIORITY[a.category] || 0);
    if (cat !== 0) return cat;
    const scoreA = (Number(a.confidence) || 0.5) * Math.max(1, Number(a.evidence_count) || 1);
    const scoreB = (Number(b.confidence) || 0.5) * Math.max(1, Number(b.evidence_count) || 1);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return Date.parse(String(b.updated_at || 0)) - Date.parse(String(a.updated_at || 0));
  });
}

export function workingContextFromMemories(rows: AiUserMemoryRow[]): string {
  const recent = rows.find(
    (row) =>
      row.durability === 'temporary' ||
      /^Recent work:/i.test(String(row.fact || '')) ||
      row.source_type === 'chat_summary',
  );
  if (!recent?.fact) return '';
  const fact = String(recent.fact).replace(/^Recent work:\s*/i, '').trim();
  if (!fact) return '';
  return `WORKING CONTEXT (temporary — do not treat as a permanent preference): ${fact}`;
}

function looksLikeSecretOrOneOff(fact: string): boolean {
  const text = fact.toLowerCase();
  if (/password|otp|one[- ]?time|secret|passport|credit card|ssn|auth.?token/i.test(text)) return true;
  if (/\bL\d{5,}\b/.test(fact) && !/\b(always|never|prefer|from now on)\b/i.test(text)) return true;
  return false;
}

export async function upsertUserMemory(input: {
  fact: string;
  category: UserMemoryCategory;
  sourceType?: string;
  sourceConversationId?: string;
  sourceMessageId?: string;
  durability?: MemoryDurability;
  expiresAt?: string | null;
  explicit?: boolean;
  supersedesMemoryId?: string | null;
}): Promise<{ id: string; reinforced?: boolean } | null> {
  const policy = memoryPolicyFor(input.category);
  if (policy === 'blocked') return null;
  if (policy === 'explicit_only' && !input.explicit) return null;

  const existing = await listActiveUserMemories(40);
  const match = existing.find((row) => similarFacts(row.fact, input.fact));
  // Prefer getSession (local) over getUser (network + auth lock) so preference
  // saves are not dropped when Navigator locks time out under load.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const user = session?.user ?? (await supabase.auth.getUser()).data.user;
  if (!user) return null;

  if (match) {
    await supabase
      .from('ai_user_memory')
      .update({
        evidence_count: (match.evidence_count || 1) + 1,
        confidence: Math.min(1, (match.confidence || 0.5) + 0.05),
        updated_at: new Date().toISOString(),
      })
      .eq('id', match.id);
    return { id: match.id, reinforced: true };
  }

  if (input.supersedesMemoryId) {
    await supabase
      .from('ai_user_memory')
      .update({ active: false, updated_at: new Date().toISOString() })
      .eq('id', input.supersedesMemoryId);
  } else {
    const opposite = existing.find(
      (row) =>
        row.category === input.category &&
        /concise|short|brief/.test(input.fact.toLowerCase()) &&
        /detail|long|thorough/.test(row.fact.toLowerCase()),
    );
    if (opposite) {
      await supabase
        .from('ai_user_memory')
        .update({ active: false, updated_at: new Date().toISOString() })
        .eq('id', opposite.id);
      input = { ...input, supersedesMemoryId: opposite.id };
    }
  }

  const { data, error } = await supabase
    .from('ai_user_memory')
    .insert({
      user_id: user.id,
      fact: input.fact.trim(),
      category: input.category,
      source_type: input.sourceType || 'explicit_user',
      source_conversation_id: input.sourceConversationId || null,
      source_message_id: input.sourceMessageId || null,
      confidence: 0.7,
      evidence_count: 1,
      durability: input.durability || 'long_term',
      expires_at: input.expiresAt || null,
      active: true,
      supersedes_memory_id: input.supersedesMemoryId || null,
    })
    .select('id')
    .single();
  if (error || !data) {
    console.error('ai_user_memory insert failed', error);
    return null;
  }
  return { id: data.id };
}

export async function forgetUserMemory(query: string): Promise<number> {
  const memories = await listActiveUserMemories(40);
  const needle = query.toLowerCase();
  const matches = memories.filter(
    (row) => row.fact.toLowerCase().includes(needle) || similarFacts(row.fact, query),
  );
  if (matches.length === 0) return 0;
  const { error } = await supabase
    .from('ai_user_memory')
    .update({ active: false, updated_at: new Date().toISOString() })
    .in(
      'id',
      matches.map((row) => row.id),
    );
  return error ? 0 : matches.length;
}

export function isForgetMemoryRequest(text: string): boolean {
  return /\b(don'?t remember|do not remember|forget (that|this|the) preference|forget that|stop remembering)\b/i.test(
    text,
  );
}

export async function proposeFirmLesson(fact: string): Promise<void> {
  const clean = fact.trim();
  if (clean.length < 12) return;
  const { data } = await supabase
    .from('ai_firm_lesson_candidates')
    .select('id, evidence_count, fact')
    .eq('status', 'pending')
    .limit(40);
  const match = (data || []).find((row) => similarFacts(String(row.fact), clean));
  if (match) {
    await supabase
      .from('ai_firm_lesson_candidates')
      .update({ evidence_count: (match.evidence_count || 1) + 1, updated_at: new Date().toISOString() })
      .eq('id', match.id);
    return;
  }
  const { error: candidateError } = await supabase
    .from('ai_firm_lesson_candidates')
    .insert({ fact: clean, evidence_count: 1, status: 'pending' });
  if (candidateError) console.error('ai_firm_lesson_candidates insert failed', candidateError);

  const { data: existingFirm } = await supabase
    .from('ai_firm_memory')
    .select('id, fact')
    .eq('active', false)
    .limit(40);
  const firmMatch = (existingFirm || []).find((row) => similarFacts(String(row.fact), clean));
  if (firmMatch) return;
  const { error: firmError } = await supabase.from('ai_firm_memory').insert({
    fact: clean,
    category: 'lesson',
    source_type: 'chat',
    active: false,
    confidence: 0.4,
    evidence_count: 1,
  });
  if (firmError) console.error('ai_firm_memory insert failed', firmError);
}

export async function listFirmLessonCandidates() {
  const { data, error } = await supabase
    .from('ai_firm_lesson_candidates')
    .select('id, fact, evidence_count, status, created_at')
    .eq('status', 'pending')
    .order('evidence_count', { ascending: false })
    .limit(20);
  if (error || !data) return [];
  return data as Array<{ id: string; fact: string; evidence_count: number; status: string; created_at?: string }>;
}

export type LessonChatEvidence = {
  chatId: string;
  userId: string | null;
  when: string | null;
  question: string;
  answer: string;
};

function messagePlainText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) return String((part as { text?: string }).text || '');
        return '';
      })
      .join('\n');
  }
  if (content && typeof content === 'object' && 'text' in content) {
    return String((content as { text?: string }).text || '');
  }
  return '';
}

function tidyChatText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || clean === 'AI is thinking...' || clean === 'Looking up CRM data...') return '';
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).trim()}…`;
}

/** Chats whose saved messages contain the suggested line, with the question and the reply. */
export async function loadLessonChatEvidence(facts: string[]): Promise<Record<string, LessonChatEvidence[]>> {
  const needles = [...new Set(facts.map((fact) => fact.trim()).filter((fact) => fact.length >= 8))];
  const empty = Object.fromEntries(needles.map((fact) => [fact, [] as LessonChatEvidence[]]));
  if (needles.length === 0) return empty;

  const { data, error } = await supabase
    .from('ai_chat_history')
    .select('id, user_id, title, updated_at, messages')
    .eq('is_archived', false)
    .order('updated_at', { ascending: false })
    .limit(120);
  if (error || !data) return empty;

  for (const fact of needles) {
    const needle = fact.toLowerCase();
    const hits: LessonChatEvidence[] = [];
    for (const row of data) {
      const messages = Array.isArray(row.messages) ? row.messages : [];
      const lines = messages.map((message: { role?: string; content?: unknown; promptContent?: unknown }) => ({
        role: String(message?.role || ''),
        text: (messagePlainText(message?.content) || messagePlainText(message?.promptContent)).replace(/\s+/g, ' ').trim(),
      }));
      const spoken = (line: { text: string }) =>
        Boolean(line.text) && line.text !== 'AI is thinking...' && line.text !== 'Looking up CRM data...';
      let index = lines.findIndex((line) => spoken(line) && line.text.toLowerCase().includes(needle));
      const titleHit = index < 0 && String(row.title || '').toLowerCase().includes(needle);
      if (titleHit) index = lines.findIndex((line) => line.role === 'user' && spoken(line));
      if (index < 0) continue;
      const matched = lines[index];
      const previousUser = [...lines.slice(0, index)].reverse().find((line) => line.role === 'user' && spoken(line));
      const nextAnswer = lines
        .slice(index + (matched.role === 'assistant' ? 0 : 1))
        .find((line) => line.role === 'assistant' && spoken(line));
      const question =
        matched.role === 'user' ? matched.text : previousUser?.text || matched.text;
      const answer = matched.role === 'assistant' ? matched.text : nextAnswer?.text || '';
      hits.push({
        chatId: String(row.id),
        userId: typeof row.user_id === 'string' ? row.user_id : null,
        when: typeof row.updated_at === 'string' ? row.updated_at : null,
        question: tidyChatText(question, 360),
        answer: tidyChatText(answer, 700),
      });
      if (hits.length >= 3) break;
    }
    empty[fact] = hits;
  }
  return empty;
}

export async function reviewFirmLesson(id: string, status: 'approved' | 'rejected', fact?: string) {
  await supabase
    .from('ai_firm_lesson_candidates')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (status === 'approved') {
    const approvedFact = (fact || '').trim() || 'Approved lesson';
    const { data: pending } = await supabase
      .from('ai_firm_memory')
      .select('id, fact')
      .eq('active', false)
      .limit(40);
    const match = (pending || []).find((row) => similarFacts(String(row.fact), approvedFact));
    if (match) {
      await supabase
        .from('ai_firm_memory')
        .update({
          active: true,
          approved_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', match.id);
    } else {
      await supabase.from('ai_firm_memory').insert({
        fact: approvedFact,
        source_type: 'admin',
        active: true,
        approved_at: new Date().toISOString(),
      });
    }
  }
}

function categorizeMemory(raw: string): UserMemoryCategory {
  if (/hebrew|english|german|language|עברית|deutsch/i.test(raw)) return 'language';
  if (/short|concise|brief|long|detail|bullet|format/i.test(raw)) return 'format';
  if (/tone|formal|friendly|warm|casual|polite|personal|human/i.test(raw)) return 'tone';
  if (/\b(amount|total|price|balance|proposal)\b/i.test(raw)) return 'preference';
  if (/follow[- ]?up|workflow|after meeting|when i/i.test(raw)) return 'workflow';
  return 'preference';
}

export function isFirmWideLesson(text: string): string | null {
  const raw = text.trim();
  if (
    !/\b(we always|our (team|firm|process|policy)|everyone (should|must)|the (standard|policy|rule) is|company (policy|rule)|rmq always)\b/i.test(
      raw,
    )
  ) {
    return null;
  }
  return raw.slice(0, 220);
}

function isCannedAsk(text: string): boolean {
  return /\bCall [a-z_]+\b/.test(text) || /\bUse CRM tools\b/i.test(text);
}

function userTextsFromMessages(messages: Array<{ role?: string; content?: unknown }>): string[] {
  const texts: string[] = [];
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const content = message.content;
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((part: { text?: string }) => part?.text || '').join(' ')
          : '';
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean) texts.push(clean);
  }
  return texts;
}

function styleMemoriesFromText(text: string): Array<{ fact: string; category: UserMemoryCategory }> {
  if (isCannedAsk(text)) return [];
  const found: Array<{ fact: string; category: UserMemoryCategory }> = [];
  if (/\b(long (reply|draft|email)|profesional|professional reply|formal reply)\b/i.test(text)) {
    found.push({ fact: 'Prefers long professional client replies', category: 'tone' });
  }
  if (
    (/\b(short|concise|brief)\b/i.test(text) && /\b(reply|draft|email|answer|summary)\b/i.test(text)) ||
    /(תשובה|מייל|טיוטה|ניסוח).{0,30}(קצר|קצרה|ממוקד)|(^|[\s,])קצר(ה)?([\s,]|$)/i.test(text)
  ) {
    found.push({ fact: 'Prefers short concise replies', category: 'format' });
  }
  if (/\b(more )?personal|warmer|less formal|more human|too (formal|salesy|generic|robotic)\b/i.test(text)) {
    found.push({
      fact: 'Write client follow-up emails in a personal, human tone — not generic or salesy',
      category: 'tone',
    });
  }
  if (/\b(more )?formal|professional tone|less casual\b/i.test(text) && /\b(reply|draft|email|tone|write)\b/i.test(text)) {
    found.push({ fact: 'Prefers a formal professional tone for client drafts', category: 'tone' });
  }
  if (
    /\b(don'?t|do not|never|no|skip|leave out|without|not mention)\b[\s\S]{0,60}\b(total|amount|price|balance|proposal value|sum|fee)\b/i.test(
      text,
    ) ||
    /\b(total|amount|price|balance)s?\b[\s\S]{0,40}\b(don'?t|do not|never mention|leave out)\b/i.test(text)
  ) {
    found.push({
      fact: 'Do not mention total amounts, prices, or balances in client follow-up drafts',
      category: 'preference',
    });
  }
  if (
    (/\b(hebrew|עברית)\b/i.test(text) && /\b(reply|draft|email|write|whatsapp|always|prefer|in)\b/i.test(text)) ||
    /\b(always|prefer|from now on).{0,40}\b(hebrew|עברית)\b/i.test(text) ||
    /(תכתוב|לכתוב|תשובה|מייל|וואטסאפ).{0,40}עברית|עברית.{0,40}(תכתוב|לכתוב|תשובה|מייל)/i.test(text)
  ) {
    found.push({ fact: 'Prefers Hebrew for client drafts', category: 'language' });
  }
  if (
    (/\benglish\b/i.test(text) && /\b(reply|draft|email|write|whatsapp|always|prefer|in)\b/i.test(text)) ||
    /\b(always|prefer|from now on).{0,40}\benglish\b/i.test(text)
  ) {
    found.push({ fact: 'Prefers English for client drafts', category: 'language' });
  }
  if (/\b(german|deutsch)\b/i.test(text) && /\b(reply|draft|email|write|always|prefer)\b/i.test(text)) {
    found.push({ fact: 'Prefers German for client drafts', category: 'language' });
  }
  if (/\bwhatsapp\b/i.test(text) && /\b(draft|reply|send|write|prefer|instead of email)\b/i.test(text)) {
    found.push({ fact: 'Prefers WhatsApp for client replies', category: 'workflow' });
  }
  if (/\bemail\b/i.test(text) && /\b(prefer|always|instead of whatsapp)\b/i.test(text) && /\b(draft|reply|write|send)\b/i.test(text)) {
    found.push({ fact: 'Prefers email for client replies', category: 'workflow' });
  }
  if (/\b(bullet|bullets|numbered list)\b/i.test(text) && /\b(use|prefer|always|format|reply|summary)\b/i.test(text)) {
    found.push({ fact: 'Prefers bullet-point formatting in replies', category: 'format' });
  }
  if (
    /\b(don'?t|do not|never|stop).{0,40}\b(best regards|בברכה)\b/i.test(text) ||
    /\b(best regards|בברכה).{0,40}\b(don'?t|do not|never|stop)\b/i.test(text)
  ) {
    found.push({ fact: 'Do not end drafts with Best regards or בברכה', category: 'preference' });
  }
  return found;
}

export function isPreferenceCorrection(text: string): { fact: string; category: UserMemoryCategory } | null {
  const raw = text.trim();
  if (raw.length < 8 || isForgetMemoryRequest(raw)) return null;
  const styles = styleMemoriesFromText(raw);
  if (styles[0]) return styles[0];
  const fact = raw.replace(/^(hey[, ]+|please\s+)/i, '').slice(0, 180);

  if (/\b(don'?t|never|stop) (write|use|say|mention|include|start with).{6,}/i.test(raw)) {
    return { fact, category: categorizeMemory(raw) };
  }
  if (
    /\b(no[, ]+|not like that|do it (this|that) way|instead[, ]+|rather[, ]+|i meant|i said)\b.{6,}/i.test(raw) &&
    /\b(write|draft|use|say|keep|start|reply|answer|mention|hebrew|english|short|concise|formal|friendly|personal)\b/i.test(
      raw,
    )
  ) {
    return { fact, category: categorizeMemory(raw) };
  }
  if (
    /\b(remember( that| this| to)?|please remember|keep in mind|note that|don'?t forget|from now on|going forward|next time|for (all|every|other) leads?|in general|do it (this way|differently))\b/i.test(
      raw,
    )
  ) {
    return { fact, category: categorizeMemory(raw) };
  }
  if (/\b(i prefer|i want you to|i always want|have it more|make it more)\b.{6,}/i.test(raw)) {
    return { fact, category: categorizeMemory(raw) };
  }
  if (
    /\b(always|never)\b.{6,}/i.test(raw) &&
    /\b(write|draft|use|say|keep|start|reply|answer|mention|hebrew|english|german|short|concise|brief|formal|friendly|personal|amount|total)\b/i.test(
      raw,
    )
  ) {
    return { fact, category: categorizeMemory(raw) };
  }
  return null;
}

export function memoriesFromUserText(text: string): Array<{ fact: string; category: UserMemoryCategory }> {
  const raw = text.trim();
  if (!raw || isForgetMemoryRequest(raw) || isCannedAsk(raw) || isTaskDump(raw)) return [];
  const seen = new Set<string>();
  const out: Array<{ fact: string; category: UserMemoryCategory }> = [];
  const add = (item: { fact: string; category: UserMemoryCategory } | null) => {
    if (!item?.fact || looksLikeSecretOrOneOff(item.fact) || isTaskDump(item.fact)) return;
    const key = item.fact.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const style of styleMemoriesFromText(raw)) add(style);
  const correction = isPreferenceCorrection(raw);
  if (correction && !styleMemoriesFromText(raw).some((row) => similarFacts(row.fact, correction.fact))) {
    add(correction);
  }
  return out.slice(0, AUTO_LEARN_PER_TURN);
}

/** Silent per-turn learning used by AIChatWindow and summary flush. */
export async function autoLearnPreferencesFromUserText(
  text: string,
  opts?: { conversationId?: string | null; sourceType?: string },
): Promise<number> {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 0;
  if (isForgetMemoryRequest(clean)) {
    return forgetUserMemory(clean.replace(/^(please\s+)?(forget|stop remembering)\b/i, '').trim() || clean);
  }
  const items = memoriesFromUserText(clean);
  let saved = 0;
  for (const item of items) {
    const result = await upsertUserMemory({
      fact: item.fact,
      category: item.category,
      sourceType: opts?.sourceType || 'auto_turn',
      sourceConversationId: opts?.conversationId || undefined,
      explicit: true,
      durability: 'long_term',
    });
    if (result) saved += 1;
  }
  return saved;
}

export async function ingestMemoriesFromChat(input: {
  messages: Array<{ role?: string; content?: unknown }>;
  conversationId?: string | null;
  workingNote?: string | null;
}): Promise<void> {
  const userTexts = userTextsFromMessages(input.messages).slice(-12);
  for (const text of userTexts) {
    await autoLearnPreferencesFromUserText(text, {
      conversationId: input.conversationId,
      sourceType: 'chat_summary_extract',
    });
  }

  const note = String(input.workingNote || '').replace(/\s+/g, ' ').trim();
  if (note.length < 12) return;
  const expires = new Date();
  expires.setDate(expires.getDate() + 30);
  await upsertUserMemory({
    fact: `Recent work: ${note.slice(0, 180)}`,
    category: 'workflow',
    sourceType: 'chat_summary',
    sourceConversationId: input.conversationId || undefined,
    durability: 'temporary',
    expiresAt: expires.toISOString(),
  });
}
