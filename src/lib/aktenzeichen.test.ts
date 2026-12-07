import assert from 'node:assert/strict';
import test from 'node:test';
import { looksLikeAktenzeichenQuery } from './legacyLeadsApi';
import {
  extractAktenzeichen,
  looksLikeCitizenshipApplication,
  looksLikeErmittlungsschreiben,
  looksLikeGermanCitizenshipApplication,
  normalizeAktenzeichen,
} from './smartScan/aktenzeichen';

test('classic BVA Aktenzeichen stays hyphenated letters-digits-E15', () => {
  assert.equal(extractAktenzeichen('TSIITF-202406140192-E15'), 'TSIITF-202406140192-E15');
  assert.equal(
    normalizeAktenzeichen('TSIITF', '202406140192', '15'),
    'TSIITF-202406140192-E15',
  );
});

test('BVA letterhead TSI19 with spaced date digits is recognized', () => {
  assert.equal(extractAktenzeichen('TSI19 - 2025 0724 0145-E15'), 'TSI19-202507240145-E15');
  assert.equal(extractAktenzeichen('TSI19-202507240145-E15'), 'TSI19-202507240145-E15');
  assert.equal(extractAktenzeichen('TSI19 - 2025 0724 0145 - E15'), 'TSI19-202507240145-E15');
  assert.equal(extractAktenzeichen('TSI19202507240145E15'), 'TSI19-202507240145-E15');
});

test('extracts Aktenzeichen from Ermittlungsschreiben header text', () => {
  const letter = [
    'Ihr Zeichen, Ihre Nachricht vom',
    'TSI19 - 2025 0724 0145-E15',
    'Einbürgerung gem. § 15 Staatsangehörigkeitsgesetz (StAG)',
    'hier: Sapphire, Eli, geboren am 16. Oktober 1976',
  ].join('\n');
  assert.equal(extractAktenzeichen(letter), 'TSI19-202507240145-E15');
});

test('does not treat § 15 alone as an Aktenzeichen', () => {
  assert.equal(extractAktenzeichen('Einbürgerung gem. § 15 StAG'), null);
});

test('OCR I-for-1 in TSI19 is corrected', () => {
  assert.equal(extractAktenzeichen('TSII9-202507240145-E15'), 'TSI19-202507240145-E15');
});

test('BVA letterhead with single-letter suffix A is recognized', () => {
  assert.equal(extractAktenzeichen('TSII2 - 2024 0607 0163-A'), 'TSII2-202406070163-A');
  assert.equal(extractAktenzeichen('TSII2-202406070163-A'), 'TSII2-202406070163-A');
  assert.equal(
    extractAktenzeichen(
      [
        'Ihr Zeichen, Ihre Nachricht vom',
        'TSII2 - 2024 0607 0163-A',
        'Einbürgerung gem. Artikel 116 Abs. 2 Grundgesetz (GG)',
        'hier: Yamin Kaplan, Tom, geboren am 5. Januar 2022',
      ].join('\n'),
    ),
    'TSII2-202406070163-A',
  );
});

test('generated Ermittlungsschreiben filenames are not Aktenzeichen', () => {
  assert.equal(extractAktenzeichen('GUYROSENERMITTLUNGSSCHREIBEN-20260817-P'), null);
  assert.equal(extractAktenzeichen('Guy_Rosen_Ermittlungsschreiben_2026-08-17.pdf'), null);
});

test('BVA email-consent / Staatsangehörigkeitsverfahren form is a German application', () => {
  const form = [
    'An das Bundesverwaltungsamt',
    '50728 Köln',
    'Durchführung von Staatsangehörigkeitsverfahren',
    'Einwilligungserklärung für die E-Mail-Kommunikation mit dem Bundesverwaltungsamt (BVA)',
  ].join('\n');
  assert.equal(looksLikeGermanCitizenshipApplication(form), true);
  assert.equal(looksLikeCitizenshipApplication(form), true);
  assert.equal(looksLikeErmittlungsschreiben(form), false);
  assert.equal(extractAktenzeichen(form), null);
});

test('BVA receipt letter with Aktenzeichen is still Ermittlungsschreiben', () => {
  const letter = [
    'Bundesverwaltungsamt',
    'Ihr Zeichen, Ihre Nachricht vom',
    'TSI19 - 2025 0724 0145-E15',
    'Einbürgerung gem. § 15 Staatsangehörigkeitsgesetz (StAG)',
    'hier: Sapphire, Eli, geboren am 16. Oktober 1976',
  ].join('\n');
  assert.equal(looksLikeErmittlungsschreiben(letter), true);
  assert.equal(extractAktenzeichen(letter), 'TSI19-202507240145-E15');
});

test('header search treats classic and spaced Aktenzeichen as reference queries', () => {
  assert.equal(looksLikeAktenzeichenQuery('TSIITF-202406140192-E15'), true);
  assert.equal(looksLikeAktenzeichenQuery('TSI19 - 2025 0724 0145-E15'), true);
  assert.equal(looksLikeAktenzeichenQuery('TSII2-202406070163-A'), true);
  assert.equal(looksLikeAktenzeichenQuery('202507240145'), true);
  assert.equal(looksLikeAktenzeichenQuery('Ayelet Kaplan'), false);
});
