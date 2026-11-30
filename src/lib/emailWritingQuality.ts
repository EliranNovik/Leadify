import { checkFeeAgreementPolicy } from './contractImprovementApi';
import type { ContractAiPolicy } from './contractAiDirectives';
import type { FeeAgreementItem, FeeAgreementProof } from './feeAgreementPolicy';

/** Grammar + professionalism checks for client email drafts (same scoring path as contract quality). */
export const EMAIL_WRITING_QUALITY_POLICIES: ContractAiPolicy[] = [
  {
    id: 'email-grammar',
    title: 'Grammar',
    line: 'Correct grammar, spelling, and punctuation.',
    summary:
      'Spelling, grammar, punctuation, and sentence structure should be correct for a client-facing email.',
  },
  {
    id: 'email-professionalism',
    title: 'Professionalism',
    line: 'Clear, polite, law-firm professional tone.',
    summary:
      'Tone should be clear, polite, and law-firm professional — not casual, slangy, abrupt, or chatty.',
  },
];

export async function checkEmailWritingQuality(emailPlainText: string): Promise<FeeAgreementProof> {
  const text = String(emailPlainText || '').trim();
  if (!text) {
    return {
      ok: false,
      items: EMAIL_WRITING_QUALITY_POLICIES.map((policy) => ({
        id: policy.id,
        title: policy.title,
        summary: policy.summary,
        present: false,
        partial: false,
        excerpt: '',
        note: 'Email is empty',
        score: null,
      })),
    };
  }
  return checkFeeAgreementPolicy(text, EMAIL_WRITING_QUALITY_POLICIES);
}

export function emailWritingQualityFixPrompt(items: FeeAgreementItem[]): string {
  const targets = items.filter((item) => !item.present);
  const focus = targets.length ? targets : items;
  const lines = focus.map((item) => {
    const gap = item.partial
      ? `Needs polish${item.note ? ` (${item.note})` : ''}${
          item.excerpt ? `. Focus on: "${item.excerpt}"` : ''
        }.`
      : item.note || 'Needs a full professional language pass.';
    return `- ${item.title}: ${item.summary} [${gap}]`;
  });
  return [
    'Improve grammar, wording, and professionalism in this email draft.',
    'Keep the same meaning, facts, greeting, sign-off, and every existing link URL. Do not invent facts or drop content.',
    'Prefer clear, formal client-email language with clean blank lines between paragraphs.',
    'Where the email covers several topics, use short **bold section titles** on their own lines (e.g. **Document status**, **Next steps**) so it is easy to scan. Do not bold whole paragraphs.',
    'Quality issues to fix:',
    ...lines,
  ].join('\n');
}

/** Wrap a chat request so the model edits only the staff-highlighted passage. */
export function scopeEmailAiRemarksToSelection(remarks: string, selectionText: string): string {
  const scopedText = String(selectionText || '').trim();
  const request = String(remarks || '').trim();
  if (!scopedText || !request) return request;
  return [
    'The staff highlighted one email section. Change ONLY that section; keep every other part of the email identical, including greeting, sign-off, and all links outside the section.',
    '',
    '--- HIGHLIGHTED SECTION (exact text) ---',
    scopedText,
    '--- END HIGHLIGHTED SECTION ---',
    '',
    `Request: ${request}`,
  ].join('\n');
}
