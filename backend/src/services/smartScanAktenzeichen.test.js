const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  extractAktenzeichen,
  looksLikeCitizenshipApplication,
  looksLikeErmittlungsschreiben,
  looksLikeGermanCitizenshipApplication,
} = require('./smartScanAktenzeichen');

describe('BVA application form vs Ermittlungsschreiben', () => {
  it('does not treat generated Ermittlungsschreiben filenames as Aktenzeichen', () => {
    assert.equal(extractAktenzeichen('GUYROSENERMITTLUNGSSCHREIBEN-20260817-P'), null);
    assert.equal(extractAktenzeichen('Guy_Rosen_Ermittlungsschreiben_2026-08-17.pdf'), null);
  });

  it('classifies the BVA email-consent / Staatsangehörigkeitsverfahren packet as an application', () => {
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

  it('still recognises a BVA receipt letter with Aktenzeichen as Ermittlungsschreiben', () => {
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
});
