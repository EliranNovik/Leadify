const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const BUCKET = process.env.WHATSAPP_MEDIA_BUCKET || 'whatsapp-media';
const GRAPH = 'https://graph.facebook.com/v19.0';
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
const UPLOADS = path.join(__dirname, '../../uploads');

function mimeFromName(name, fallback) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lower.endsWith('.txt')) return 'text/plain';
  const clean = String(fallback || '').split(';')[0].trim();
  return clean || 'application/octet-stream';
}

function findOnDisk(key) {
  if (!key || !fs.existsSync(UPLOADS)) return null;
  const exact = path.join(UPLOADS, key);
  if (fs.existsSync(exact) && fs.statSync(exact).isFile()) return exact;
  try {
    const match = fs.readdirSync(UPLOADS).find((file) => file === key || file.includes(String(key)));
    return match ? path.join(UPLOADS, match) : null;
  } catch {
    return null;
  }
}

async function loadFromBucket(key) {
  const { data, error } = await supabase.storage.from(BUCKET).download(key);
  if (error || !data) return null;
  const arrayBuffer = await data.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mime: data.type || '',
  };
}

async function loadFromGraph(mediaId) {
  const tokens = [ACCESS_TOKEN, process.env.WHATSAPP_TEST_ACCESS_TOKEN].filter(Boolean);
  if (!tokens.length || !/^\d+$/.test(String(mediaId || ''))) return null;
  for (const token of tokens) {
    const meta = await axios.get(`${GRAPH}/${mediaId}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 20000,
      validateStatus: () => true,
    });
    const url = meta.data?.url;
    if (!url || meta.status >= 400) continue;
    const file = await axios.get(url, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'arraybuffer',
      timeout: 30000,
    });
    return {
      buffer: Buffer.from(file.data),
      mime: file.headers['content-type'] || '',
    };
  }
  return null;
}

async function loadWhatsAppMedia(row) {
  const keys = [row?.media_url, row?.media_id, row?.media_filename]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  for (const key of keys) {
    const disk = findOnDisk(key);
    if (disk) {
      return { buffer: fs.readFileSync(disk), mime: mimeFromName(disk, row.media_mime_type) };
    }
    const stored = await loadFromBucket(key);
    if (stored?.buffer?.length) {
      return { buffer: stored.buffer, mime: mimeFromName(key, stored.mime || row.media_mime_type) };
    }
  }
  const graphId = [row?.media_id, row?.media_url].map((value) => String(value || '').trim()).find((key) => /^\d+$/.test(key));
  if (!graphId) return null;
  const remote = await loadFromGraph(graphId);
  if (!remote?.buffer?.length) return null;
  return { buffer: remote.buffer, mime: mimeFromName(row?.media_filename, remote.mime || row?.media_mime_type) };
}

module.exports = {
  mimeFromName,
  loadWhatsAppMedia,
};
