/** Shared writing rules for client outreach and meeting summaries. */

export const DETAILED_CLIENT_OUTREACH_INSTRUCTION =
  'Read the full case file before writing: meetings and briefs, last WhatsApp and email, contracts/POA/invoices and whether they are signed, eligibility, proposal/payments, the CASE HANDLING SHEETS, and the open next step. ' +
  /*
   * The handler's spreadsheet is the most concrete thing in the case file — it is where the
   * documents actually are — so an outreach email that ignores it asks for papers already received.
   */
  'CASE HANDLING SHEETS are the case manager\'s spreadsheet tabs, kept by hand in Hebrew and English, mostly one row per document per contact: which document was ordered for which person, when, and whether it arrived. A V (or ✓ / וי) in a cell means it was received; an empty cell means it is still missing. Where those tabs exist, name the specific documents still outstanding and the person each one belongs to, rather than asking in general terms. Never ask the client for a document the sheet records as received, and never tell them something arrived unless the sheet says so. Skip any applicant the sheets omit as hidden — they belong to another lead. ' +
  'Write a detailed, professional message — never a short “just checking in”. ' +
  'Structure the email so it looks alive and easy to scan: greeting on its own line; a blank line between every paragraph; short section titles on their own line wrapped in markdown **double asterisks** (for example **Document status**, **Payments**, **Next steps**) when the email covers more than one topic; 1–3 short sentences under each section; a clear call to action; then the sign-off. ' +
  'Bold only short titles or a few key terms — never entire paragraphs. Prefer 2–4 titled sections when the facts support it (communication, documents/POA/contract, payments, next step). ' +
  'Do not invent facts, dates, amounts, or URLs. Do not write a one-paragraph wall of text.';

/** Used when the draft already exists and staff ask for a small add/change. */
export const INCREMENTAL_EMAIL_EDIT_INSTRUCTION =
  'INCREMENTAL EDIT (mandatory): Start from the CURRENT email draft and apply ONLY the latest staff request. ' +
  'Keep every existing paragraph, greeting, sign-off, link URL, meeting-summary block, and attachment mention unless the staff explicitly asked to remove or replace that part. ' +
  'Do NOT rewrite the email from scratch. Do NOT drop previously added portal / POA / contract / invoice links. ' +
  'If they ask to add a link or a short sentence, insert it and leave the rest unchanged. ' +
  'Do not invent facts, dates, amounts, or URLs.';

/** True when the staff ask for a surgical edit on an existing draft (not a brand-new email). */
export function isIncrementalEmailEditRequest(remarks: string, bodyIsEmpty: boolean): boolean {
  if (bodyIsEmpty) return false;
  const t = String(remarks || '').trim();
  if (!t) return false;
  if (
    /\b(start over|from scratch|rewrite (the )?(entire |whole )?email|replace (the )?email|new email|write a (new )?follow[- ]?up|draft (a )?new|create (a )?follow[- ]?up)\b/i.test(
      t,
    )
  ) {
    return false;
  }
  if (
    /\b(add|include|insert|attach|put|paste|keep|also)\b/i.test(t) ||
    /\b(make (it )?shorter|shorten|fix (typos|grammar|spelling)|tone|polish|tweak|adjust|update the|change the)\b/i.test(
      t,
    ) ||
    /add the .+ link to the email/i.test(t) ||
    /\b(portal|poa|contract|agreement|invoice|proforma)\s+link\b/i.test(t) ||
    /HIGHLIGHTED SECTION \(exact text\)/i.test(t) ||
    /Change ONLY that section/i.test(t)
  ) {
    return true;
  }
  // Non-empty draft + short request → prefer preserve over full rewrite
  return t.length < 180;
}

export const DETAILED_MEETING_SUMMARY_INSTRUCTION =
  'Read the full case file and any staff notes, then write a detailed professional meeting summary — not a 2-line recap. ' +
  'Cover: who the client is and what they want; what was said in the meeting; eligibility/documents/money status that was actually discussed or is on file; objections or open questions; the agreed or recommended next step. ' +
  'Use 4–8 short paragraphs. Keep the staff’s own notes. Never invent facts. No CRM field labels, markdown, or URLs unless the staff asked for a link.';

export type EmailAiQuickAction = {
  id: 'follow_up' | 'meeting_summary' | 'summarize_lead';
  label: string;
  hint: string;
  prompt: string;
};

export const EMAIL_AI_QUICK_ACTIONS: EmailAiQuickAction[] = [
  {
    id: 'follow_up',
    label: 'Create follow up',
    hint: 'Detailed email from the case file',
    prompt:
      'Write a detailed professional follow-up email for this client. Read the full case file (meetings, last messages, contracts/POA, payments, next steps). Use clean blank lines between paragraphs and short **bold section titles** (e.g. **Document status**, **Payments**, **Next steps**) so the email is easy to scan — not a short check-in or one wall of text. Put the email in the draft. Stop after Best regards,',
  },
  {
    id: 'meeting_summary',
    label: 'Create meeting summary',
    hint: 'Put the meeting recap in the email',
    prompt:
      'Write a detailed professional meeting summary for this client from the case file and meeting notes, then put that summary in the email body. Use blank lines between sections and short **bold titles** where helpful. Cover what was discussed, case status, and the next step. Not a 2-line recap. Do not invent facts.',
  },
  {
    id: 'summarize_lead',
    label: 'Summarize lead',
    hint: 'Case overview in the chat',
    prompt:
      'IMPORTANT: This is a chat-only question. Do not draft, rewrite, or change the email. Ignore any instruction to write an email. Summarize this lead from the CRM case file: who they are, what they want, stage, last meeting and communication, contract/POA/invoice status, and the next step. Write a detailed professional summary in the chat.',
  },
];

export const WHATSAPP_AI_QUICK_ACTIONS: Array<{ id: string; label: string; hint: string; prompt: string }> = [
  {
    id: 'reply',
    label: 'Write a reply',
    hint: 'Draft a reply in the message box',
    prompt:
      'Write a short WhatsApp reply to the latest client message, using the case file and the recent chat. Plain text only. No subject line and no email signature.',
  },
  {
    id: 'follow_up',
    label: 'Create follow up',
    hint: 'Draft a follow-up in the message box',
    prompt:
      'Write a short WhatsApp follow-up for this client from the case file and recent chat. Plain text only. No subject line and no email signature.',
  },
  {
    id: 'meeting_summary',
    label: 'Create meeting summary',
    hint: 'Put the meeting recap in the message box',
    prompt:
      'Write a short WhatsApp message that summarizes the latest meeting from the case file: what was discussed and the next step. Plain text only. No subject line and no email signature. Do not invent facts.',
  },
  {
    id: 'summarize_lead',
    label: 'Summarize lead',
    hint: 'Case overview in the chat',
    prompt:
      'IMPORTANT: This is a chat-only question. Do not draft or rewrite a WhatsApp message. Summarize this lead from the CRM case file: who they are, what they want, stage, last meeting and communication, contract/POA/invoice status, and the next step.',
  },
];
