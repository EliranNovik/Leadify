import {
  latestIncomingOnBusinessLine,
  whatsAppCustomerWindowState,
} from './whatsappBusinessLine';
import type { WhatsAppTemplate } from './whatsappTemplates';

export type WhatsAppCrmBroadcastMode = 'template' | 'message';

export type WhatsAppCrmBroadcastThread = {
  key: string;
  title: string;
  detail?: string;
  phone: string;
  leadId?: string | number | null;
  leadNumber?: string | null;
  contactId?: number | null;
  lineId: string;
  messages: Array<{
    direction?: string | null;
    sent_at?: string | null;
    business_phone_number_id?: string | null;
  }>;
};

export type WhatsAppCrmBroadcastRecipient = {
  key: string;
  title: string;
  phone: string;
  detail: string;
  leadId: string | number | null;
  leadNumber: string | null;
  contactId: number | null;
  windowOpen: boolean;
  windowLabel: string;
};

export type WhatsAppCrmBroadcastFailure = {
  key: string;
  title: string;
  phone: string;
  error: string;
};

export type WhatsAppCrmBroadcastResult = {
  sent: WhatsAppCrmBroadcastRecipient[];
  failed: WhatsAppCrmBroadcastFailure[];
};

export type WhatsAppCrmBroadcastSendFn = (payload: Record<string, unknown>) => Promise<{
  ok: boolean;
  result?: { error?: string; code?: string } | null;
}>;

export type WhatsAppCrmBroadcastGenerateParams = (
  paramCount: number,
  client: { id?: string | number | null; name?: string | null; lead_number?: string | null },
  contactId?: number | null,
) => Promise<Array<{ type: string; text: string }>>;

const PHONE_DIGITS = /\D/g;

export function broadcastPhoneDigits(phone: string | null | undefined): string {
  return String(phone || '').replace(PHONE_DIGITS, '');
}

export function broadcastRecipientFromThread(
  thread: WhatsAppCrmBroadcastThread,
  now = Date.now(),
): WhatsAppCrmBroadcastRecipient {
  const window = whatsAppCustomerWindowState(
    latestIncomingOnBusinessLine(thread.messages, thread.lineId)?.sent_at,
    now,
  );
  return {
    key: thread.key,
    title: thread.title || thread.phone || 'Unknown',
    phone: String(thread.phone || '').trim(),
    detail: thread.detail || '',
    leadId: thread.leadId ?? null,
    leadNumber: thread.leadNumber || null,
    contactId: thread.contactId ?? null,
    windowOpen: !window.locked,
    windowLabel: window.label,
  };
}

export function uniqueBroadcastRecipients(
  recipients: WhatsAppCrmBroadcastRecipient[],
): WhatsAppCrmBroadcastRecipient[] {
  const seen = new Set<string>();
  const out: WhatsAppCrmBroadcastRecipient[] = [];
  for (const recipient of recipients) {
    const digits = broadcastPhoneDigits(recipient.phone);
    if (!digits || seen.has(digits)) continue;
    seen.add(digits);
    out.push(recipient);
  }
  return out;
}

export function eligibleBroadcastRecipients(
  recipients: WhatsAppCrmBroadcastRecipient[],
  mode: WhatsAppCrmBroadcastMode,
): WhatsAppCrmBroadcastRecipient[] {
  return uniqueBroadcastRecipients(recipients).filter((recipient) => (
    mode === 'template' || recipient.windowOpen
  ));
}

export function filterBroadcastRecipients(
  recipients: WhatsAppCrmBroadcastRecipient[],
  query: string,
): WhatsAppCrmBroadcastRecipient[] {
  const needle = query.trim().toLowerCase();
  const digits = needle.replace(PHONE_DIGITS, '');
  if (!needle) return recipients;
  return recipients.filter((recipient) => {
    const text = `${recipient.title} ${recipient.detail} ${recipient.phone} ${recipient.leadNumber || ''}`.toLowerCase();
    if (text.includes(needle)) return true;
    if (!digits) return false;
    return broadcastPhoneDigits(`${recipient.phone} ${recipient.leadNumber || ''}`).includes(digits);
  });
}

export function validateWhatsAppCrmBroadcast(input: {
  mode: WhatsAppCrmBroadcastMode;
  selected: WhatsAppCrmBroadcastRecipient[];
  message?: string;
  template?: WhatsAppTemplate | null;
}): { ok: true } | { ok: false; error: string } {
  const unique = uniqueBroadcastRecipients(input.selected);
  if (unique.length === 0) {
    return { ok: false, error: 'Choose at least one contact.' };
  }
  if (input.mode === 'template') {
    if (!input.template) return { ok: false, error: 'Choose a WhatsApp template.' };
    if (input.template.active && input.template.active !== 't') {
      return { ok: false, error: 'That template is not approved yet.' };
    }
    return { ok: true };
  }
  if (!String(input.message || '').trim()) {
    return { ok: false, error: 'Write a message to send.' };
  }
  if (!unique.some((recipient) => recipient.windowOpen)) {
    return { ok: false, error: 'None of the selected contacts are inside the 24-hour window.' };
  }
  return { ok: true };
}

function fillTemplateContent(content: string, params: Array<{ text?: string }>): string {
  let filled = content || '';
  params.forEach((param, index) => {
    const value = String(param.text || '').trim();
    if (!value) return;
    filled = filled.replace(new RegExp(`\\{\\{${index + 1}\\}\\}`, 'g'), value);
  });
  return filled;
}

function templateClientForRecipient(recipient: WhatsAppCrmBroadcastRecipient) {
  return {
    id: recipient.leadId,
    name: recipient.title,
    lead_number: recipient.leadNumber,
  };
}

export async function buildWhatsAppCrmBroadcastPayload(input: {
  recipient: WhatsAppCrmBroadcastRecipient;
  mode: WhatsAppCrmBroadcastMode;
  message?: string;
  template?: WhatsAppTemplate | null;
  businessPhoneNumberId: string;
  senderName: string;
  generateParams?: WhatsAppCrmBroadcastGenerateParams;
}): Promise<Record<string, unknown>> {
  const payload: Record<string, unknown> = {
    leadId: input.recipient.leadId ?? null,
    phoneNumber: input.recipient.phone,
    sender_name: input.senderName || 'You',
    contactId: input.recipient.contactId || null,
    businessPhoneNumberId: input.businessPhoneNumberId,
  };

  if (input.mode !== 'template' || !input.template) {
    payload.message = String(input.message || '').trim();
    return payload;
  }

  payload.isTemplate = true;
  payload.templateId = Number(input.template.id);
  payload.templateName = input.template.name360;
  payload.templateLanguage = input.template.language || 'en_US';
  const paramCount = Number(input.template.params) || 0;
  if (paramCount <= 0) {
    payload.message = input.template.content || `TEMPLATE_MARKER:${input.template.title}`;
    return payload;
  }

  if (!input.generateParams) {
    throw new Error('Could not fill this template for this contact.');
  }
  const params = await input.generateParams(
    paramCount,
    templateClientForRecipient(input.recipient),
    input.recipient.contactId,
  );
  if (!params.length) {
    throw new Error('Could not fill this template for this contact.');
  }
  payload.templateParameters = params;
  payload.message = fillTemplateContent(input.template.content || '', params)
    || `TEMPLATE_MARKER:${input.template.title}`;
  return payload;
}

function sendErrorMessage(result?: { error?: string; code?: string } | null): string {
  if (result?.code === 'RE_ENGAGEMENT_REQUIRED') {
    return '24-hour window is closed';
  }
  return result?.error || 'Failed to send';
}

export async function sendWhatsAppCrmBroadcast(input: {
  mode: WhatsAppCrmBroadcastMode;
  selected: WhatsAppCrmBroadcastRecipient[];
  message?: string;
  template?: WhatsAppTemplate | null;
  businessPhoneNumberId: string;
  senderName: string;
  send: WhatsAppCrmBroadcastSendFn;
  generateParams?: WhatsAppCrmBroadcastGenerateParams;
  delayMs?: number;
  onProgress?: (done: number, total: number) => void;
}): Promise<WhatsAppCrmBroadcastResult> {
  const unique = uniqueBroadcastRecipients(input.selected);
  const sent: WhatsAppCrmBroadcastRecipient[] = [];
  const failed: WhatsAppCrmBroadcastFailure[] = [];
  const delayMs = input.delayMs ?? 180;

  for (let index = 0; index < unique.length; index += 1) {
    const recipient = unique[index];
    input.onProgress?.(index, unique.length);
    if (input.mode === 'message' && !recipient.windowOpen) {
      failed.push({
        key: recipient.key,
        title: recipient.title,
        phone: recipient.phone,
        error: '24-hour window is closed',
      });
      continue;
    }
    try {
      const payload = await buildWhatsAppCrmBroadcastPayload({
        recipient,
        mode: input.mode,
        message: input.message,
        template: input.template,
        businessPhoneNumberId: input.businessPhoneNumberId,
        senderName: input.senderName,
        generateParams: input.generateParams,
      });
      const { ok, result } = await input.send(payload);
      if (!ok) {
        failed.push({
          key: recipient.key,
          title: recipient.title,
          phone: recipient.phone,
          error: sendErrorMessage(result),
        });
      } else {
        sent.push(recipient);
      }
    } catch (error) {
      failed.push({
        key: recipient.key,
        title: recipient.title,
        phone: recipient.phone,
        error: error instanceof Error ? error.message : 'Failed to send',
      });
    }
    if (delayMs > 0 && index < unique.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  input.onProgress?.(unique.length, unique.length);
  return { sent, failed };
}
