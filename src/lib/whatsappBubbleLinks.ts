import { normalizeMessageUrlsForLinkify } from './normalizeMessageUrlsForLinkify';
import { preserveWhatsAppLineBreaks } from './whatsappOutgoingMessageStyle';

export type WhatsAppBubbleTextPart =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string };

const LINK_REGEX = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|mailto:[^\s<>"']+|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;

function trimLinkMatch(raw: string): { matched: string; trailing: string } {
  const trimmed = raw.replace(/[),.;!?]+$/g, '');
  return { matched: trimmed || raw, trailing: raw.slice((trimmed || raw).length) };
}

function hrefForMatch(matched: string): string {
  if (/^https?:\/\//i.test(matched) || /^mailto:/i.test(matched)) return matched;
  if (matched.includes('@')) return `mailto:${matched}`;
  return `https://${matched}`;
}

export function splitWhatsAppBubbleLinks(text: string | null | undefined): WhatsAppBubbleTextPart[] {
  const input = normalizeMessageUrlsForLinkify(preserveWhatsAppLineBreaks(text));
  if (!input) return [];

  const parts: WhatsAppBubbleTextPart[] = [];
  let lastIndex = 0;
  LINK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    const { matched, trailing } = trimLinkMatch(match[0]);
    parts.push({ type: 'link', value: matched.replace(/^mailto:/i, ''), href: hrefForMatch(matched) });
    if (trailing) parts.push({ type: 'text', value: trailing });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < input.length) parts.push({ type: 'text', value: input.slice(lastIndex) });
  return parts;
}
