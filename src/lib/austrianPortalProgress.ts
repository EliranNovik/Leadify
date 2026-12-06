/** Austrian citizenship client-portal progress. Slugs must match sql/2026-12-06_portal_austrian_citizenship_dashboard.sql */

export const AUSTRIAN_PORTAL_STAGE_SLUGS = [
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

export type AustrianPortalStageSlug = (typeof AUSTRIAN_PORTAL_STAGE_SLUGS)[number];

export type AustrianPortalStageDef = {
  slug: AustrianPortalStageSlug;
  sortOrder: number;
  optional: boolean;
  labelEn: string;
  labelHe: string;
  color: string;
};

export const AUSTRIAN_PORTAL_STAGES: AustrianPortalStageDef[] = [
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
    color: '#e11d48',
  },
  {
    slug: 'applications_received',
    sortOrder: 3,
    optional: false,
    labelEn: 'Applications received by the Austrian Citizenship Department',
    labelHe: 'הבקשות התקבלו במחלקת האזרחות האוסטרית',
    color: '#be123c',
  },
  {
    slug: 'reference_numbers_issued',
    sortOrder: 4,
    optional: false,
    labelEn: 'Official reference numbers issued',
    labelHe: 'מספרי תיק רשמיים הונפקו',
    color: '#9f1239',
  },
  {
    slug: 'under_review',
    sortOrder: 5,
    optional: false,
    labelEn: 'Applications under review by the Austrian Citizenship Department',
    labelHe: 'הבקשות בבחינה במחלקת האזרחות האוסטרית',
    color: '#dc2626',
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
    color: '#881337',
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
    labelEn: 'Naturalization certificates sent to the relevant Austrian Embassy or Consulate',
    labelHe: 'תעודות ההתאזרחות נשלחו לשגרירות או לקונסוליה האוסטרית הרלוונטית',
    color: '#0f766e',
  },
];

export function isAustrianPortalStageSlug(value: string | null | undefined): value is AustrianPortalStageSlug {
  return AUSTRIAN_PORTAL_STAGE_SLUGS.includes(value as AustrianPortalStageSlug);
}

export function austrianPortalLeadKey(args: {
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

export function austrianPortalStagesForDisplay(criminalRecordApplicable: boolean): AustrianPortalStageDef[] {
  return AUSTRIAN_PORTAL_STAGES.filter((stage) => !stage.optional || criminalRecordApplicable);
}

export function austrianPortalStageIndex(
  slug: string | null | undefined,
  criminalRecordApplicable: boolean,
): number {
  const stages = austrianPortalStagesForDisplay(criminalRecordApplicable);
  const idx = stages.findIndex((stage) => stage.slug === slug);
  return idx < 0 ? 0 : idx;
}

export function austrianPortalProgressPercent(
  slug: string | null | undefined,
  criminalRecordApplicable: boolean,
): number {
  const stages = austrianPortalStagesForDisplay(criminalRecordApplicable);
  if (!stages.length) return 0;
  const idx = austrianPortalStageIndex(slug, criminalRecordApplicable);
  return Math.round(((idx + 1) / stages.length) * 100);
}
