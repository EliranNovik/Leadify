import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { corsHeaders } from '../_shared/cors.ts';
import {
  createThinkingSseResponse,
  streamOpenAiJsonCompletion,
} from '../_shared/aiStreamJson.ts';
import { OPENAI_CHAT_COMPLETIONS_URL, buildChatCompletionBody } from '../_shared/openaiModels.ts';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');

const FORMATTING_RULES = `FORMATTING RULES (strict):
- The contract uses special inline markers for styling. You MUST preserve them exactly:
  [[B]]...[[/B]] = bold, [[I]]...[[/I]] = italic, [[U]]...[[/U]] = underline, [[S]]...[[/S]] = strikethrough
  [[FS:16px]]...[[/FS]] = font size, [[FF:Arial]]...[[/FF]] = font family
- If you improve words inside a marked region, keep the same opening/closing markers around the updated text.
- Do NOT remove, add, or change these markers except to wrap the same styled span after wording changes.
- Do NOT use markdown or HTML (no **, <b>, etc.).
- Do NOT add or remove paragraph breaks in existing text unless clearly needed for the requested change.
- When you ADD clauses, each new clause is its own paragraph with a blank line before and after it. Continue the contract's numbering. Bold the number and a short title, then the clause: [[B]]17. No refunds.[[/B]] The clause sentence. Never place two new clauses in one paragraph.
- Only change or add plain words inside markers; never change styling structure.`;

function buildInitialPrompt(
  contextLines: string[],
  currentContractText: string,
  summariesBlock: string,
): string {
  return `Improve the following contract text using the meeting summaries for this lead.

Make the contract more professional, clear, organized, and aligned with what was discussed in the meetings.
You may add relevant missing points that are clearly supported by the meeting summaries.
Do not invent legal, financial, payment, deadline, or service details that are not present in the contract or meeting summaries.
Keep placeholder tokens such as {{client_name}}, {{signature}}, {{date}}, and payment placeholders exactly as they appear when present.
Preserve the same primary language as the contract (Hebrew stays Hebrew, English stays English).

${FORMATTING_RULES}

Return a JSON object with exactly these keys (put "thinking" first):
0. "thinking" — 2-4 short plain lines (no bullet symbols) describing what you are reviewing and will change
1. "improvedContractText" — the full improved contract text (with all [[B]]/[[I]]/etc. markers preserved).
2. "changeSummary" — one short plain sentence (max ~20 words) saying what changed. No bullet lists, no policy audits, no markdown fences.

${contextLines.length ? `${contextLines.join('\n')}\n\n` : ''}Current contract text:
${currentContractText.trim()}

Meeting summaries:
${summariesBlock}`;
}

type ChatTurn = { role: string; content: string };

function formatChatHistory(history: ChatTurn[] | undefined): string {
  if (!history?.length) return '(No prior chat messages.)';
  return history
    .slice(-4)
    .map((m) => {
      const role = m.role === 'user' ? 'Lawyer' : 'Assistant';
      const content = m.content.trim().slice(0, 600);
      return `${role}: ${content}`;
    })
    .join('\n\n');
}

function truncateBlock(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars).trimEnd()}\n…`;
}

function buildChatPrompt(
  contextLines: string[],
  currentContractText: string,
  summariesBlock: string,
  userMessage: string,
  chatHistory: ChatTurn[] | undefined,
): string {
  return `The lawyer sent a message about the contract draft in the AI review chat. Be fast and precise.

First decide the intent:
- "question" — advice/clarification WITHOUT editing now.
- "action" — explicit request to change/add/remove contract text now.

Rules:
- Ambiguous → prefer "question".
- Questions: short helpful answer (3–6 bullets max). Do NOT rewrite the contract.
- Actions: change ONLY what was asked. Prefer a PATCH (editKind + editText) instead of rewriting the whole contract.
  Use editKind "append" for new clauses at the end, "replace" when rewriting an existing passage (set editFind to the exact old passage), "full" only if a whole-document rewrite is required.
- Keep placeholders ({{client_name}}, {{signature}}, {{date}}, etc.) exactly as they appear.
- Do not invent legal/financial details beyond the contract, meeting summaries, or user message.
- Preserve the contract language (Hebrew/English).
- changeSummary: one short plain sentence (max ~20 words). No bullets.

${FORMATTING_RULES}

Return JSON (put "thinking" first):
{
  "thinking": "one short plain line",
  "intent": "question" | "action",
  "answer": "required for question",
  "editKind": "append" | "replace" | "full",
  "editText": "required for append/replace — only the new/replacement marked text",
  "editFind": "required for replace — exact existing passage to replace",
  "improvedContractText": "required for full only — entire revised contract with markers",
  "changeSummary": "required for action — one short sentence"
}

When intent is "question": leave edit fields and improvedContractText empty.
When intent is "action" with append/replace: leave improvedContractText empty.
When intent is "action" with full: leave editText/editFind empty.

${contextLines.length ? `${contextLines.join('\n')}\n\n` : ''}Recent chat:
${formatChatHistory(chatHistory)}

Lawyer message:
${userMessage.trim()}

Current contract text:
${currentContractText.trim()}

Meeting summaries (context):
${truncateBlock(summariesBlock, 2500)}`;
}

type ContractParsed = {
  intent?: string;
  answer?: string;
  improvedContractText?: string;
  changeSummary?: string;
  editKind?: string;
  editText?: string;
  editFind?: string;
};

function buildContractResult(parsed: ContractParsed, isChat: boolean): Record<string, unknown> {
  if (isChat) {
    const intent = parsed.intent === 'action' ? 'action' : 'question';
    if (intent === 'question') {
      const answer =
        typeof parsed.answer === 'string' && parsed.answer.trim()
          ? parsed.answer.trim()
          : 'I can suggest improvements — try asking what else could be added or clarified.';
      return { intent: 'question', answer };
    }

    const changeSummary =
      typeof parsed.changeSummary === 'string' && parsed.changeSummary.trim()
        ? parsed.changeSummary.trim()
        : 'Contract updated based on your request.';

    const editKindRaw = String(parsed.editKind || '').trim().toLowerCase();
    const editKind =
      editKindRaw === 'append' || editKindRaw === 'replace' || editKindRaw === 'full'
        ? editKindRaw
        : '';
    const editText = typeof parsed.editText === 'string' ? parsed.editText.trim() : '';
    const editFind = typeof parsed.editFind === 'string' ? parsed.editFind.trim() : '';
    const improvedContractText = parsed.improvedContractText?.trim() || '';

    if ((editKind === 'append' || editKind === 'replace') && editText) {
      return {
        intent: 'action',
        editKind,
        editText,
        editFind: editKind === 'replace' ? editFind : '',
        improvedContractText: '',
        changeSummary,
      };
    }

    if (!improvedContractText) {
      throw new Error('AI returned an empty contract');
    }

    return {
      intent: 'action',
      editKind: 'full',
      improvedContractText,
      changeSummary,
    };
  }

  const improvedContractText = parsed.improvedContractText?.trim();
  if (!improvedContractText) {
    throw new Error('AI returned an empty contract');
  }

  const changeSummary =
    typeof parsed.changeSummary === 'string' && parsed.changeSummary.trim()
      ? parsed.changeSummary.trim()
      : 'Contract wording was improved based on meeting summaries.';

  return { intent: 'action', improvedContractText, changeSummary };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const {
      currentContractText,
      meetingSummaries,
      clientName,
      leadNumber,
      userRemarks,
      chatHistory,
      streamThinking,
      feePolicyCheck,
      feeAgreementInstruction,
      principles,
      rmqAiContext,
    } = await req.json();

    if (!currentContractText || typeof currentContractText !== 'string' || !currentContractText.trim()) {
      throw new Error('Current contract text is required');
    }

    if (!OPENAI_API_KEY) {
      throw new Error('OpenAI API key not configured');
    }

    if (feePolicyCheck === true) {
      const listed = Array.isArray(principles) ? principles : [];
      const principleLines = listed
        .map((principle: { id?: string; title?: string; summary?: string }) => {
          const id = String(principle?.id || '').trim();
          const title = String(principle?.title || '').trim();
          const summary = String(principle?.summary || '').trim();
          if (!id || !title) return '';
          return `- id "${id}" — ${title}: ${summary}`;
        })
        .filter(Boolean)
        .join('\n');

      const checkBody = buildChatCompletionBody({
        tier: 'advanced',
        task: 'contract-principles',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You check a legal fee agreement against required principles. Some principles are clauses that must be stated; others are writing-quality standards (grammar, professionalism, wording). Respond with valid JSON only. Copy excerpts exactly from the contract. Never paraphrase, translate, or invent wording.',
          },
          {
            role: 'user',
            content: `For each principle, decide one status.

Clause-style principles (must be stated in the contract):
- "present": stated clearly and explicitly. Equivalent wording counts. A heading alone does not count.
- "partial": a real passage touches it but does not state it fully.
- "missing": not addressed.

Writing-quality principles (grammar, professionalism, wording, clarity):
- Always set "score" to an integer from 1 to 100 (100 = polished professional legal English/Hebrew; 1 = unreadable / very unprofessional).
- Also set status from the score: score >= 85 → "present"; 40–84 → "partial"; 1–39 → "missing".
- For "present": excerpt = one short well-written passage that shows the standard; note = "".
- For "partial": excerpt = the weakest exact passage; note = one sentence on what to fix.
- For "missing": excerpt = ""; note = "".

Clause-style principles: omit "score" or set it to null.

Copy excerpt exactly from the contract, one contiguous passage, never paraphrased. For clause "missing", set excerpt to "" and note to "". For "partial", excerpt must be the closest/weakest passage and note must be one sentence. For "present", excerpt must be a supporting passage and note is "".

Return JSON:
{
  "thinking": "one short line",
  "principles": [{ "id": "the id", "status": "present", "score": 86, "excerpt": "exact passage or empty", "note": "" }]
}

Include every id below exactly once.
${principleLines}

Contract text:
${currentContractText.trim()}`,
          },
        ],
        maxTokens: 1800,
        temperature: 0,
      });

      const checkRes = await fetch(OPENAI_CHAT_COMPLETIONS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${OPENAI_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(checkBody),
      });
      if (!checkRes.ok) {
        const err = await checkRes.json().catch(() => ({}));
        throw new Error(err.error?.message || 'The fee-agreement check could not be completed.');
      }
      const checkData = await checkRes.json();
      const checkRaw = (checkData.choices?.[0]?.message?.content || '').trim();
      if (!checkRaw) throw new Error('The fee-agreement check returned an empty response.');
      let checkParsed: { principles?: unknown };
      try {
        checkParsed = JSON.parse(checkRaw);
      } catch {
        throw new Error('The fee-agreement check returned invalid JSON.');
      }
      return new Response(JSON.stringify({ principles: checkParsed.principles || [] }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const firmRule =
      typeof feeAgreementInstruction === 'string' && feeAgreementInstruction.trim()
        ? `\n\n${feeAgreementInstruction.trim()}`
        : '';

    const contextLines = [
      clientName ? `Client: ${clientName}` : '',
      leadNumber ? `Lead: ${leadNumber}` : '',
    ].filter(Boolean);

    const summariesBlock =
      meetingSummaries && typeof meetingSummaries === 'string' && meetingSummaries.trim()
        ? meetingSummaries.trim()
        : '(No meeting summaries available for this lead.)';

    const isChat =
      typeof userRemarks === 'string' && userRemarks.trim().length > 0;

    const prompt = isChat
      ? buildChatPrompt(
          contextLines,
          currentContractText,
          summariesBlock,
          userRemarks,
          Array.isArray(chatHistory) ? chatHistory : undefined,
        )
      : buildInitialPrompt(contextLines, currentContractText, summariesBlock);

    const promptWithRule = firmRule
      ? `${prompt}\n\n${firmRule}\nOn this review, name any of these principles that are not yet explicit in the contract. If the lawyer asks you to add them, insert explicit clauses in the contract's language.`
      : prompt;

    const sharedAdminContext =
      typeof rmqAiContext === 'string'
        ? rmqAiContext.trim().slice(0, isChat ? 6000 : 12000)
        : '';

    const baseSystem = (isChat
      ? 'You assist lawyers reviewing contract drafts in a citizenship/immigration law CRM. Be concise and fast. Put "thinking" first in JSON. Classify each message as question or action. For questions, answer only. For actions, prefer append/replace patches over full rewrites; preserve all [[B]], [[I]], [[U]], [[S]], [[FS:...]], and [[FF:...]] markers. Respond with valid JSON only.'
      : 'You improve legal service contracts for a citizenship/immigration law CRM. Put "thinking" first in JSON. Preserve all [[B]], [[I]], [[U]], [[S]], [[FS:...]], and [[FF:...]] markers in improvedContractText. Respond with valid JSON only.') + firmRule;

    const systemContent = sharedAdminContext
      ? `${baseSystem}\n\nMANDATORY RMQ AI CONTROL CENTER CONTEXT (same Rules / Behaviour / Service, preferences, firm lessons, and prior chats as the main RMQ AI chat). Follow every active guide and preference below. If CONTINUING FROM PRIOR CHAT appears, stay in flow and reuse prior decisions. Prior chats are historical — confirm live facts from the contract and meeting summaries:\n${sharedAdminContext}`
      : baseSystem;

    const openaiBody = buildChatCompletionBody({
      tier: isChat ? 'operational' : 'advanced',
      allowEscalate: isChat,
      task: isChat ? 'contract-chat' : 'contract-review',
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: promptWithRule },
      ],
      maxTokens: isChat ? 2200 : 4500,
      temperature: isChat ? 0.2 : 0.35,
    });

    const parseAndBuild = (raw: string) => {
      let parsed: ContractParsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error('AI returned invalid JSON');
      }
      return buildContractResult(parsed, isChat);
    };

    if (streamThinking === true) {
      return createThinkingSseResponse(corsHeaders, async (emit) => {
        let lastThinking = '';
        const raw = await streamOpenAiJsonCompletion(OPENAI_API_KEY, openaiBody, (text) => {
          if (text && text !== lastThinking) {
            lastThinking = text;
            emit('thinking', { text });
          }
        });
        const result = parseAndBuild(raw);
        emit('done', result);
      });
    }

    const openaiRes = await fetch(OPENAI_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(openaiBody),
    });

    if (!openaiRes.ok) {
      const err = await openaiRes.json().catch(() => ({}));
      const errorMessage = err.error?.message || openaiRes.statusText;
      if (openaiRes.status === 429) {
        return new Response(
          JSON.stringify({
            error: 'AI rate limit reached. Please try again shortly.',
            code: 'RATE_LIMIT',
          }),
          { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(errorMessage);
    }

    const data = await openaiRes.json();
    const raw = (data.choices?.[0]?.message?.content || '').trim();
    if (!raw) {
      throw new Error('AI returned an empty response');
    }

    const result = parseAndBuild(raw);
    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
