const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');
const { transcribeAudio } = require('./aiTranscribeService');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const BUCKET = process.env.WHATSAPP_MEDIA_BUCKET || 'whatsapp-media';
const GRAPH = 'https://graph.facebook.com/v19.0';
const ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
const UPLOADS = path.join(__dirname, '../../uploads');
const PROMPT =
  'Citizenship and immigration conversation. The speaker may use Hebrew or English. Transcribe the words that were spoken.';

let columnMissing = false;
const inflight = new Map();

function mimeFromName(name, fallback) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.webm')) return 'audio/webm';
  const clean = String(fallback || '').split(';')[0].trim();
  return clean || 'audio/ogg';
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
  return Buffer.from(arrayBuffer);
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

async function loadAudio(row) {
  const keys = [row.media_url, row.media_id].map((value) => String(value || '').trim()).filter(Boolean);
  for (const key of keys) {
    const disk = findOnDisk(key);
    if (disk) {
      return { buffer: fs.readFileSync(disk), mime: mimeFromName(disk, row.media_mime_type) };
    }
    const stored = await loadFromBucket(key);
    if (stored?.length) {
      return { buffer: stored, mime: mimeFromName(key, row.media_mime_type) };
    }
  }
  const graphId = keys.find((key) => /^\d+$/.test(key));
  if (!graphId) return null;
  const remote = await loadFromGraph(graphId);
  if (!remote?.buffer?.length) return null;
  return { buffer: remote.buffer, mime: mimeFromName('', remote.mime || row.media_mime_type) };
}

async function writeTranscript(row, transcript) {
  let query = supabase.from('whatsapp_messages').update({ transcript });
  if (row.whatsapp_message_id) query = query.eq('whatsapp_message_id', row.whatsapp_message_id);
  else if (row.media_id) query = query.eq('media_id', row.media_id);
  else query = query.eq('id', row.id);
  const { error } = await query;
  if (!error) return;
  const missing = /transcript/i.test(String(error.message || '')) && /column|schema cache/i.test(String(error.message || ''));
  if (missing) {
    columnMissing = true;
    const err = new Error('whatsapp_messages.transcript is missing. Run sql/2026-12-16_whatsapp_voice_transcript.sql');
    err.code = 'NO_TRANSCRIPT_COLUMN';
    throw err;
  }
  throw error;
}

async function transcribeRow(row) {
  if (columnMissing) return '';
  const existing = String(row.transcript || '').trim();
  if (existing) return existing;
  const audio = await loadAudio(row);
  if (!audio || audio.buffer.length < 200) return '';
  const { transcript } = await transcribeAudio({
    audioBase64: audio.buffer.toString('base64'),
    mimeType: audio.mime,
    prompt: PROMPT,
  });
  const text = String(transcript || '').trim();
  if (!text) return '';
  await writeTranscript(row, text);
  return text;
}

async function transcribeVoiceMessagesById(ids) {
  const unique = [...new Set((ids || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))].slice(0, 4);
  if (!unique.length || columnMissing) return [];

  const { data, error } = await supabase
    .from('whatsapp_messages')
    .select('id, message_type, voice_note, media_url, media_id, media_mime_type, transcript, whatsapp_message_id')
    .in('id', unique);
  if (error) {
    if (/transcript/i.test(String(error.message || ''))) {
      columnMissing = true;
      return [];
    }
    throw error;
  }

  const results = [];
  const done = new Map();
  for (const row of data || []) {
    const voice = row.message_type === 'audio' || row.voice_note === true;
    if (!voice) continue;
    const key = String(row.whatsapp_message_id || row.media_id || row.media_url || row.id);
    if (done.has(key)) {
      const transcript = done.get(key);
      if (transcript) results.push({ id: row.id, transcript });
      continue;
    }
    if (!inflight.has(key)) {
      inflight.set(
        key,
        transcribeRow(row)
          .catch((err) => {
            console.warn('WhatsApp voice transcript failed:', err.message || err);
            return '';
          })
          .finally(() => inflight.delete(key)),
      );
    }
    const transcript = await inflight.get(key);
    done.set(key, transcript || '');
    if (transcript) results.push({ id: row.id, transcript });
  }
  return results;
}

function scheduleVoiceTranscripts(rows) {
  const ids = (rows || [])
    .filter((row) => row && (row.message_type === 'audio' || row.voice_note) && !String(row.transcript || '').trim())
    .map((row) => row.id)
    .filter(Boolean);
  if (!ids.length) return;
  setImmediate(() => {
    transcribeVoiceMessagesById(ids).catch((err) => {
      console.warn('WhatsApp voice transcript schedule failed:', err.message || err);
    });
  });
}

module.exports = {
  transcribeVoiceMessagesById,
  scheduleVoiceTranscripts,
};
