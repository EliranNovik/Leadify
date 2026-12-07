/** German citizenship client-portal progress. Slugs must match sql/2026-12-06_portal_german_citizenship_dashboard.sql */

export const GERMAN_PORTAL_STAGE_SLUGS = [
  'file_preparation',
  'applications_dispatched',
  'applications_received',
  'reference_numbers_issued',
  'under_review',
  'additional_docs_requested',
  'additional_docs_submitted',
  'criminal_records_requested',
  'applications_approved',
  'certificates_sent',
] as const;

export type GermanPortalStageSlug = (typeof GERMAN_PORTAL_STAGE_SLUGS)[number];

export type GermanPortalStageDef = {
  slug: GermanPortalStageSlug;
  sortOrder: number;
  optional: boolean;
  labelEn: string;
  labelHe: string;
  color: string;
};

export const GERMAN_PORTAL_STAGES: GermanPortalStageDef[] = [
  {
    slug: 'file_preparation',
    sortOrder: 1,
    optional: false,
    labelEn: 'File preparation and document collection',
    labelHe: 'הכנת התיק ואיסוף מסמכים',
    color: '#64748b',
  },
  {
    slug: 'applications_dispatched',
    sortOrder: 2,
    optional: false,
    labelEn: 'Applications being dispatched',
    labelHe: 'הבקשות נשלחות',
    color: '#0ea5e9',
  },
  {
    slug: 'applications_received',
    sortOrder: 3,
    optional: false,
    labelEn: 'Applications received by the German Citizenship Department',
    labelHe: 'הבקשות התקבלו במחלקת האזרחות הגרמנית',
    color: '#6366f1',
  },
  {
    slug: 'reference_numbers_issued',
    sortOrder: 4,
    optional: false,
    labelEn: 'Official reference numbers issued',
    labelHe: 'מספרי תיק רשמיים הונפקו',
    color: '#8b5cf6',
  },
  {
    slug: 'under_review',
    sortOrder: 5,
    optional: false,
    labelEn: 'Applications under review by the German Citizenship Department',
    labelHe: 'הבקשות בבחינה במחלקת האזרחות הגרמנית',
    color: '#2563eb',
  },
  {
    slug: 'additional_docs_requested',
    sortOrder: 6,
    optional: false,
    labelEn: 'Additional documents or information requested',
    labelHe: 'נתבקשו מסמכים או מידע נוספים',
    color: '#d97706',
  },
  {
    slug: 'additional_docs_submitted',
    sortOrder: 7,
    optional: false,
    labelEn: 'Additional documents submitted',
    labelHe: 'המסמכים הנוספים הוגשו',
    color: '#ea580c',
  },
  {
    slug: 'criminal_records_requested',
    sortOrder: 8,
    optional: true,
    labelEn: 'Criminal record certificates requested',
    labelHe: 'נתבקשו תעודות יושר',
    color: '#e11d48',
  },
  {
    slug: 'applications_approved',
    sortOrder: 9,
    optional: false,
    labelEn: 'Citizenship applications approved',
    labelHe: 'בקשות האזרחות אושרו',
    color: '#059669',
  },
  {
    slug: 'certificates_sent',
    sortOrder: 10,
    optional: false,
    labelEn: 'Naturalization certificates sent to the relevant German Embassy or Consulate',
    labelHe: 'תעודות ההתאזרחות נשלחו לשגרירות או לקונסוליה הגרמנית הרלוונטית',
    color: '#0f766e',
  },
];

/** Client-facing legal section, e.g. § 15. Empty values stay hidden. */
export function formatGermanCitizenshipSection(value: string | null | undefined): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^§/.test(raw)) return raw;
  const match = raw.match(/(\d+[a-z]*)/i);
  if (!match) return raw;
  return `§ ${match[1]}`;
}

export function isGermanPortalStageSlug(value: string | null | undefined): value is GermanPortalStageSlug {
  return GERMAN_PORTAL_STAGE_SLUGS.includes(value as GermanPortalStageSlug);
}

export function germanPortalLeadKey(args: {
  isLegacy?: boolean;
  newLeadId?: string | null;
  legacyLeadId?: number | string | null;
}): string | null {
  if (args.isLegacy && args.legacyLeadId != null && String(args.legacyLeadId).trim()) {
    return `legacy:${String(args.legacyLeadId).replace(/^legacy_/, '')}`;
  }
  if (args.newLeadId) return `new:${String(args.newLeadId).toLowerCase()}`;
  return null;
}

export function germanPortalStagesForDisplay(criminalRecordApplicable: boolean): GermanPortalStageDef[] {
  return GERMAN_PORTAL_STAGES.filter((stage) => !stage.optional || criminalRecordApplicable);
}

export function germanPortalStageIndex(
  slug: string | null | undefined,
  criminalRecordApplicable: boolean,
): number {
  const stages = germanPortalStagesForDisplay(criminalRecordApplicable);
  const idx = stages.findIndex((stage) => stage.slug === slug);
  return idx < 0 ? 0 : idx;
}

/** Document collection table is replaced by application-progress status from this stage on. */
export function citizenshipPortalDispatchedOrLater(slug: string | null | undefined): boolean {
  const idx = GERMAN_PORTAL_STAGE_SLUGS.indexOf(slug as GermanPortalStageSlug);
  return idx >= GERMAN_PORTAL_STAGE_SLUGS.indexOf('applications_dispatched');
}

export function germanPortalProgressPercent(
  slug: string | null | undefined,
  criminalRecordApplicable: boolean,
): number {
  const stages = germanPortalStagesForDisplay(criminalRecordApplicable);
  if (!stages.length) return 0;
  const idx = germanPortalStageIndex(slug, criminalRecordApplicable);
  return Math.round(((idx + 1) / stages.length) * 100);
}
