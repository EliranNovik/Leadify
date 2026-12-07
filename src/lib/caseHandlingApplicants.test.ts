import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applicantDisplayName,
  applicantDocumentLabel,
  applicantKey,
  applicantKeyFromRow,
  collectApplicantDocumentColumns,
  extractCaseHandlingApplicants,
  isCaseHandlingMetaColumn,
  rowMatchesHiddenApplicant,
} from './caseHandlingApplicants';

test('bilingual name columns pick English or Hebrew by locale', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      name: 'Documents',
      columns: ['שם', 'שם בלועזית', 'תעודת לידה', 'צילום דרכון'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'שם' },
        { rowIndex: 0, colIndex: 1, value: 'שם בלועזית' },
        { rowIndex: 0, colIndex: 2, value: 'תעודת לידה' },
        { rowIndex: 0, colIndex: 3, value: 'צילום דרכון' },
        { rowIndex: 1, colIndex: 0, value: 'תום ימין קפלן' },
        { rowIndex: 1, colIndex: 1, value: 'Tom Yamin Kaplan' },
        { rowIndex: 1, colIndex: 2, value: 'V' },
        { rowIndex: 2, colIndex: 0, value: 'רונה טרון' },
        { rowIndex: 2, colIndex: 1, value: 'RONA TRON' },
        { rowIndex: 2, colIndex: 3, value: 'התקבל מאביה' },
      ],
    },
  ]);

  assert.equal(applicants.length, 2);
  const tom = applicants.find((row) => row.nameEn === 'Tom Yamin Kaplan');
  assert.ok(tom);
  assert.equal(tom.nameHe, 'תום ימין קפלן');
  assert.equal(applicantDisplayName(tom, 'en'), 'Tom Yamin Kaplan');
  assert.equal(applicantDisplayName(tom, 'he'), 'תום ימין קפלן');
  assert.equal(applicantKey(tom), 'tom yamin kaplan');
  assert.equal(tom.documents.find((doc) => doc.column === 'תעודת לידה')?.status, 'received');
  assert.equal(tom.documents.find((doc) => doc.column === 'צילום דרכון')?.status, 'outstanding');
  assert.equal(applicantDocumentLabel({ column: 'תעודת לידה' }, 'en'), 'Birth certificate');
  assert.equal(applicantDocumentLabel({ column: 'Birth certificate' }, 'he'), 'תעודת לידה');
  assert.deepEqual(
    collectApplicantDocumentColumns(applicants, 'en').map((column) => column.label),
    ['Birth certificate', 'Passport copy'],
  );
});

test('letter-only stored columns still read the header row of a citizenship workbook', () => {
  const columns = Array.from({ length: 12 }, (_, index) => String.fromCharCode(65 + index));
  const applicants = extractCaseHandlingApplicants([
    {
      columns,
      cells: [
        { rowIndex: 0, colIndex: 4, value: 'שם בלועזית' },
        { rowIndex: 0, colIndex: 6, value: 'ייפוי כוח עברית' },
        { rowIndex: 0, colIndex: 8, value: 'תעודת לידה' },
        { rowIndex: 0, colIndex: 11, value: 'תעודת נישואין' },
        { rowIndex: 3, colIndex: 4, value: 'RONA TRON' },
        { rowIndex: 3, colIndex: 6, value: 'התקבל מאביה' },
        { rowIndex: 3, colIndex: 8, value: '27.03-הוגשה בקשה בכך הסתיים טיפול' },
        { rowIndex: 3, colIndex: 11, value: 'לא רלוונטי' },
      ],
    },
  ]);

  assert.equal(applicants.length, 1);
  assert.equal(applicants[0].nameEn, 'RONA TRON');
  assert.equal(
    applicants[0].documents.find((doc) => doc.column === 'ייפוי כוח עברית')?.status,
    'received',
  );
  assert.equal(applicants[0].documents.find((doc) => doc.column === 'תעודת לידה')?.status, 'received');
  assert.equal(
    applicants[0].documents.find((doc) => doc.column === 'תעודת נישואין')?.status,
    'not_relevant',
  );
  assert.equal(applicants[0].documents.some((doc) => doc.column === 'A' || doc.column === 'P'), false);
});

test('a title row above the header is skipped and Latin שם לועזי is used in English', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      columns: Array.from({ length: 12 }, (_, index) => String.fromCharCode(65 + index)),
      cells: [
        { rowIndex: 1, colIndex: 1, value: 'איילת קפלן - נינה של הנרדפת' },
        { rowIndex: 2, colIndex: 1, value: 'שם' },
        { rowIndex: 2, colIndex: 2, value: 'שם לועזי להשלמה מהדרכון' },
        { rowIndex: 2, colIndex: 5, value: 'ייפוי כוח עברית' },
        { rowIndex: 2, colIndex: 7, value: 'תעודת לידה' },
        { rowIndex: 3, colIndex: 1, value: 'איילת קפלן' },
        { rowIndex: 3, colIndex: 2, value: 'Ayelet Kaplan' },
        { rowIndex: 3, colIndex: 5, value: 'V' },
        { rowIndex: 3, colIndex: 7, value: '4.4 - הוזמנה תעודת לידה' },
      ],
    },
  ]);
  assert.equal(applicants.length, 1);
  assert.equal(applicantDisplayName(applicants[0], 'en'), 'Ayelet Kaplan');
  assert.equal(applicantDisplayName(applicants[0], 'he'), 'איילת קפלן');
  assert.equal(applicants[0].documents.find((doc) => doc.column === 'ייפוי כוח עברית')?.status, 'received');
  assert.equal(applicants[0].documents.find((doc) => doc.column === 'תעודת לידה')?.status, 'in_progress');
});

test('section titles and marital-status cells are not treated as applicants', () => {
  const header = [
    { rowIndex: 2, colIndex: 1, value: 'שם' },
    { rowIndex: 2, colIndex: 2, value: 'שם לועזי להשלמה מהדרכון' },
    { rowIndex: 2, colIndex: 5, value: 'ייפוי כוח עברית' },
    { rowIndex: 2, colIndex: 7, value: 'תעודת לידה' },
  ];
  const applicants = extractCaseHandlingApplicants([
    {
      columns: Array.from({ length: 12 }, (_, index) => String.fromCharCode(65 + index)),
      cells: [
        ...header,
        { rowIndex: 4, colIndex: 1, value: 'סוג מסמך/מידע' },
        { rowIndex: 5, colIndex: 1, value: 'מצב אישי' },
        { rowIndex: 6, colIndex: 1, value: 'יעל ינאי 4282/1' },
        { rowIndex: 7, colIndex: 1, value: 'גרושה' },
        { rowIndex: 7, colIndex: 2, value: 'YAEL YANNAY' },
        { rowIndex: 7, colIndex: 5, value: 'V' },
        { rowIndex: 7, colIndex: 7, value: 'V' },
      ],
    },
  ]);
  assert.equal(applicants.length, 1);
  assert.equal(applicants[0].nameEn, 'YAEL YANNAY');
  assert.equal(applicants[0].nameHe, '');
});

test('a Ref / Aktenzeichen column is kept as the applicant reference, not a document', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      columns: ['שם בלועזית', 'Ref', 'תעודת לידה'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'שם בלועזית' },
        { rowIndex: 0, colIndex: 1, value: 'Ref' },
        { rowIndex: 0, colIndex: 2, value: 'תעודת לידה' },
        { rowIndex: 1, colIndex: 0, value: 'Tom Yamin Kaplan' },
        { rowIndex: 1, colIndex: 1, value: 'TSI19-202507240145-E15' },
        { rowIndex: 1, colIndex: 2, value: 'V' },
      ],
    },
  ]);
  assert.equal(applicants.length, 1);
  assert.equal(applicants[0].referenceNumber, 'TSI19-202507240145-E15');
  assert.equal(applicants[0].documents.some((doc) => /ref/i.test(doc.column)), false);
  assert.equal(applicants[0].documents.find((doc) => doc.column === 'תעודת לידה')?.status, 'received');
});

test('a hidden applicant row matches the portal hide key and is ignored for this lead', () => {
  const columns = ['שם', 'שם בלועזית', 'תעודת לידה'];
  const tom = [
    { colIndex: 0, value: 'תום ימין קפלן' },
    { colIndex: 1, value: 'Tom Yamin Kaplan' },
    { colIndex: 2, value: 'V' },
  ];
  const rona = [
    { colIndex: 0, value: 'רונה טרון' },
    { colIndex: 1, value: 'RONA TRON' },
    { colIndex: 2, value: '' },
  ];
  const hidden = new Set([applicantKeyFromRow(columns, tom)]);

  assert.equal(applicantKeyFromRow(columns, tom), 'tom yamin kaplan');
  assert.equal(rowMatchesHiddenApplicant(columns, tom, hidden), true);
  assert.equal(rowMatchesHiddenApplicant(columns, rona, hidden), false);
});

test('header rows are not treated as applicants', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      columns: ['Name', 'Passport'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'Name' },
        { rowIndex: 0, colIndex: 1, value: 'Passport' },
      ],
    },
  ]);
  assert.deepEqual(applicants, []);
});

test('a new in-app Name and Birthdate sheet lists applicants without document columns', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      columns: ['A', 'B', 'C', 'D', 'E', 'F'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'Name' },
        { rowIndex: 0, colIndex: 1, value: 'Birthdate' },
        { rowIndex: 1, colIndex: 0, value: 'Caley' },
        { rowIndex: 1, colIndex: 1, value: '26.02.1997' },
        { rowIndex: 2, colIndex: 0, value: 'Daniel' },
        { rowIndex: 2, colIndex: 1, value: '14.10.1991' },
        { rowIndex: 3, colIndex: 0, value: 'Sumi' },
        { rowIndex: 3, colIndex: 1, value: '18.04.1962' },
        { rowIndex: 4, colIndex: 0, value: 'Julian' },
        { rowIndex: 4, colIndex: 1, value: '16.07.2003' },
      ],
    },
  ]);

  assert.equal(applicants.length, 4);
  assert.deepEqual(
    applicants.map((row) => row.nameEn).sort(),
    ['Caley', 'Daniel', 'Julian', 'Sumi'],
  );
  assert.equal(applicants.find((row) => row.nameEn === 'Caley')?.birthDate, '26.02.1997');
  assert.equal(applicants.find((row) => row.nameEn === 'Julian')?.birthDate, '16.07.2003');
  assert.equal(applicants.every((row) => row.documents.length === 0), true);
});

test('Birth Certificate is a document column, not the date of birth', () => {
  assert.equal(isCaseHandlingMetaColumn('Birthdate'), true);
  assert.equal(isCaseHandlingMetaColumn('Birth Certificate'), false);
  assert.equal(isCaseHandlingMetaColumn('Marriage Cert.'), false);

  const applicants = extractCaseHandlingApplicants([
    {
      columns: ['A', 'B', 'C', 'D', 'E', 'F'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'Name' },
        { rowIndex: 0, colIndex: 1, value: 'Birthdate' },
        { rowIndex: 0, colIndex: 2, value: 'German Forms' },
        { rowIndex: 0, colIndex: 3, value: 'POA' },
        { rowIndex: 0, colIndex: 4, value: 'Birth Certificate' },
        { rowIndex: 0, colIndex: 5, value: 'Marriage Cert.' },
        { rowIndex: 1, colIndex: 0, value: 'Caley Joseph Berney' },
        { rowIndex: 1, colIndex: 1, value: '26.02.1997' },
        { rowIndex: 1, colIndex: 2, value: 'done' },
        { rowIndex: 1, colIndex: 3, value: 'done' },
        { rowIndex: 1, colIndex: 4, value: 'done' },
        { rowIndex: 1, colIndex: 5, value: 'done' },
      ],
    },
  ]);

  assert.equal(applicants.length, 1);
  assert.equal(applicants[0].nameEn, 'Caley Joseph Berney');
  assert.equal(applicants[0].birthDate, '26.02.1997');
  assert.deepEqual(
    collectApplicantDocumentColumns(applicants, 'en').map((column) => column.label),
    ['German Forms', 'POA', 'Birth Certificate', 'Marriage Cert.'],
  );
  assert.equal(
    applicants[0].documents.find((doc) => doc.column === 'Birth Certificate')?.status,
    'received',
  );
});

test('a Hebrew name column without documents still lists the applicant', () => {
  const applicants = extractCaseHandlingApplicants([
    {
      columns: ['שם', 'תאריך לידה'],
      cells: [
        { rowIndex: 0, colIndex: 0, value: 'שם' },
        { rowIndex: 0, colIndex: 1, value: 'תאריך לידה' },
        { rowIndex: 1, colIndex: 0, value: 'סומי ברני' },
        { rowIndex: 1, colIndex: 1, value: '18.04.1962' },
      ],
    },
  ]);
  assert.equal(applicants.length, 1);
  assert.equal(applicants[0].nameHe, 'סומי ברני');
  assert.equal(applicants[0].birthDate, '18.04.1962');
});
