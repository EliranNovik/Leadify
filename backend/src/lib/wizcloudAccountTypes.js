/**
 * Full WizCloud MainAccount table (account types).
 * https://docs.wizcloud.co.il/docs/1.0.0/mainaccount/
 */
const WIZCLOUD_ACCOUNT_TYPES = [
  { id: 1, nameHe: 'לקוחות', nameEn: 'Customers' },
  { id: 2, nameHe: 'ספקים', nameEn: 'Suppliers' },
  { id: 3, nameHe: 'הוצאות', nameEn: 'Expenses' },
  { id: 4, nameHe: 'בנקים', nameEn: 'Banks' },
  { id: 5, nameHe: 'קופות', nameEn: 'Cash registers' },
  { id: 7, nameHe: 'הכנסות חייבות במע"מ', nameEn: 'VAT-liable income' },
  { id: 8, nameHe: 'הכנסות פטורות ממע"מ', nameEn: 'VAT-exempt income' },
  { id: 9, nameHe: 'מימון/ריבית', nameEn: 'Finance / interest' },
  { id: 10, nameHe: 'הכנסות חייבות במע"מ ופטורות ממקדמות', nameEn: 'VAT-liable income, exempt from advances' },
  { id: 11, nameHe: 'הכנסות פטורות ממע"מ ופטורות ממקדמות', nameEn: 'VAT-exempt income, exempt from advances' },
  { id: 12, nameHe: 'מע"מ עסקאות', nameEn: 'Output VAT' },
  { id: 13, nameHe: 'מע"מ תשומות', nameEn: 'Input VAT' },
  { id: 14, nameHe: 'מע"מ תשומות לנכסים', nameEn: 'Input VAT on assets' },
  { id: 15, nameHe: 'מע"מ חו"ז', nameEn: 'VAT current account' },
  { id: 16, nameHe: 'עסקאות חייבות שדווחו', nameEn: 'Reported liable transactions' },
  { id: 17, nameHe: 'עסקאות פטורות שדווחו', nameEn: 'Reported exempt transactions' },
  { id: 18, nameHe: 'נכוי במקור מספקים - שרותים ונכסים', nameEn: 'Withholding tax — suppliers services/assets' },
  { id: 19, nameHe: 'ניכוי במקור מספקים - סופרים', nameEn: 'Withholding tax — suppliers writers' },
  { id: 20, nameHe: 'ניכוי במקור מספקים - ריבית', nameEn: 'Withholding tax — suppliers interest' },
  { id: 21, nameHe: 'ניכוי במקור מספקים - ביטוח', nameEn: 'Withholding tax — suppliers insurance' },
  { id: 22, nameHe: 'ניכוי במקור עי לקוחות', nameEn: 'Withholding tax by customers' },
  { id: 23, nameHe: 'מקדמות למס הכנסה', nameEn: 'Income tax advances' },
  { id: 24, nameHe: 'יתרת פתיחה', nameEn: 'Opening balance' },
  { id: 25, nameHe: 'לקוחות וספקים', nameEn: 'Customers and suppliers' },
  { id: 26, nameHe: '(ללא)', nameEn: '(None)' },
  { id: 27, nameHe: 'הכנסות חשבונית עצמית', nameEn: 'Self-invoice income' },
  { id: 28, nameHe: 'הפרשי שער/תרגום', nameEn: 'Exchange / translation differences' },
  { id: 29, nameHe: 'עמלות בנק', nameEn: 'Bank fees' },
  { id: 30, nameHe: 'חשבונות חסומים', nameEn: 'Blocked accounts' },
  { id: 31, nameHe: 'חוז - חייבים וזכאים', nameEn: 'Debtors and creditors' },
  { id: 32, nameHe: 'עודפים', nameEn: 'Retained earnings' },
  { id: 33, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי החברה 0%', nameEn: 'Withholding — foreign resident via company 0%' },
  { id: 34, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי החברה 0-25%', nameEn: 'Withholding — foreign resident via company 0-25%' },
  { id: 35, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי החברה מעל 25%', nameEn: 'Withholding — foreign resident via company over 25%' },
  { id: 36, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי הבנק 0%', nameEn: 'Withholding — foreign resident via bank 0%' },
  { id: 37, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי הבנק 0-25%', nameEn: 'Withholding — foreign resident via bank 0-25%' },
  { id: 38, nameHe: 'נ.במקור - תשלומים לתושב חוץ: עי הבנק מעל 25%', nameEn: 'Withholding — foreign resident via bank over 25%' },
  { id: 39, nameHe: 'נ.במקור - תשלום שלא כדין מקופת גמל', nameEn: 'Withholding — improper pension fund payment' },
  { id: 40, nameHe: 'נ.במקור - החזר תשלום למעביד מקופת גמל לפיצויים', nameEn: 'Withholding — employer refund from severance fund' },
  { id: 41, nameHe: 'נ.במקור - תש\' משכירות מקרקעין שניתן לקבוע כהוצאה', nameEn: 'Withholding — deductible real-estate rent' },
  { id: 42, nameHe: 'נ.במקור - תשלום מקרן השתלמות לעצמאי', nameEn: 'Withholding — self-employed study fund' },
  { id: 43, nameHe: 'נ.במקור - רווח מהימורים והגרלות', nameEn: 'Withholding — gambling winnings' },
  { id: 44, nameHe: 'הכנסות פטורות שאינן מדווחות למע"מ', nameEn: 'Exempt income not reported to VAT' },
  { id: 45, nameHe: 'נ.במקור - תשלום דיבידנד', nameEn: 'Withholding — dividend' },
  { id: 46, nameHe: 'רכוש קבוע', nameEn: 'Fixed assets' },
  { id: 47, nameHe: 'הכנסות חייבות במע"מ - עבודות בביצוע', nameEn: 'VAT-liable income — work in progress' },
  { id: 48, nameHe: 'הכנסות פטורות ממע"מ - עבודות בביצוע', nameEn: 'VAT-exempt income — work in progress' },
  { id: 49, nameHe: 'הוצאות - עבודות בביצוע', nameEn: 'Expenses — work in progress' },
  { id: 50, nameHe: 'הכנסות חייבות במע"מ שהועברו מעבודות בביצוע', nameEn: 'VAT-liable income transferred from WIP' },
  { id: 51, nameHe: 'הכנסות פטורות ממע"מ שהועברו מעבודות בביצוע', nameEn: 'VAT-exempt income transferred from WIP' },
  { id: 52, nameHe: 'הוצאות שהועברו מעבודות בביצוע', nameEn: 'Expenses transferred from WIP' },
  { id: 53, nameHe: 'נ.במקור - תש\' בעד עבודה חקלאית או תוצרת חקלאית', nameEn: 'Withholding — agricultural work or produce' },
];

const ALLOWED_MAIN_ACCOUNT_IDS = new Set(WIZCLOUD_ACCOUNT_TYPES.map((row) => row.id));
const DEFAULT_WIZCLOUD_MAIN_ACCOUNT = 1;

function normalizeWizcloudMainAccount(raw, options = {}) {
  const id = Number(raw);
  if (ALLOWED_MAIN_ACCOUNT_IDS.has(id)) return id;
  if (options.allowDefault === false) return null;
  return DEFAULT_WIZCLOUD_MAIN_ACCOUNT;
}

function wizcloudAccountTypeLabel(id) {
  const normalized = normalizeWizcloudMainAccount(id);
  const row = WIZCLOUD_ACCOUNT_TYPES.find((item) => item.id === normalized);
  return row ? `${row.id} · ${row.nameHe}` : String(id ?? '');
}

module.exports = {
  ALLOWED_MAIN_ACCOUNT_IDS,
  DEFAULT_WIZCLOUD_MAIN_ACCOUNT,
  WIZCLOUD_ACCOUNT_TYPES,
  normalizeWizcloudMainAccount,
  wizcloudAccountTypeLabel,
};
