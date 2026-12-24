import { supabase } from './supabase';
import { buildApiUrl } from './api';
import type { InteractionTranslateTarget } from './interactionLanguage';

async function authHeaders(): Promise<HeadersInit> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function translateInteractionText(
  text: string,
  target: InteractionTranslateTarget,
): Promise<string> {
  const response = await fetch(buildApiUrl('/api/interactions/translate'), {
    method: 'POST',
    cache: 'no-store',
    headers: await authHeaders(),
    body: JSON.stringify({ text, target }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json.success === false) {
    throw new Error(json.error || `Translation failed (${response.status})`);
  }
  return String(json.translation || '').trim();
}
