const dns = require('dns').promises;
const net = require('net');

const FETCH_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();

function isPrivateHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === 'metadata.google.internal') return true;
  return false;
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === '0.0.0.0') return true;
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('169.254.') || ip.startsWith('192.168.')) {
    return true;
  }
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (net.isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  }
  return false;
}

function attrFrom(html, property, attr = 'property') {
  const re = new RegExp(
    `<meta[^>]+${attr}=["']${property}["'][^>]*content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]*${attr}=["']${property}["']`,
    'i',
  );
  const match = html.match(re);
  return (match && (match[1] || match[2]) || '').trim() || null;
}

function decodeEntities(value) {
  if (!value) return value;
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function absoluteUrl(maybeRelative, base) {
  if (!maybeRelative) return null;
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return null;
  }
}

function parsePreview(html, pageUrl) {
  const titleTag = (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || null;
  const title =
    attrFrom(html, 'og:title') ||
    attrFrom(html, 'twitter:title') ||
    decodeEntities(titleTag);
  const description =
    attrFrom(html, 'og:description') ||
    attrFrom(html, 'twitter:description') ||
    attrFrom(html, 'description', 'name');
  const image = absoluteUrl(
    attrFrom(html, 'og:image') || attrFrom(html, 'twitter:image'),
    pageUrl,
  );
  const siteName = attrFrom(html, 'og:site_name');
  let host = '';
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    host = '';
  }
  return {
    url: pageUrl,
    host,
    title: decodeEntities(title),
    description: decodeEntities(description),
    image,
    siteName: decodeEntities(siteName),
  };
}

exports.getLinkPreview = async (req, res) => {
  const raw = String(req.query.url || '').trim();
  if (!raw) return res.status(400).json({ error: 'url is required' });

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return res.status(400).json({ error: 'Only http(s) URLs are allowed' });
  }
  if (isPrivateHostname(parsed.hostname)) {
    return res.status(400).json({ error: 'That host cannot be previewed' });
  }

  const cacheKey = parsed.toString();
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return res.json(cached.payload);
  }

  try {
    const lookup = await dns.lookup(parsed.hostname, { all: true });
    if (!lookup.length || lookup.some((row) => isPrivateIp(row.address))) {
      return res.status(400).json({ error: 'That host cannot be previewed' });
    }
  } catch {
    return res.status(400).json({ error: 'Could not resolve host' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RMQLinkPreview/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    const html = await response.text();
    const payload = parsePreview(html.slice(0, 250000), response.url || parsed.toString());
    cache.set(cacheKey, { at: Date.now(), payload });
    return res.json(payload);
  } catch (error) {
    return res.status(502).json({
      error: 'Could not load page preview',
      details: error && error.message ? error.message : String(error),
    });
  } finally {
    clearTimeout(timer);
  }
};
