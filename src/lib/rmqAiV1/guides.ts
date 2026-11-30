import { supabase } from '../supabase';

export type ChatGuideCategory = 'rule' | 'behavior' | 'service';

export type ChatGuideRow = {
  id: string;
  category: ChatGuideCategory;
  title: string;
  body: string;
  is_active: boolean;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
};

const GUIDE_LABEL: Record<ChatGuideCategory, string> = {
  rule: 'RULES — follow these on every reply',
  behavior: 'BEHAVIOUR — how to talk and decide',
  service: 'SERVICE — what this assistant is for',
};

const GUIDE_CATEGORIES = ['rule', 'behavior', 'service'] as const;
/** Enough headroom for large admin libraries without blowing the chat context. */
const ACTIVE_GUIDE_FETCH_LIMIT = 200;
const GUIDE_PROMPT_CHAR_BUDGET = 24000;
const GUIDE_CATEGORY_CHAR_BUDGET = Math.floor(GUIDE_PROMPT_CHAR_BUDGET / GUIDE_CATEGORIES.length);

export async function listChatGuides(): Promise<ChatGuideRow[]> {
  const { data, error } = await supabase
    .from('ai_chat_guides')
    .select('id, category, title, body, is_active, sort_order, created_at, updated_at')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error || !data) return [];
  return data as ChatGuideRow[];
}

function classifyGuideWriteError(message: string | undefined): {
  missingTable?: boolean;
  needsSuperuser?: boolean;
  offline?: boolean;
} {
  const text = message || '';
  if (/ai_chat_guides|schema cache|does not exist/i.test(text)) return { missingTable: true };
  if (/Failed to fetch|Load failed|NetworkError|internet connection appears to be offline/i.test(text)) {
    return { offline: true };
  }
  if (/permission denied|row-level security|rls|42501|PGRST301/i.test(text)) {
    return { needsSuperuser: true };
  }
  return { needsSuperuser: true };
}

export async function saveChatGuide(input: {
  id?: string | null;
  category: ChatGuideCategory;
  title: string;
  body: string;
}): Promise<{ ok: boolean; missingTable?: boolean; needsSuperuser?: boolean; offline?: boolean; message?: string }> {
  const title = input.title.replace(/\s+/g, ' ').trim();
  const body = input.body.trim();
  if (!title || !body) return { ok: false };
  const payload = {
    category: input.category,
    title: title.slice(0, 160),
    body: body.slice(0, 4000),
    updated_at: new Date().toISOString(),
  };
  const query = input.id
    ? supabase.from('ai_chat_guides').update(payload).eq('id', input.id)
    : supabase.from('ai_chat_guides').insert({ ...payload, is_active: true });
  const { error } = await query;
  if (!error) return { ok: true };
  console.error('ai_chat_guides save failed', error);
  return { ok: false, message: error.message, ...classifyGuideWriteError(error.message) };
}

export async function setChatGuideActive(id: string, isActive: boolean): Promise<boolean> {
  const { error } = await supabase
    .from('ai_chat_guides')
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq('id', id);
  return !error;
}

export async function deleteChatGuide(id: string): Promise<boolean> {
  const { error } = await supabase.from('ai_chat_guides').delete().eq('id', id);
  return !error;
}

function formatGuideLine(title: string, body: string): string {
  return `- ${title.trim()}: ${body.replace(/\s+/g, ' ').trim()}`;
}

function packCategorySection(
  category: ChatGuideCategory,
  rows: Array<{ title: string; body: string }>,
  budget: number,
): string {
  if (rows.length === 0 || budget < 40) return '';
  const header = GUIDE_LABEL[category];
  const lines: string[] = [];
  let used = header.length + 1;
  let omitted = 0;

  for (const row of rows) {
    const title = String(row.title || '').trim();
    const body = String(row.body || '').trim();
    if (!title || !body) continue;
    let line = formatGuideLine(title, body);
    const room = budget - used - (lines.length ? 1 : 0);
    if (room < 24) {
      omitted += 1;
      continue;
    }
    if (line.length > room) {
      line = `${line.slice(0, Math.max(0, room - 1)).trimEnd()}…`;
    }
    lines.push(line);
    used += line.length + (lines.length > 1 ? 1 : 0);
  }

  if (lines.length === 0) return '';
  if (omitted > 0) {
    console.warn(
      `[rmq-ai] Truncated ${omitted} active ${category} guide(s) to fit the chat prompt budget.`,
    );
  }
  return `${header}\n${lines.join('\n')}`;
}

/** Active admin guides, ready to append to the chat system prompt. Empty when the table is missing. */
export async function activeChatGuidePrompt(): Promise<string> {
  const { data, error } = await supabase
    .from('ai_chat_guides')
    .select('category, title, body, sort_order, created_at')
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(ACTIVE_GUIDE_FETCH_LIMIT);

  if (error) {
    console.error('ai_chat_guides load for chat failed', error);
    return '';
  }
  if (!data || data.length === 0) return '';

  if (data.length >= ACTIVE_GUIDE_FETCH_LIMIT) {
    console.warn(
      `[rmq-ai] Loaded ${ACTIVE_GUIDE_FETCH_LIMIT} active guides (fetch cap). Turn some off or raise ACTIVE_GUIDE_FETCH_LIMIT if more must apply.`,
    );
  }

  const sections = GUIDE_CATEGORIES.map((category) => {
    const rows = (data as Array<{ category: string; title: string; body: string }>)
      .filter((row) => row.category === category && String(row.body || '').trim())
      .map((row) => ({ title: String(row.title || ''), body: String(row.body || '') }));
    return packCategorySection(category, rows, GUIDE_CATEGORY_CHAR_BUDGET);
  }).filter(Boolean);

  if (sections.length === 0) return '';

  const prompt = [
    'ADMIN GUIDES FOR THIS ASSISTANT. These are mandatory for every reply. Follow every active RULE, BEHAVIOUR note, and SERVICE description below. They control how you talk and what you offer. They do not replace CRM tools for live client facts, and they do not allow a write the tools refuse.',
    ...sections,
  ].join('\n');

  if (prompt.length > GUIDE_PROMPT_CHAR_BUDGET) {
    return `${prompt.slice(0, GUIDE_PROMPT_CHAR_BUDGET - 1).trimEnd()}…`;
  }
  return prompt;
}
