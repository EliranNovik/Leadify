type CachedMessage = {
  id?: string | number | null;
  message_id?: string | number | null;
  db_id?: string | number | null;
  body_html?: string | null;
  body_preview?: string | null;
  attachments?: unknown[];
  fullBodyLoaded?: boolean;
  bodyLoadFailed?: boolean;
};

type CachedEmailBody = {
  html: string;
  preview: string;
  attachments?: unknown[];
  fullBodyLoaded: boolean;
  bodyLoadFailed?: boolean;
};

type CacheEntry = {
  ts: number;
  data: CachedEmailBody;
};

const TTL_MS = 30 * 60 * 1000;
const memory = new Map<string, CacheEntry>();

function storageKey(key: string) {
  return `email-body-cache:v1:${key}`;
}

function keysForMessage(message: {
  id?: string | number | null;
  message_id?: string | number | null;
  db_id?: string | number | null;
}): string[] {
  return [message.db_id, message.message_id, message.id]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
}

function readEntry(key: string): CachedEmailBody | null {
  const mem = memory.get(key);
  if (mem && Date.now() - mem.ts < TTL_MS) return mem.data;
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(storageKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry;
    if (!parsed?.ts || Date.now() - parsed.ts > TTL_MS || !parsed.data) return null;
    memory.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

export function readCachedEmailBody(message: {
  id?: string | number | null;
  message_id?: string | number | null;
  db_id?: string | number | null;
}): CachedEmailBody | null {
  for (const key of keysForMessage(message)) {
    const cached = readEntry(key);
    if (cached) return cached;
  }
  return null;
}

export function rememberEmailBody(
  message: {
    id?: string | number | null;
    message_id?: string | number | null;
    db_id?: string | number | null;
  },
  body: CachedEmailBody,
): void {
  const entry: CacheEntry = { ts: Date.now(), data: body };
  for (const key of keysForMessage(message)) {
    memory.set(key, entry);
    if (typeof sessionStorage === 'undefined') continue;
    try {
      sessionStorage.setItem(storageKey(key), JSON.stringify(entry));
    } catch {
      /* large HTML can exceed session storage; memory cache still covers this tab */
    }
  }
}

export function applyCachedEmailBody<T extends CachedMessage>(message: T): T {
  if (message.fullBodyLoaded) return message;
  const cached = readCachedEmailBody(message);
  if (!cached?.fullBodyLoaded || !String(cached.html || '').trim()) return message;
  return {
    ...message,
    body_html: cached.html,
    body_preview: cached.preview || message.body_preview,
    fullBodyLoaded: true,
    bodyLoadFailed: false,
    attachments:
      cached.attachments && cached.attachments.length > 0
        ? (cached.attachments as T['attachments'])
        : message.attachments,
  };
}
