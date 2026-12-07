const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { distinctApplicantReferences } = require('./smartScanAktenzeichen');
const {
  namesLikelyMatch,
  planSheetReferenceUpdates,
} = require('./smartScanCaseSheetReferences');

describe('distinctApplicantReferences', () => {
  it('returns nothing when every applicant has the same number', () => {
    const rows = distinctApplicantReferences([
      { name: 'Tom Kaplan', referenceNumber: 'TSI19-202507240145-E15' },
      { name: 'Ayelet Kaplan', referenceNumber: 'TSI19-202507240145-E15' },
    ]);
    assert.deepEqual(rows, []);
  });

  it('returns per-person numbers only when at least two differ', () => {
    const rows = distinctApplicantReferences([
      { name: 'Tom Kaplan', referenceNumber: 'TSI19-202507240145-E15' },
      { name: 'Ayelet Kaplan', referenceNumber: 'TSII2-202406070163-A' },
    ]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].referenceNumber, 'TSI19-202507240145-E15');
    assert.equal(rows[1].referenceNumber, 'TSII2-202406070163-A');
  });
});

describe('planSheetReferenceUpdates', () => {
  const cells = [
    { row_index: 0, col_index: 0, value: 'שם בלועזית' },
    { row_index: 0, col_index: 1, value: 'תעודת לידה' },
    { row_index: 1, col_index: 0, value: 'Tom Yamin Kaplan' },
    { row_index: 1, col_index: 1, value: 'V' },
    { row_index: 2, col_index: 0, value: 'Ayelet Kaplan' },
    { row_index: 2, col_index: 1, value: 'V' },
  ];

  it('creates a Ref column and writes a different number onto each matched applicant', () => {
    const plan = planSheetReferenceUpdates({
      columns: ['A', 'B'],
      cells,
      pairs: [
        { name: 'Yamin Kaplan, Tom', referenceNumber: 'TSI19-202507240145-E15' },
        { name: 'Kaplan, Ayelet', referenceNumber: 'TSII2-202406070163-A' },
      ],
    });
    assert.equal(plan.createdColumn, true);
    assert.equal(plan.columns[2], 'Ref');
    const tom = plan.changes.find((change) => change.row_index === 1);
    const ayelet = plan.changes.find((change) => change.row_index === 2);
    assert.equal(tom.value, 'TSI19-202507240145-E15');
    assert.equal(ayelet.value, 'TSII2-202406070163-A');
  });

  it('uses an existing Ref column and does not overwrite a filled cell', () => {
    const plan = planSheetReferenceUpdates({
      columns: ['שם בלועזית', 'Ref', 'תעודת לידה'],
      cells: [
        { row_index: 0, col_index: 0, value: 'שם בלועזית' },
        { row_index: 0, col_index: 1, value: 'Ref' },
        { row_index: 0, col_index: 2, value: 'תעודת לידה' },
        { row_index: 1, col_index: 0, value: 'Tom Yamin Kaplan' },
        { row_index: 1, col_index: 1, value: 'TSI19-202507240145-E15' },
        { row_index: 1, col_index: 2, value: 'V' },
        { row_index: 2, col_index: 0, value: 'Ayelet Kaplan' },
        { row_index: 2, col_index: 2, value: 'V' },
      ],
      pairs: [
        { name: 'Tom Yamin Kaplan', referenceNumber: 'TSII2-202406070163-A' },
        { name: 'Ayelet Kaplan', referenceNumber: 'TSIITF-202406140192-E15' },
      ],
    });
    assert.equal(plan.createdColumn, false);
    assert.equal(plan.changes.some((change) => change.row_index === 1), false);
    const ayelet = plan.changes.find((change) => change.row_index === 2);
    assert.equal(ayelet.col_index, 1);
    assert.equal(ayelet.value, 'TSIITF-202406140192-E15');
  });

  it('matches German letter order against the Latin sheet name', () => {
    assert.equal(namesLikelyMatch('Yamin Kaplan, Tom', ['Tom Yamin Kaplan']), true);
    assert.equal(namesLikelyMatch('Ayelet Kaplan', ['Passport copy']), false);
  });
});
