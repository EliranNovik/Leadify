import { buildApiUrl } from './api';

type Pending = {
  ids: number[];
  waiters: Array<(rows: Array<{ id: number; transcript: string }>) => void>;
};

let queued: Pending | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

async function postIds(ids: number[]): Promise<Array<{ id: number; transcript: string }>> {
  const unique = [...new Set(ids)];
  const saved: Array<{ id: number; transcript: string }> = [];
  for (let index = 0; index < unique.length; index += 4) {
    const response = await fetch(buildApiUrl('/api/whatsapp/transcribe-voice'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: unique.slice(index, index + 4) }),
    });
    if (!response.ok) continue;
    const body = (await response.json()) as { transcripts?: Array<{ id: number; transcript: string }> };
    if (Array.isArray(body.transcripts)) saved.push(...body.transcripts);
  }
  return saved;
}

function flush() {
  const batch = queued;
  queued = null;
  timer = null;
  if (!batch) return;
  const ids = [...new Set(batch.ids)].slice(0, 4);
  postIds(ids)
    .then((rows) => batch.waiters.forEach((resolve) => resolve(rows)))
    .catch(() => batch.waiters.forEach((resolve) => resolve([])));
}

/** Ask the backend to transcribe these voice rows and save the text on the message. */
export function requestWhatsAppVoiceTranscripts(ids: number[]): Promise<Array<{ id: number; transcript: string }>> {
  const clean = ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0);
  if (!clean.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    if (!queued) queued = { ids: [], waiters: [] };
    queued.ids.push(...clean);
    queued.waiters.push(resolve);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 350);
  });
}
