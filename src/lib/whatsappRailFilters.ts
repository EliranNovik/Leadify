import { hasPassedSignedAgreementStage } from './stageUtils';

export type WhatsAppRailClient = {
  handler?: string | null;
  case_handler_id?: number | string | null;
  stage?: string | number | null;
  next_followup?: string | null;
  lastIncomingAt?: string | null;
  lastMessageAt?: string | null;
  lastMessageDirection?: 'in' | 'out' | null;
};

const UNASSIGNED_HANDLER_VALUES = new Set(['', '---', '--', 'not assigned', 'not_assigned']);

export function whatsAppHandlerIsAssigned(client: WhatsAppRailClient): boolean {
  const handlerId = client.case_handler_id;
  if (handlerId != null && String(handlerId).trim() !== '' && String(handlerId).trim() !== '0') {
    return true;
  }
  const handler = String(client.handler ?? '').trim().toLowerCase();
  return handler.length > 0 && !UNASSIGNED_HANDLER_VALUES.has(handler);
}

/** Signed agreement (stage 60) or later; dropped spam (91) is not treated as signed. */
export function whatsAppClientIsSigned(client: WhatsAppRailClient): boolean {
  return hasPassedSignedAgreementStage(client.stage);
}

export function whatsAppClientIsUnsignedPotential(client: WhatsAppRailClient): boolean {
  return !hasPassedSignedAgreementStage(client.stage);
}

/** Handler missing on a lead that has already signed — post stage 60 only. */
export function whatsAppClientIsUnassigned(client: WhatsAppRailClient): boolean {
  return whatsAppClientIsSigned(client) && !whatsAppHandlerIsAssigned(client);
}

export function whatsAppFollowUpIsDue(
  nextFollowup: string | null | undefined,
  now: Date = new Date(),
): boolean {
  const raw = String(nextFollowup ?? '').trim();
  if (!raw) return false;
  const due = new Date(raw);
  if (Number.isNaN(due.getTime())) return false;
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  return due.getTime() <= endOfToday.getTime();
}

export function whatsAppLastIncomingAt(client: WhatsAppRailClient): string | undefined {
  if (client.lastIncomingAt) return client.lastIncomingAt;
  if (client.lastMessageDirection === 'in' && client.lastMessageAt) return client.lastMessageAt;
  return undefined;
}

/** True when the company-line reply window is still open and closes within `closingWithinHours`. */
export function whatsAppWindowIsClosing(
  lastIncomingAt: string | null | undefined,
  now: Date = new Date(),
  closingWithinHours = 4,
): boolean {
  if (!lastIncomingAt) return false;
  const incomingMs = new Date(lastIncomingAt).getTime();
  if (Number.isNaN(incomingMs)) return false;
  const hoursLeft = 24 - (now.getTime() - incomingMs) / (1000 * 60 * 60);
  return hoursLeft > 0 && hoursLeft <= closingWithinHours;
}
