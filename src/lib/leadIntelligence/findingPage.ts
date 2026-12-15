import type { LeadIntelligenceFinding, LeadPageId } from './types';

const PAGES: { id: LeadPageId; label: string; pattern: RegExp }[] = [
  { id: 'caseHandling', label: 'Case Handling', pattern: /case handling|handling sheet|document|approval|legal action/i },
  { id: 'finances', label: 'Finances', pattern: /payment|balance|invoice|unpaid|\bnis\b|receipt|proforma|settlement/i },
  { id: 'roles', label: 'Roles', pattern: /handler|scheduler|assignment|\broles?\b/i },
  { id: 'expert', label: 'Expert', pattern: /eligib|expert|opinion|assessment|§/i },
  { id: 'interactions', label: 'Interactions', pattern: /interaction|whatsapp|e-?mail|unanswered|follow-?up|missed (?:call|reply|message)/i },
  { id: 'meeting', label: 'Meeting', pattern: /meeting|appointment/i },
  { id: 'price', label: 'Offer', pattern: /\boffer\b|price offer|proposal|quote/i },
  { id: 'contact', label: 'Contact', pattern: /phone number|contact info|email address|mailing address/i },
  { id: 'marketing', label: 'Marketing', pattern: /marketing|campaign|lead source/i },
];

const PAGE_IDS = new Set(PAGES.map((page) => page.id));

export function findingPage(row: Pick<LeadIntelligenceFinding, 'title' | 'detail' | 'page'>): { id: LeadPageId; label: string } | null {
  if (row.page && PAGE_IDS.has(row.page)) {
    const known = PAGES.find((page) => page.id === row.page);
    if (known) return { id: known.id, label: known.label };
  }
  const text = `${row.title} ${row.detail}`;
  const match = PAGES.find((page) => page.pattern.test(text));
  return match ? { id: match.id, label: match.label } : null;
}
