import React from 'react';

/** Shared reply presentation for every RMQ AI surface (main chat, contract, email, summary). */
export const RMQ_AI_REPLY_PRESENTATION_PROMPT =
  'REPLY PRESENTATION (mandatory for chat answers and change summaries, not for contract body markers): ' +
  'Use short paragraphs with a blank line between ideas. Prefer clear line breaks over one long wall of text. ' +
  'Bold important words and phrases with markdown **double asterisks** — names, lead numbers, amounts, dates, deadlines, decisions, risks, and policy titles. ' +
  'Do not bold entire sentences. Use markdown lists (- or 1.) when listing three or more items. ' +
  'Never wrap the whole reply in a code fence.';

const BULLET_RE = /^\s*(?:[-*•▪▸●○]|·)\s+/;
const NUMBERED_RE = /^\s*\d+[.)]\s+/;

function textIsMostlyHebrew(text: string): boolean {
  const hebrew = (text.match(/[\u0590-\u05FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return hebrew > latin && hebrew >= 3;
}

/** Normalize fancy asterisks / contract bold markers into markdown **pairs**. */
export function normalizeAiChatMarkup(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/［/g, '[')
    .replace(/］/g, ']')
    .replace(/[＊∗⁎﹡]/g, '*')
    .replace(/\[\[B\]\]([\s\S]*?)\[\[\/B\]\]/gi, '**$1**')
    .replace(/\[\[I\]\]([\s\S]*?)\[\[\/I\]\]/gi, '*$1*')
    .replace(/\[\[\/?(?:U|S)\]\]/gi, '')
    .replace(/\[\[(?:FS|FF):[^\]]+\]\]/gi, '')
    .replace(/\[\[\/(?:FS|FF)\]\]/gi, '');
}

/**
 * Pair-scan markdown inline markers so multiple **phrases** on one line all bold.
 */
export function formatInlineMarkdown(
  text: string,
  opts?: { strongClassName?: string; linkClassName?: string },
): React.ReactNode {
  if (!text) return null;
  const strongClass = opts?.strongClassName || 'font-semibold';
  const linkClass = opts?.linkClassName || 'font-semibold underline underline-offset-2';
  const input = normalizeAiChatMarkup(text);
  const nodes: React.ReactNode[] = [];
  let key = 0;
  let i = 0;

  while (i < input.length) {
    // [label](https://...)
    if (input[i] === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      const openParen = closeBracket >= 0 ? closeBracket + 1 : -1;
      if (
        closeBracket > i + 1 &&
        input[openParen] === '(' &&
        /^https?:\/\//i.test(input.slice(openParen + 1, openParen + 9))
      ) {
        const closeParen = input.indexOf(')', openParen + 1);
        if (closeParen > openParen) {
          nodes.push(
            <a
              key={`a-${key++}`}
              href={input.slice(openParen + 1, closeParen)}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {input.slice(i + 1, closeBracket)}
            </a>,
          );
          i = closeParen + 1;
          continue;
        }
      }
    }

    // `code`
    if (input[i] === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i) {
        nodes.push(
          <code
            key={`c-${key++}`}
            className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[0.9em] text-gray-800"
          >
            {input.slice(i + 1, end)}
          </code>,
        );
        i = end + 1;
        continue;
      }
    }

    // **bold**
    if (input.startsWith('**', i)) {
      const end = input.indexOf('**', i + 2);
      if (end >= i + 2) {
        nodes.push(
          <strong key={`b-${key++}`} className={strongClass}>
            {input.slice(i + 2, end)}
          </strong>,
        );
        i = end + 2;
        continue;
      }
    }

    // *italic* (single asterisk; skip if this starts a **)
    if (input[i] === '*' && input[i + 1] !== '*') {
      let end = i + 1;
      while (end < input.length) {
        if (input[end] === '\n') {
          end = -1;
          break;
        }
        if (input[end] === '*' && input[end + 1] !== '*') break;
        end += 1;
      }
      if (end > i + 1) {
        nodes.push(
          <em key={`i-${key++}`} className="italic">
            {input.slice(i + 1, end)}
          </em>,
        );
        i = end + 1;
        continue;
      }
    }

    // Consume plain text until the next marker
    let j = i + 1;
    while (j < input.length) {
      const ch = input[j];
      if (ch === '`' || ch === '[') break;
      if (ch === '*') break;
      j += 1;
    }
    nodes.push(input.slice(i, j));
    i = j;
  }

  if (nodes.length === 0) return null;
  if (nodes.length === 1) return nodes[0];
  return <>{nodes}</>;
}

type FormatAiChatMessageOptions = {
  className?: string;
  strongClassName?: string;
  linkClassName?: string;
};

function stripListPrefix(line: string): string {
  return line.replace(NUMBERED_RE, '').replace(BULLET_RE, '').trim();
}

function isBulletLine(line: string): boolean {
  return BULLET_RE.test(line);
}

function isNumberedLine(line: string): boolean {
  return NUMBERED_RE.test(line);
}

/**
 * Renders assistant chat text with markdown bold/italic/code/links,
 * paragraph breaks, and basic lists.
 */
export function formatAiChatMessage(
  content: string,
  opts?: FormatAiChatMessageOptions,
): React.ReactNode {
  if (!content) return null;
  const normalized = normalizeAiChatMarkup(content)
    .replace(/^[-]{3,}\s*$/gm, '')
    .replace(/[-]{3,}/g, '—')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!normalized) return null;

  const blocks = normalized.split(/\n\n+/).filter((block) => block.trim());
  const wrapClass = opts?.className || 'space-y-2.5';

  return (
    <div className={wrapClass}>
      {blocks.map((block, index) => {
        const lines = block
          .split('\n')
          .map((line) => line.trimEnd())
          .filter((line) => line.trim());
        if (!lines.length) return null;

        const allNumbered = lines.length >= 1 && lines.every(isNumberedLine);
        const allBullets = lines.length >= 1 && lines.every(isBulletLine);
        if (allNumbered || allBullets) {
          const ListTag = allNumbered ? 'ol' : 'ul';
          const rtl = textIsMostlyHebrew(block);
          return (
            <ListTag
              key={index}
              dir={rtl ? 'rtl' : 'ltr'}
              className={`my-1 list-outside space-y-2 pl-5 ${allNumbered ? 'list-decimal' : 'list-disc'} ${
                rtl ? 'ml-0 mr-2 text-right' : 'text-left'
              }`}
            >
              {lines.map((line, lineIndex) => (
                <li key={lineIndex} className="leading-relaxed">
                  {formatInlineMarkdown(stripListPrefix(line), opts)}
                </li>
              ))}
            </ListTag>
          );
        }

        const rtl = textIsMostlyHebrew(block);
        return (
          <div
            key={index}
            dir={rtl ? 'rtl' : 'ltr'}
            className={`space-y-1.5 leading-relaxed ${rtl ? 'text-right' : 'text-left'}`}
          >
            {lines.map((line, lineIndex) => {
              if (isBulletLine(line) || isNumberedLine(line)) {
                return (
                  <div key={lineIndex} className="flex gap-2">
                    <span className="shrink-0 text-gray-400" aria-hidden>
                      {isNumberedLine(line) ? line.match(NUMBERED_RE)?.[0]?.trim() || '•' : '•'}
                    </span>
                    <span className="min-w-0">{formatInlineMarkdown(stripListPrefix(line), opts)}</span>
                  </div>
                );
              }
              return (
                <p key={lineIndex} className="whitespace-pre-line">
                  {formatInlineMarkdown(line, opts)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
