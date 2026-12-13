export type LinkPreviewPayload = {
  url: string;
  host: string | null;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function firstHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function urlFromUnknown(value: unknown, depth = 0): string | null {
  if (depth > 4) return null;
  const direct = firstHttpUrl(value);
  if (direct) return direct;
  const record = asRecord(value);
  if (!record) return null;
  const keys = ['lpurl', 'url', 'ref_url', 'source_url', 'landing_url', 'page_url', 'referrer'];
  for (const key of keys) {
    const found = urlFromUnknown(record[key], depth + 1);
    if (found) return found;
  }
  const nestedBody = urlFromUnknown(record.body, depth + 1);
  if (nestedBody) return nestedBody;
  const nestedQuery = urlFromUnknown(record.query, depth + 1);
  if (nestedQuery) return nestedQuery;
  return null;
}

export function leadInboundRequestBody(lead: Record<string, unknown> | null | undefined): unknown {
  if (!lead) return null;
  if (lead.inbound_request_body != null) return lead.inbound_request_body;
  if (lead.utm_params != null) return lead.utm_params;
  return null;
}

export function leadSourcePageUrl(lead: Record<string, unknown> | null | undefined): string | null {
  if (!lead) return null;
  const fromColumn = firstHttpUrl(lead.source_url);
  if (fromColumn) return fromColumn;
  const fromInbound = urlFromUnknown(lead.inbound_request_body);
  if (fromInbound) return fromInbound;
  const fromUtm = urlFromUnknown(lead.utm_params);
  if (fromUtm) return fromUtm;
  const fromSource = firstHttpUrl(lead.source);
  if (fromSource) return fromSource;
  if (typeof lead.facts === 'string') {
    const match = lead.facts.match(/https?:\/\/[^\s\n]+/i);
    if (match) return match[0].replace(/[),.;]+$/, '');
  }
  return null;
}

export function formatInboundRequestJson(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export type InboundRequestSectionId = 'contact' | 'campaign' | 'page' | 'details' | 'request';

export type InboundRequestField = {
  label: string;
  value: string;
  href: string | null;
};

export type InboundRequestSection = {
  id: InboundRequestSectionId;
  title: string;
  fields: InboundRequestField[];
};

const SECTION_TITLES: Record<InboundRequestSectionId, string> = {
  contact: 'Contact',
  campaign: 'Campaign',
  page: 'Landing page',
  details: 'More details',
  request: 'How it arrived',
};

const SECTION_ORDER: InboundRequestSectionId[] = ['contact', 'campaign', 'page', 'details', 'request'];

const KNOWN_LABELS: Record<string, string> = {
  full_name: 'Name',
  first_name: 'First name',
  last_name: 'Last name',
  phone_number: 'Phone',
  mobile: 'Mobile',
  source_code: 'Source code',
  source_url: 'Landing page',
  lpurl: 'Landing page',
  landing_url: 'Landing page',
  page_url: 'Page',
  ref_url: 'Referrer',
  campaignid: 'Campaign ID',
  campaign_id: 'Campaign ID',
  campaign_name: 'Campaign',
  adgroupid: 'Ad group ID',
  ad_id: 'Ad ID',
  ad_name: 'Ad',
  adset_id: 'Ad set ID',
  adset_name: 'Ad set',
  form_id: 'Form ID',
  form_name: 'Form',
  page_id: 'Page ID',
  page_name: 'Page',
  leadgen_id: 'Facebook lead ID',
  matchtype: 'Match type',
  targetid: 'Target ID',
  utm_source: 'UTM source',
  utm_medium: 'UTM medium',
  utm_campaign: 'UTM campaign',
  utm_term: 'UTM term',
  utm_content: 'UTM content',
  gclid: 'Google click ID',
  fbclid: 'Facebook click ID',
  gbraid: 'Google braid',
  wbraid: 'Google web braid',
  received_at: 'Received',
  created_at: 'Created',
  created_time: 'Created',
  facebook_created_at: 'Facebook created',
  arrived_via: 'Arrived via',
  additional_info: 'Additional info',
};

const CONTACT_KEYS = new Set([
  'name', 'full_name', 'first_name', 'last_name', 'email', 'phone', 'phone_number', 'mobile',
  'language', 'country', 'topic', 'facts', 'message', 'about', 'additional_info',
]);

const CAMPAIGN_KEYS = new Set([
  'source', 'source_code', 'campaignid', 'campaign_id', 'campaign_name', 'adgroupid', 'ad_id',
  'ad_name', 'adset_id', 'adset_name', 'keyword', 'matchtype', 'device', 'target', 'targetid',
  'subid', 'gclid', 'fbclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign',
  'utm_term', 'utm_content', 'leadgen_id', 'form_id', 'form_name', 'page_id', 'page_name',
  'arrived_via', 'platform', 'is_organic',
]);

const PAGE_KEYS = new Set([
  'lpurl', 'url', 'source_url', 'landing_url', 'page_url', 'ref_url', 'referrer',
]);

const REQUEST_KEYS = new Set([
  'received_at', 'method', 'path', 'created_at', 'created_time', 'facebook_created_at',
]);

function sectionForKey(key: string): InboundRequestSectionId {
  const normalized = key.toLowerCase();
  if (CONTACT_KEYS.has(normalized)) return 'contact';
  if (CAMPAIGN_KEYS.has(normalized)) return 'campaign';
  if (PAGE_KEYS.has(normalized)) return 'page';
  if (REQUEST_KEYS.has(normalized)) return 'request';
  return 'details';
}

function humanizeKey(key: string): string {
  const known = KNOWN_LABELS[key.toLowerCase()];
  if (known) return known;
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) return key;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isEmptyValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.every(isEmptyValue);
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).every(isEmptyValue);
  return false;
}

function looksLikeFieldData(value: unknown[]): boolean {
  return value.length > 0 && value.every((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    return 'name' in (item as Record<string, unknown>);
  });
}

function decodeDisplayText(value: string): string {
  if (!/%[0-9A-Fa-f]{2}/.test(value)) return value;
  const source = /^https?:\/\//i.test(value) ? value : value.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(source);
  } catch {
    return value;
  }
}

function formatDisplayValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const text = decodeDisplayText(String(value).trim());
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})/.test(text)) {
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    }
  }
  return text;
}

function httpHref(value: string): string | null {
  return /^https?:\/\//i.test(value) ? value : null;
}

function walkInbound(
  value: unknown,
  keyHint: string | null,
  fields: Array<InboundRequestField & { section: InboundRequestSectionId }>,
  seen: Set<string>,
  depth: number,
) {
  if (isEmptyValue(value) || depth > 6) return;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
      || (trimmed.startsWith('[') && trimmed.endsWith(']'))
    ) {
      try {
        walkInbound(JSON.parse(trimmed), keyHint, fields, seen, depth + 1);
        return;
      } catch {
        // Plain text that happens to start with a brace.
      }
    }
    if (keyHint) pushInboundField(fields, seen, keyHint, trimmed);
    return;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    if (keyHint) pushInboundField(fields, seen, keyHint, value);
    return;
  }

  if (Array.isArray(value)) {
    if (looksLikeFieldData(value)) {
      for (const item of value) {
        const row = item as { name?: unknown; values?: unknown };
        const name = row.name == null ? '' : String(row.name).trim();
        if (!name) continue;
        const raw = Array.isArray(row.values)
          ? row.values.filter((entry) => !isEmptyValue(entry)).join(', ')
          : row.values;
        walkInbound(raw, name, fields, seen, depth + 1);
      }
      return;
    }
    const primitives = value.filter((entry) => entry == null || ['string', 'number', 'boolean'].includes(typeof entry));
    if (primitives.length === value.length && keyHint) {
      const joined = value.filter((entry) => !isEmptyValue(entry)).map((entry) => formatDisplayValue(entry)).join(', ');
      if (joined) pushInboundField(fields, seen, keyHint, joined);
      return;
    }
    value.forEach((item, index) => {
      walkInbound(item, keyHint ? `${keyHint} ${index + 1}` : `Item ${index + 1}`, fields, seen, depth + 1);
    });
    return;
  }

  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      walkInbound(child, key, fields, seen, depth + 1);
    }
  }
}

function pushInboundField(
  fields: Array<InboundRequestField & { section: InboundRequestSectionId }>,
  seen: Set<string>,
  key: string,
  raw: unknown,
) {
  const original = typeof raw === 'string' ? raw.trim() : '';
  const value = typeof raw === 'string' ? formatDisplayValue(original) : formatDisplayValue(raw);
  if (!value) return;
  const label = humanizeKey(key);
  const signature = `${label}\0${value}`;
  if (seen.has(signature)) return;
  seen.add(signature);
  fields.push({
    label,
    value,
    href: httpHref(original) || httpHref(value),
    section: sectionForKey(key),
  });
}

/** Every non-empty field from the saved request, grouped for the marketing tab. */
export function inboundRequestSections(value: unknown): InboundRequestSection[] {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = { value: parsed };
    }
  }
  const fields: Array<InboundRequestField & { section: InboundRequestSectionId }> = [];
  walkInbound(parsed, null, fields, new Set(), 0);
  return SECTION_ORDER.flatMap((id) => {
    const sectionFields = fields.filter((field) => field.section === id);
    if (sectionFields.length === 0) return [];
    return [{
      id,
      title: SECTION_TITLES[id],
      fields: sectionFields.map(({ label, value, href }) => ({ label, value, href })),
    }];
  });
}
