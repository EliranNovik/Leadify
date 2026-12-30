const ROOT_SPACES = [
  { key: 'clients', label: 'Clients' },
  { key: 'office', label: 'Office' },
  { key: 'personal', label: 'My space' },
  { key: 'meetings', label: 'Meetings' },
];

const WINDOWS_UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

function addLeadNumberVariants(keys, raw) {
  const value = String(raw || '').trim();
  if (!value) return;
  keys.add(value);
  const stripped = value.replace(/^[LC]/i, '');
  if (stripped) {
    keys.add(stripped);
    keys.add(`L${stripped}`);
    keys.add(`C${stripped}`);
  }
}

function expandLeadCaseDocumentLeadNumbers(...raws) {
  const keys = new Set();
  for (const raw of raws) {
    const value = String(raw || '').trim();
    if (!value) continue;
    const slashForm = value.replace(/(\d)-(\d)/g, '$1/$2');
    const hyphenForm = value.replace(/(\d)\/(\d)/g, '$1-$2');
    for (const form of new Set([value, slashForm, hyphenForm])) {
      addLeadNumberVariants(keys, form);
      const stripped = form.replace(/^[LC]/i, '');
      if (/\/1$/.test(stripped)) {
        addLeadNumberVariants(keys, stripped.replace(/\/1$/, ''));
      } else if (stripped && !stripped.includes('/')) {
        addLeadNumberVariants(keys, `${stripped}/1`);
      }
    }
  }
  return [...keys];
}

function safeSegment(name) {
  const cleaned = String(name || '')
    .replace(WINDOWS_UNSAFE, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'untitled';
}

function encodeLeadNumberForSegment(leadNumber) {
  return safeSegment(String(leadNumber || '').replace(/\//g, '-'));
}

function decodeLeadNumberFromSegment(segment) {
  const value = String(segment || '').trim();
  if (!value) return value;
  return value.replace(/-/g, (match, offset, whole) => {
    const before = whole.slice(0, offset);
    const after = whole.slice(offset + 1);
    if (/\d$/.test(before) && /^\d/.test(after)) return '/';
    return match;
  });
}

function looksLikeLeadNumber(value) {
  return /^(?:[LC])?\d+(?:[/-]\d+)*$/i.test(String(value || '').trim());
}

function clientFolderLabel(clientName, leadNumber) {
  const encodedLead = encodeLeadNumberForSegment(leadNumber);
  const name = safeSegment(String(clientName || '').replace(/[()]/g, ''));
  if (!name || name === encodedLead || name === 'untitled') return encodedLead;
  return `${encodedLead} (${name})`;
}

function parseClientFolderLabel(label) {
  const value = String(label || '').trim();
  const match = value.match(/^(.*) \(([^)]+)\)\s*$/);
  if (!match) {
    return {
      name: value,
      leadNumber: looksLikeLeadNumber(value) ? decodeLeadNumberFromSegment(value) : null,
    };
  }
  const left = match[1].trim();
  const right = match[2].trim();
  if (looksLikeLeadNumber(left)) {
    return { name: right, leadNumber: decodeLeadNumberFromSegment(left) };
  }
  if (looksLikeLeadNumber(right)) {
    return { name: left, leadNumber: decodeLeadNumberFromSegment(right) };
  }
  return { name: value, leadNumber: null };
}

function splitDavPath(pathname) {
  const raw = String(pathname || '').replace(/\\/g, '/');
  const trimmed = raw.replace(/^\/dav(?=\/|$)/i, '');
  return trimmed.split('/').map((part) => decodeURIComponent(part)).filter(Boolean);
}

function joinDavPath(segments, prefix = '/dav') {
  const rest = (segments || []).map((seg) => encodeURIComponent(seg)).join('/');
  return rest ? `${prefix}/${rest}` : `${prefix}/`;
}

function spaceFromSegment(segment) {
  const value = String(segment || '').trim().toLowerCase();
  if (value === 'clients') return 'clients';
  if (value === 'office') return 'office';
  if (value === 'my space' || value === 'my-space' || value === 'myspace') return 'personal';
  if (value === 'meetings') return 'meetings';
  return null;
}

function parseDestinationPath(destinationHeader, hostPrefix = '/dav') {
  const raw = String(destinationHeader || '').trim();
  if (!raw) return [];
  try {
    if (/^https?:\/\//i.test(raw)) {
      const url = new URL(raw);
      return splitDavPath(url.pathname);
    }
  } catch {
    /* fall through */
  }
  const path = raw.replace(/^https?:\/\/[^/]+/i, '');
  if (path.startsWith(hostPrefix)) return splitDavPath(path);
  return splitDavPath(path);
}

function sameCaseMove(sourceLead, destLead) {
  if (!sourceLead || !destLead) return false;
  const sourceKeys = new Set(expandLeadCaseDocumentLeadNumbers(sourceLead).map((k) => k.toLowerCase()));
  return expandLeadCaseDocumentLeadNumbers(destLead).some((k) => sourceKeys.has(k.toLowerCase()));
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

module.exports = {
  ROOT_SPACES,
  clientFolderLabel,
  decodeLeadNumberFromSegment,
  encodeLeadNumberForSegment,
  expandLeadCaseDocumentLeadNumbers,
  joinDavPath,
  looksLikeLeadNumber,
  parseClientFolderLabel,
  parseDestinationPath,
  safeSegment,
  sameCaseMove,
  spaceFromSegment,
  splitDavPath,
  xmlEscape,
};
