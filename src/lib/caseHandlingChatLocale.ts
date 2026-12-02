/** Localize Case Handling chat tables from the ask language (English vs Hebrew). */

export type CaseHandlingChatLocale = 'en' | 'he';

const DOCUMENT_EN: Record<string, string> = {
  'ייפוי כוח עברית': 'Power of attorney (Hebrew)',
  'ייפוי כוח גרמנית': 'Power of attorney (German)',
  'תעודת לידה': 'Birth certificate',
  'תמצית רישום': 'Registry extract',
  'צילום דרכון': 'Passport copy',
  'תעודת נישואין': 'Marriage certificate',
  'תעודת גירושין': 'Divorce certificate',
  'טופס בקשה בגרמנית': 'Application form (German)',
  'קשר לנרדף': 'Relation to persecuted person',
  'מצב אישי': 'Marital status',
  שם: 'Name',
  'תאריך לידה + ת.ז': 'Date of birth + ID',
  'שם בלועזית (כפי שכתוב בדרכון)': 'Name in Latin (as in passport)',
  'שם בלועזית': 'Name in Latin',
};

const DETAIL_EN: Record<string, string> = {
  התקבל: 'Received',
  התקבלה: 'Received',
  'התקבל מאביה': 'Received from her father',
  'התקבל מאביו': 'Received from his father',
  'התקבל מהוריה': 'Received from her parents',
  'התקבל מהוריו': 'Received from his parents',
  'לא רלוונטי': 'Not relevant',
  'לא שייך': 'Not applicable',
};

export function detectCaseHandlingChatLocale(text: string): CaseHandlingChatLocale {
  const raw = String(text || '');
  const hebrew = (raw.match(/[\u0590-\u05FF]/g) || []).length;
  if (!hebrew) return 'en';
  const latin = (raw.match(/[A-Za-z]/g) || []).length;
  return hebrew >= latin ? 'he' : 'en';
}

export function caseHandlingTableLabels(locale: CaseHandlingChatLocale) {
  if (locale === 'he') {
    return {
      document: 'מסמך',
      status: 'סטטוס',
      detail: 'פירוט',
      row: 'שורה',
      received: 'התקבלו',
      outstanding: 'ממתינים',
      applicant: 'מועמד',
      caseHandling: 'טיפול בתיק',
      stillOutstanding: 'עדיין ממתין',
      nothingOutstanding: 'אין מסמכים ממתינים — הכל התקבל או לא רלוונטי.',
    };
  }
  return {
    document: 'Document',
    status: 'Status',
    detail: 'Detail',
    row: 'row',
    received: 'received',
    outstanding: 'outstanding',
    applicant: 'Applicant',
    caseHandling: 'Case Handling',
    stillOutstanding: 'Still outstanding',
    nothingOutstanding: 'Nothing outstanding — all documents are received or not relevant.',
  };
}

export function caseHandlingStatusLabelLocalized(
  statusKey: string | null | undefined,
  locale: CaseHandlingChatLocale,
): string {
  const key = String(statusKey || '').toLowerCase();
  if (locale === 'he') {
    if (key === 'received') return 'התקבל';
    if (key === 'outstanding') return 'ממתין';
    if (key === 'not_relevant') return 'לא רלוונטי';
    if (key === 'in_progress') return 'בתהליך';
    return '—';
  }
  if (key === 'received') return 'Received';
  if (key === 'outstanding') return 'Outstanding';
  if (key === 'not_relevant') return 'Not relevant';
  if (key === 'in_progress') return 'In progress';
  return '—';
}

export function localizeCaseHandlingDocument(
  document: string,
  locale: CaseHandlingChatLocale,
): string {
  const text = String(document || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (locale === 'he') return text;
  return DOCUMENT_EN[text] || text;
}

export function localizeCaseHandlingDetail(
  detail: string,
  locale: CaseHandlingChatLocale,
): string {
  const text = String(detail || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (locale === 'he') return text;
  if (DETAIL_EN[text]) return DETAIL_EN[text];
  // Keep long handler notes as written — freeform Hebrew chronology does not translate cleanly.
  return text;
}
