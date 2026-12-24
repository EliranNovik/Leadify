export type PlaygroundDirection = 'in' | 'out';

export type PlaygroundMessage = {
  id: number;
  direction: PlaygroundDirection;
  message: string;
  sender_name?: string;
  sent_at: string;
  subject?: string;
  system?: boolean;
  attachments?: Array<{
    name: string;
    contentType?: string;
    contentBase64?: string;
  }>;
};

export type PlaygroundSession = {
  lifecycle?: string | null;
  classification_status?: string | null;
  category_id?: number | null;
  category_override_id?: number | null;
  inquiry_summary?: string | null;
  confirmed_facts?: unknown[];
  missing_information?: unknown[];
  language?: string | null;
  client_name?: string | null;
  desired_outcome?: string | null;
  jurisdiction?: string | null;
  partner_referral_sent_at?: string | null;
};

export function playgroundHasHebrew(text: string | null | undefined): boolean {
  return /[\u0590-\u05FF]/.test(String(text || ''));
}

export function splitWhatsAppFormattedText(text: string): Array<{ text: string; bold: boolean }> {
  const value = String(text || '');
  if (!value) return [];
  return value.split(/(\*[^*\n]+\*)/g).filter(Boolean).map((part) => {
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return { text: part.slice(1, -1), bold: true };
    }
    return { text: part, bold: false };
  });
}

export function playgroundReplyText(payload: {
  reply?: unknown;
  output?: { reply?: unknown } | null;
} | null | undefined): string {
  const direct = typeof payload?.reply === 'string' ? payload.reply.trim() : '';
  if (direct) return direct;
  const nested = typeof payload?.output?.reply === 'string' ? payload.output.reply.trim() : '';
  return nested;
}

export function playgroundReplyTexts(payload: {
  reply?: unknown;
  replies?: unknown;
  output?: { reply?: unknown } | null;
} | null | undefined): string[] {
  const listed = Array.isArray(payload?.replies)
    ? payload.replies.map((row) => String(row || '').trim()).filter(Boolean)
    : [];
  if (listed.length) return listed;
  const single = playgroundReplyText(payload);
  return single ? [single] : [];
}
