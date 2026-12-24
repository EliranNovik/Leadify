const ENGLISH_MARKERS =
  /\b(the|and|you|your|please|thank|thanks|hello|meeting|office|would|could|have|this|that|with|from|for)\b/gi;

export type InteractionTranslateTarget = 'en' | 'he';

export function plainInteractionText(value: string | null | undefined): string {
  return String(value || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function interactionNeedsEnglishTranslation(value: string | null | undefined): boolean {
  const text = plainInteractionText(value);
  if (text.length < 2) return false;

  const hebrew = (text.match(/[\u0590-\u05FF]/g) || []).length;
  const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) || []).length;
  if (hebrew + arabic + cyrillic >= 2) return true;

  const latin = (text.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
  if (latin < 8) return false;

  const englishHits = (text.match(ENGLISH_MARKERS) || []).length;
  const accented = (text.match(/[À-ÿ]/g) || []).length;
  if (accented >= 2 && englishHits < 2) return true;
  if (englishHits >= 2) return false;
  return latin >= 24 && englishHits === 0;
}

export function interactionLooksHebrew(value: string | null | undefined): boolean {
  const text = plainInteractionText(value);
  const hebrew = (text.match(/[\u0590-\u05FF]/g) || []).length;
  const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return hebrew >= 4 && hebrew >= arabic && hebrew >= latin;
}

export function interactionLooksEnglish(value: string | null | undefined): boolean {
  const text = plainInteractionText(value);
  if (text.length < 2) return false;
  return !interactionNeedsEnglishTranslation(text) && !interactionLooksHebrew(text);
}

export function interactionCanTranslate(value: string | null | undefined): boolean {
  const text = plainInteractionText(value);
  if (text.length < 2) return false;
  return !interactionLooksEnglish(text) && !interactionLooksHebrew(text);
}

export function interactionTranslateCacheKey(
  kind: string,
  id: string,
  text: string,
  target: InteractionTranslateTarget = 'en',
): string {
  return `interaction-${target}:${kind}:${id}:${text.length}:${text.slice(0, 80)}`;
}
