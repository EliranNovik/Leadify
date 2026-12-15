export const OPENAI_CHAT_COMPLETIONS_URL = 'https://api.openai.com/v1/chat/completions';

/** Everyday CRM chat and workers. */
export const OPENAI_CHAT_MODEL = 'gpt-6.2-sol';

export const AI_MODELS = {
  lightweight: { model: 'gpt-6-luna', reasoning: 'none' },
  operational: { model: 'gpt-6.2-sol', reasoning: 'low' },
  standard: { model: 'gpt-6.2-sol', reasoning: 'medium' },
  advanced: { model: 'gpt-6.3-astra', reasoning: 'high' },
} as const;

export type AiTier = keyof typeof AI_MODELS;
export type OpenAiReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type ChatCompletionBodyInput = {
  messages: unknown;
  tools?: unknown;
  tool_choice?: unknown;
  maxTokens?: number;
  temperature?: number;
  response_format?: unknown;
  stream?: boolean;
  reasoningEffort?: OpenAiReasoningEffort;
  /** Which intelligence level to use. Defaults to Sol at medium reasoning. */
  tier?: AiTier;
  /** When set, a clearly legal or investigative request moves up to Astra. */
  allowEscalate?: boolean;
  task?: string;
};

const ADVANCED_REQUEST =
  /\b(legal analysis|case investigation|contract review|review (this|the) contract|legal research|management intelligence|strategic reasoning|clause review)\b/i;

/** Web, CRM, or cross-record searches. Follow-ups and short writing tasks stay on Sol. */
const DEEP_LOOKUP =
  /\b(web[\s-]?search|search the (web|internet)|look (this |it |that )?up online|check (the |on the )?(web|internet|browser|google)|browser check|google (this|it|for)|in (the |our )?(system|crm|database)|search (the |our )?(system|crm|database|data|records)|check (the |our )?(system|crm|database|records)|look (this |it )?up in (the |our )?(system|crm)|across (our |the )?(data|leads|clients|cases)|connect\w{0,3} .{0,50}\b(data|records|leads|cases)|complex (search|query|connection)|how many|list all|find (all|every)|compare .{0,40}\b(leads|clients|payments|cases|meetings)|query (the |our )?(crm|data|database))\b|באינטרנט|בגוגל|במערכת|בנתונים|תחפש במערכת|בדוק במערכת/i;

const DEEP_LOOKUP_TOOLS = new Set([
  'web_search',
  'query_crm',
  'search_case_handling',
  'get_firm_financials',
]);

/** Luna, Sol, and Astra reject a custom temperature. */
function modelSupportsCustomTemperature(model: string): boolean {
  return !/^gpt-(5\.6|6)([\.-]|$)/i.test(model);
}

function lastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as { role?: string; content?: unknown } | null;
    if (!message || message.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content.slice(0, 4000);
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => {
          if (!part || typeof part !== 'object') return '';
          const text = (part as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        })
        .join(' ')
        .slice(0, 4000);
    }
  }
  return '';
}

export function resolveAiTier(tier: AiTier, sample?: string): AiTier {
  if (!sample || tier === 'advanced') return tier;
  if (ADVANCED_REQUEST.test(sample)) return 'advanced';
  return tier;
}

function isolateStaffAsk(text: string): string {
  const afterStaff = /staff request:/i.test(text) ? text.split(/staff request:\s*/i).pop() || text : text;
  return afterStaff
    .split(/\[BACKGROUND CASE FILE|REQUIRED LINKS|CRM CASE FILE:|Current email draft:|Current WhatsApp draft:/i)[0]
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2500);
}

function toolNamesInMessages(messages: unknown): string[] {
  if (!Array.isArray(messages)) return [];
  const names: string[] = [];
  for (const message of messages) {
    const calls = (message as { tool_calls?: { function?: { name?: string } }[] } | null)?.tool_calls;
    if (!Array.isArray(calls)) continue;
    for (const call of calls) {
      const name = call?.function?.name;
      if (typeof name === 'string' && name) names.push(name);
    }
  }
  return names;
}

/**
 * Sol for follow-ups, simple questions, and simple tasks.
 * Astra when the request is a web check, a CRM lookup, or a search that connects records.
 */
export function assistantTierForRequest(input: {
  text?: string;
  messages?: unknown;
  toolNames?: string[];
}): AiTier {
  const names = [...(input.toolNames || []), ...toolNamesInMessages(input.messages)];
  if (names.some((name) => DEEP_LOOKUP_TOOLS.has(name))) return 'advanced';
  const ask = isolateStaffAsk(input.text ?? lastUserText(input.messages));
  if (ask && DEEP_LOOKUP.test(ask)) return 'advanced';
  return 'standard';
}

export function buildChatCompletionBody(input: ChatCompletionBodyInput): Record<string, unknown> {
  const hasTools = Array.isArray(input.tools) && input.tools.length > 0;
  const requested = input.tier ?? 'standard';
  const tier = input.allowEscalate ? resolveAiTier(requested, lastUserText(input.messages)) : requested;
  const choice = AI_MODELS[tier];
  const reasoning = input.reasoningEffort ?? choice.reasoning;

  const body: Record<string, unknown> = {
    model: choice.model,
    messages: input.messages,
  };

  if (reasoning && reasoning !== 'none') {
    body.reasoning_effort = reasoning;
  }

  if (input.maxTokens != null) {
    body.max_completion_tokens = input.maxTokens;
  }
  if (input.temperature != null && reasoning === 'none' && modelSupportsCustomTemperature(choice.model)) {
    body.temperature = input.temperature;
  }
  if (hasTools) {
    body.tools = input.tools;
    if (input.tool_choice != null) body.tool_choice = input.tool_choice;
  }
  if (input.response_format != null) {
    body.response_format = input.response_format;
  }
  if (input.stream) {
    body.stream = true;
  }

  console.log(
    JSON.stringify({
      ai: 'model-select',
      task: input.task ?? null,
      tier,
      requested,
      model: choice.model,
      reasoning: reasoning ?? 'none',
    }),
  );

  return body;
}
