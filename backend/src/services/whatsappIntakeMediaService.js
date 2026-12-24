const axios = require('axios');
const supabase = require('../config/supabase');
const { loadWhatsAppMedia } = require('./whatsappMediaLoader');
const { transcribeAudio } = require('./aiTranscribeService');
const {
  isVoiceMessage,
  isImageMessage,
  isDocumentMessage,
  detectTextLanguage,
  clipText,
  extractPlainDocumentText,
  extractPdfText,
} = require('../lib/whatsappIntakeMedia');

const MAX_MEDIA_ITEMS = 6;
const MAX_MEDIA_BYTES = 12 * 1024 * 1024;
const VISION_PROMPT =
  'You are reading a client WhatsApp attachment for a law-office intake desk. Extract all readable text. Identify the document or image type. List names, dates, and facts that matter for intake. Do not give legal advice. If the file is unreadable, say so. Reply in the language of the document when it is clear.';

function openaiKey() {
  return (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
}

async function writeTranscript(row, transcript) {
  const text = String(transcript || '').trim();
  if (!text) return;
  let query = supabase.from('whatsapp_messages').update({ transcript: text });
  if (row.whatsapp_message_id) query = query.eq('whatsapp_message_id', row.whatsapp_message_id);
  else if (row.id) query = query.eq('id', row.id);
  else return;
  const { error } = await query;
  if (error && !/transcript/i.test(String(error.message || ''))) {
    console.warn('WhatsApp intake media transcript save failed:', error.message);
  }
}

async function transcribeVoiceRow(row) {
  const existing = String(row.transcript || '').trim();
  if (existing) {
    return { transcript: existing, language: detectTextLanguage(existing) };
  }
  const media = await loadWhatsAppMedia(row);
  if (!media?.buffer || media.buffer.length < 200) {
    return { transcript: '', language: null };
  }
  const result = await transcribeAudio({
    audioBase64: media.buffer.toString('base64'),
    mimeType: media.mime || row.media_mime_type,
    prompt: 'Citizenship and immigration conversation. The speaker may use Hebrew or English. Transcribe the words that were spoken.',
  });
  const transcript = String(result.transcript || '').trim();
  const language = result.language || detectTextLanguage(transcript);
  if (transcript) await writeTranscript(row, transcript);
  return { transcript, language };
}

async function analyzeImageBuffer(buffer, mime, model) {
  const apiKey = openaiKey();
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set on the backend');
  const dataUrl = `data:${mime || 'image/jpeg'};base64,${buffer.toString('base64')}`;
  const models = [model, 'gpt-4o'].filter(Boolean);
  let lastError = 'Image analysis failed';
  for (const candidate of [...new Set(models)]) {
    const response = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: candidate,
        max_completion_tokens: 700,
        messages: [
          { role: 'system', content: VISION_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Read this client attachment and extract the useful intake facts.' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      },
      { headers: { Authorization: `Bearer ${apiKey}` }, timeout: 45000, validateStatus: () => true },
    );
    if (response.status >= 200 && response.status < 300) {
      return clipText(response.data?.choices?.[0]?.message?.content || '');
    }
    lastError = response.data?.error?.message || lastError;
  }
  throw new Error(lastError);
}

async function analyzePdfWithVision(buffer, model) {
  const extracted = await extractPdfText(buffer);
  try {
    if (extracted.text && extracted.text.replace(/\s/g, '').length >= 40) {
      return extracted.text;
    }
    const pages = [];
    try {
      const shots = await extracted.parser.getScreenshot({ first: 3, imageDataUrl: true, scale: 1.2 });
      for (const page of shots?.pages || []) {
        const dataUrl = page.dataUrl || (page.data ? `data:image/png;base64,${Buffer.from(page.data).toString('base64')}` : '');
        if (!dataUrl) continue;
        const base64 = dataUrl.split(',')[1];
        if (!base64) continue;
        pages.push(await analyzeImageBuffer(Buffer.from(base64, 'base64'), 'image/png', model));
      }
    } catch (error) {
      console.warn('WhatsApp intake PDF page reading failed:', error.message || error);
    }
    return clipText([extracted.text, ...pages].filter(Boolean).join('\n\n'));
  } finally {
    await extracted.parser.destroy().catch(() => {});
  }
}

async function analyzeMediaRow(row, model) {
  const existing = String(row.transcript || '').trim();
  if (existing && !isVoiceMessage(row)) {
    return { analysis: existing, language: detectTextLanguage(existing) };
  }
  const media = await loadWhatsAppMedia(row);
  if (!media?.buffer?.length) {
    return { analysis: '', language: null };
  }
  if (media.buffer.length > MAX_MEDIA_BYTES) {
    return { analysis: 'The file is too large to read automatically.', language: null };
  }

  let analysis = '';
  if (isImageMessage(row) || String(media.mime || '').startsWith('image/')) {
    analysis = await analyzeImageBuffer(media.buffer, media.mime || row.media_mime_type, model);
  } else if (isDocumentMessage(row)) {
    const mime = String(media.mime || row.media_mime_type || '').toLowerCase();
    const name = String(row.media_filename || row.message || '').toLowerCase();
    if (mime.includes('pdf') || name.endsWith('.pdf')) {
      analysis = await analyzePdfWithVision(media.buffer, model);
    } else {
      analysis = await extractPlainDocumentText(media.buffer, {
        ...row,
        media_mime_type: media.mime || row.media_mime_type,
      });
      if (!analysis && String(media.mime || '').startsWith('image/')) {
        analysis = await analyzeImageBuffer(media.buffer, media.mime, model);
      }
    }
  }

  analysis = clipText(analysis);
  if (analysis) await writeTranscript(row, analysis);
  return { analysis, language: detectTextLanguage(analysis) };
}

async function prepareIntakeMediaMessages(messages, { model } = {}) {
  const prepared = (messages || []).map((row) => ({ ...row }));
  const inboundMedia = prepared
    .filter((row) => String(row.direction || '') === 'in' && (isVoiceMessage(row) || isImageMessage(row) || isDocumentMessage(row)))
    .slice(-MAX_MEDIA_ITEMS);

  for (const row of inboundMedia) {
    try {
      if (isVoiceMessage(row)) {
        const voice = await transcribeVoiceRow(row);
        row.transcript = voice.transcript || row.transcript || '';
        row.detectedLanguage = voice.language;
        continue;
      }
      const media = await analyzeMediaRow(row, model);
      row.mediaAnalysis = media.analysis || '';
      row.transcript = row.transcript || media.analysis || '';
      row.detectedLanguage = media.language;
    } catch (error) {
      console.warn('WhatsApp intake media prepare failed:', error.message || error);
      row.mediaAnalysis = row.mediaAnalysis || '';
    }
  }

  return prepared;
}

function detectedLanguageFromMessages(messages) {
  for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
    const row = messages[index];
    if (String(row?.direction || '') !== 'in') continue;
    if (row.detectedLanguage) return row.detectedLanguage;
    const language = detectTextLanguage(row.transcript || row.mediaAnalysis || row.caption || row.message);
    if (language) return language;
  }
  return null;
}

module.exports = {
  prepareIntakeMediaMessages,
  detectedLanguageFromMessages,
  transcribeVoiceRow,
  analyzeMediaRow,
  analyzeImageBuffer,
  analyzePdfWithVision,
};
