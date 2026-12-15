/**
 * Turn an Outlook .msg or a standard .eml file into the fields a manual email
 * interaction needs: sent time, subject, body, and in/out direction.
 */
import * as CFB from 'cfb';

const OFFICE_DOMAINS = ['lawoffice.org.il'];

export type ImportedEmailAddress = { name: string; email: string };

export type ParsedEmailFile = {
  subject: string;
  from: ImportedEmailAddress;
  to: ImportedEmailAddress[];
  cc: ImportedEmailAddress[];
  sentAt: Date;
  html: string;
  text: string;
};

export type ImportedEmailDirectionContext = {
  userEmail?: string | null;
  clientEmails?: Array<string | null | undefined>;
  contactEmails?: Array<string | null | undefined>;
  officeDomains?: string[];
};

export type ManualEmailFromFile = {
  date: string;
  time: string;
  rawDate: string;
  sentAt: Date;
  direction: 'in' | 'out';
  subject: string;
  content: string;
  observation: string;
  fromEmail: string;
  fromName: string;
  toLine: string;
};

const EMAIL_RE = /([a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,})/i;

function bytesOf(content: unknown): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  if (Array.isArray(content)) return Uint8Array.from(content as number[]);
  return new Uint8Array();
}

function decodeUtf16(bytes: Uint8Array): string {
  const even = bytes.length - (bytes.length % 2);
  if (even <= 0) return '';
  return new TextDecoder('utf-16le')
    .decode(bytes.subarray(0, even))
    .replace(/\u0000+$/g, '')
    .trim();
}

function decodeLatin1(bytes: Uint8Array): string {
  return new TextDecoder('iso-8859-1').decode(bytes).replace(/\u0000+$/g, '').trim();
}

function fileTimeToDate(bytes: Uint8Array): Date | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const low = BigInt(view.getUint32(0, true));
  const high = BigInt(view.getUint32(4, true));
  const ticks = (high << 32n) + low;
  if (ticks === 0n) return null;
  const ms = Number(ticks / 10000n) - 11644473600000;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
}

function decodeRfc2047(value: string): string {
  return value.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_all, charset, encoding, data) => {
    try {
      const cs = String(charset || 'utf-8');
      if (String(encoding).toUpperCase() === 'B') {
        const binary = atob(String(data).replace(/\s/g, ''));
        const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
        return new TextDecoder(cs).decode(bytes);
      }
      const qp = String(data).replace(/_/g, ' ');
      const bytes: number[] = [];
      for (let i = 0; i < qp.length; i++) {
        if (qp[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(qp.slice(i + 1, i + 3))) {
          bytes.push(parseInt(qp.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(qp.charCodeAt(i) & 0xff);
        }
      }
      return new TextDecoder(cs).decode(Uint8Array.from(bytes));
    } catch {
      return data;
    }
  });
}

function unfoldHeaders(raw: string): string {
  return raw.replace(/\r?\n[ \t]+/g, ' ');
}

function headerMap(rawHeaders: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of unfoldHeaders(rawHeaders).split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = decodeRfc2047(line.slice(idx + 1).trim());
    const prev = map.get(key);
    map.set(key, prev ? `${prev}, ${value}` : value);
  }
  return map;
}

function parseAddressList(value: string | undefined): ImportedEmailAddress[] {
  if (!value) return [];
  const parts = value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const out: ImportedEmailAddress[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angle = trimmed.match(/^(.*)<\s*([^>]+)\s*>$/);
    const email = (angle?.[2] || trimmed.match(EMAIL_RE)?.[1] || '').trim().toLowerCase();
    if (!email) continue;
    const name = decodeRfc2047((angle?.[1] || '').replace(/"/g, '').trim()) || email;
    out.push({ name, email });
  }
  return out;
}

function charsetFrom(contentType: string): string {
  const match = contentType.match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return (match?.[1] || 'utf-8').trim();
}

function decodeTransfer(body: string, encoding: string, charset: string): string {
  const enc = encoding.toLowerCase().trim();
  try {
    if (enc === 'base64') {
      const clean = body.replace(/\s/g, '');
      const binary = atob(clean);
      const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
      return new TextDecoder(charset).decode(bytes);
    }
    if (enc === 'quoted-printable') {
      const soft = body.replace(/=\r?\n/g, '');
      const bytes: number[] = [];
      for (let i = 0; i < soft.length; i++) {
        if (soft[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
          bytes.push(parseInt(soft.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(soft.charCodeAt(i) & 0xff);
        }
      }
      return new TextDecoder(charset).decode(Uint8Array.from(bytes));
    }
  } catch {
    return body;
  }
  return body;
}

type MimePart = { contentType: string; body: string };

function splitMultipart(body: string, boundary: string): MimePart[] {
  const marker = `--${boundary}`;
  const chunks = body.split(marker).slice(1);
  const parts: MimePart[] = [];
  for (const chunk of chunks) {
    if (chunk.startsWith('--')) break;
    const trimmed = chunk.replace(/^\r?\n/, '');
    const split = trimmed.split(/\r?\n\r?\n/);
    const rawHeaders = split[0] || '';
    const rawBody = split.slice(1).join('\n\n');
    const headers = headerMap(rawHeaders);
    const contentType = headers.get('content-type') || 'text/plain';
    const encoding = headers.get('content-transfer-encoding') || '';
    const decoded = decodeTransfer(rawBody.replace(/\r?\n$/, ''), encoding, charsetFrom(contentType));
    const nested = contentType.match(/boundary\s*=\s*"?([^";]+)"?/i);
    if (/multipart\//i.test(contentType) && nested?.[1]) {
      parts.push(...splitMultipart(decoded, nested[1]));
    } else {
      parts.push({ contentType, body: decoded });
    }
  }
  return parts;
}

function parseEml(raw: string): ParsedEmailFile {
  const normalized = raw.replace(/^\uFEFF/, '');
  const splitAt = normalized.search(/\r?\n\r?\n/);
  const rawHeaders = splitAt >= 0 ? normalized.slice(0, splitAt) : normalized;
  const rawBody = splitAt >= 0 ? normalized.slice(splitAt).replace(/^\r?\n\r?\n/, '') : '';
  const headers = headerMap(rawHeaders);
  const contentType = headers.get('content-type') || 'text/plain';
  const encoding = headers.get('content-transfer-encoding') || '';
  const boundary = contentType.match(/boundary\s*=\s*"?([^";]+)"?/i)?.[1];

  let html = '';
  let text = '';
  if (boundary && /multipart\//i.test(contentType)) {
    for (const part of splitMultipart(rawBody, boundary)) {
      if (!html && /text\/html/i.test(part.contentType)) html = part.body;
      else if (!text && /text\/plain/i.test(part.contentType)) text = part.body;
    }
  } else {
    const decoded = decodeTransfer(rawBody, encoding, charsetFrom(contentType));
    if (/text\/html/i.test(contentType)) html = decoded;
    else text = decoded;
  }

  const from = parseAddressList(headers.get('from'))[0] || { name: '', email: '' };
  const sentAt = parseEmailDate(headers.get('date'));
  return {
    subject: (headers.get('subject') || '').trim(),
    from,
    to: parseAddressList(headers.get('to')),
    cc: parseAddressList(headers.get('cc')),
    sentAt,
    html: html.trim(),
    text: text.trim(),
  };
}

function parseEmailDate(value: string | undefined): Date {
  if (!value) return new Date();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function msgStream(container: ReturnType<typeof CFB.read>, propId: string): Uint8Array | null {
  const wanted = propId.toUpperCase();
  const idx = container.FullPaths.findIndex((path) => path.toUpperCase().includes(`__SUBSTG1.0_${wanted}`));
  if (idx < 0) return null;
  const content = container.FileIndex[idx]?.content;
  const bytes = bytesOf(content);
  return bytes.length > 0 ? bytes : null;
}

function msgString(container: ReturnType<typeof CFB.read>, id4: string): string {
  const unicode = msgStream(container, `${id4}001F`);
  if (unicode) return decodeUtf16(unicode);
  const ansi = msgStream(container, `${id4}001E`);
  return ansi ? decodeLatin1(ansi) : '';
}

function msgRecipients(container: ReturnType<typeof CFB.read>): ImportedEmailAddress[] {
  const people: ImportedEmailAddress[] = [];
  container.FullPaths.forEach((path, index) => {
    const upper = path.toUpperCase();
    if (!upper.includes('__RECIP_VERSION1.0_')) return;
    if (!upper.endsWith('3003001F') && !upper.endsWith('39FE001F') && !upper.endsWith('3003001E')) return;
    const bytes = bytesOf(container.FileIndex[index]?.content);
    const email = (upper.endsWith('001E') ? decodeLatin1(bytes) : decodeUtf16(bytes)).toLowerCase();
    if (!EMAIL_RE.test(email)) return;
    const folder = path.slice(0, path.lastIndexOf('/'));
    const nameIdx = container.FullPaths.findIndex((candidate) => {
      const c = candidate.toUpperCase();
      return c.startsWith(folder.toUpperCase()) && (c.endsWith('3001001F') || c.endsWith('3001001E'));
    });
    let name = email;
    if (nameIdx >= 0) {
      const nameBytes = bytesOf(container.FileIndex[nameIdx]?.content);
      name = container.FullPaths[nameIdx].toUpperCase().endsWith('001E')
        ? decodeLatin1(nameBytes)
        : decodeUtf16(nameBytes);
    }
    people.push({ name: name || email, email });
  });
  const seen = new Set<string>();
  return people.filter((person) => {
    if (seen.has(person.email)) return false;
    seen.add(person.email);
    return true;
  });
}

function parseMsg(buffer: ArrayBuffer): ParsedEmailFile {
  const container = CFB.read(new Uint8Array(buffer), { type: 'array' });
  const transport = msgString(container, '007D');
  const fromEmail =
    msgString(container, '5D01') ||
    msgString(container, '0C1F') ||
    msgString(container, '0065');
  const fromName = msgString(container, '0C1A') || msgString(container, '0042');
  const subject = msgString(container, '0037');
  const body = msgString(container, '1000');
  const htmlBytes = msgStream(container, '10130102');
  const html = htmlBytes ? new TextDecoder('utf-8').decode(htmlBytes).replace(/\u0000/g, '') : '';
  const submit = msgStream(container, '00390040');
  const delivered = msgStream(container, '0E060040');
  const sentAt = (submit && fileTimeToDate(submit)) || (delivered && fileTimeToDate(delivered)) || new Date();
  const recipients = msgRecipients(container);

  if (transport && /^(from|date|subject|to):/im.test(transport)) {
    const fromTransport = parseEml(`${transport}\r\n\r\n${body || ''}`);
    const headerDate = /^date\s*:/im.test(transport) ? fromTransport.sentAt : sentAt;
    return {
      ...fromTransport,
      subject: fromTransport.subject || subject,
      from: fromTransport.from.email
        ? fromTransport.from
        : { name: fromName || fromEmail, email: fromEmail.toLowerCase() },
      to: fromTransport.to.length > 0 ? fromTransport.to : recipients,
      html: html.trim() || fromTransport.html,
      text: fromTransport.text || body,
      sentAt: headerDate,
    };
  }

  const fromMatch = fromEmail.match(EMAIL_RE);
  return {
    subject,
    from: { name: fromName || fromEmail, email: (fromMatch?.[1] || fromEmail).toLowerCase() },
    to: recipients,
    cc: [],
    sentAt,
    html: html.trim(),
    text: body.trim(),
  };
}

function looksLikeOle(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

export async function parseEmailFile(file: File): Promise<ParsedEmailFile> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const name = file.name.toLowerCase();
  if (name.endsWith('.msg') || looksLikeOle(bytes)) {
    return parseMsg(buffer);
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (!/^(from|date|subject|mime-version|received):/im.test(text.slice(0, 4000))) {
    throw new Error('This file is not an Outlook .msg or an email .eml file.');
  }
  return parseEml(text);
}

function normalizeEmail(value: string | null | undefined): string {
  return String(value || '').trim().toLowerCase();
}

function isOfficeAddress(email: string, domains: string[], userEmail: string): boolean {
  if (!email) return false;
  if (userEmail && email === userEmail) return true;
  return domains.some((domain) => email.endsWith(`@${domain}`));
}

export function directionFromEmailFile(
  parsed: ParsedEmailFile,
  context: ImportedEmailDirectionContext,
): 'in' | 'out' {
  const domains = (context.officeDomains?.length ? context.officeDomains : OFFICE_DOMAINS).map((d) =>
    d.replace(/^@/, '').toLowerCase(),
  );
  const userEmail = normalizeEmail(context.userEmail);
  const clientSide = new Set(
    [...(context.clientEmails || []), ...(context.contactEmails || [])]
      .map(normalizeEmail)
      .filter(Boolean),
  );
  const from = normalizeEmail(parsed.from.email);
  const recipients = [...parsed.to, ...parsed.cc].map((item) => normalizeEmail(item.email)).filter(Boolean);
  const fromOffice = isOfficeAddress(from, domains, userEmail);
  const fromClient = Boolean(from && clientSide.has(from));
  const toOffice = recipients.some((email) => isOfficeAddress(email, domains, userEmail));
  const toClient = recipients.some((email) => clientSide.has(email));

  if (fromOffice && !fromClient) return 'out';
  if (fromClient && !fromOffice) return 'in';
  if (fromOffice) return 'out';
  if (toOffice && !toClient) return 'in';
  if (toClient && !toOffice) return 'out';
  if (toOffice) return 'in';
  return from ? 'in' : 'out';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<img\b[^>]*\bsrc=["']data:[^"']*["'][^>]*>/gi, '')
    .trim();
}

function textToHtml(text: string): string {
  const escaped = escapeHtml(text).replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return `<div dir="auto">${escaped.replace(/\n/g, '<br>')}</div>`;
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/** Drop a dumped Outlook header block so the card shows the message. */
function cleanMessageText(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }
    if (
      /^(from|to|cc|bcc|subject|date|sent)\s*:/i.test(line) ||
      /exchangelabs|\/o=exchange|\/cn=recipients/i.test(line) ||
      /^imported from email file$/i.test(line)
    ) {
      index += 1;
      continue;
    }
    break;
  }
  return lines.slice(index).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function usableSubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed || trimmed === '(no subject)') return '';
  if (/^(from|to|cc|subject)\s*:/i.test(trimmed)) return '';
  if (/exchangelabs|\/o=exchange|\/cn=recipients/i.test(trimmed)) return '';
  return trimmed;
}

function formatAddress(person: ImportedEmailAddress): string {
  if (!person.email) return person.name;
  if (!person.name || person.name.toLowerCase() === person.email) return person.email;
  return `${person.name} <${person.email}>`;
}

export function manualEmailFieldsFromFile(
  parsed: ParsedEmailFile,
  context: ImportedEmailDirectionContext,
): ManualEmailFromFile {
  const sentAt = parsed.sentAt;
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${pad(sentAt.getDate())}.${pad(sentAt.getMonth() + 1)}.${String(sentAt.getFullYear()).slice(-2)}`;
  const time = `${pad(sentAt.getHours())}:${pad(sentAt.getMinutes())}`;
  const direction = directionFromEmailFile(parsed, context);
  const subject = usableSubject(parsed.subject);
  const plain = cleanMessageText(parsed.text || htmlToPlain(parsed.html || ''));
  const htmlPlain = cleanMessageText(htmlToPlain(parsed.html || ''));
  const htmlLooksLikeHeaders = /^(from|to)\s*:/i.test(htmlPlain) || /exchangelabs/i.test(htmlPlain.slice(0, 400));
  const body = !htmlLooksLikeHeaders && parsed.html
    ? sanitizeHtml(parsed.html)
    : textToHtml(plain);
  const content = `${subject ? `<div dir="auto"><strong>${escapeHtml(subject)}</strong></div>` : ''}${body || '<div></div>'}`;
  const toLine = [...parsed.to, ...parsed.cc]
    .map(formatAddress)
    .filter((line) => line && !/exchangelabs|\/o=exchange/i.test(line))
    .join(', ');
  const observation = '';

  return {
    date,
    time,
    rawDate: sentAt.toISOString(),
    sentAt,
    direction,
    subject,
    content,
    observation,
    fromEmail: parsed.from.email,
    fromName: parsed.from.name || parsed.from.email,
    toLine,
  };
}

/** Wall-clock date and time chosen in the import dialog. `date` is DD.MM.YYYY. */
export function manualEmailClockFromInputs(
  dateInput: string,
  timeInput: string,
): { date: string; time: string; rawDate: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput) || !/^\d{2}:\d{2}/.test(timeInput)) return null;
  const [year, month, day] = dateInput.split('-').map(Number);
  const [hours, minutes] = timeInput.split(':').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hours > 23 || minutes > 59) return null;
  const local = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (Number.isNaN(local.getTime())) return null;
  if (local.getFullYear() !== year || local.getMonth() !== month - 1 || local.getDate() !== day) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${pad(day)}.${pad(month)}.${year}`,
    time: `${pad(hours)}:${pad(minutes)}`,
    rawDate: local.toISOString(),
  };
}

export function isEmailImportFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.eml') || name.endsWith('.msg') || file.type === 'message/rfc822';
}
