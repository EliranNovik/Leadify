const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  hasSourceNotes,
  formatIntakeSourceNotes,
  intakeSourceNotesPrompt,
} = require('./whatsappIntakeSourceNotes');

describe('whatsapp intake source notes', () => {
  it('ignores empty source rows', () => {
    assert.equal(hasSourceNotes({ remarks: '  ', differences: '' }), false);
    assert.equal(formatIntakeSourceNotes({ source_id: 12, remarks: '', differences: null }), null);
    assert.equal(intakeSourceNotesPrompt(null), '');
  });

  it('formats remarks and differences for the intake prompt', () => {
    const notes = formatIntakeSourceNotes({
      source_id: 44,
      source_name: 'German citizenship landing',
      remarks: 'These leads already chose German citizenship on the form.',
      differences: 'They usually write in English and already named a relative.',
    });
    assert.equal(notes.sourceId, 44);
    assert.equal(notes.sourceName, 'German citizenship landing');
    const prompt = intakeSourceNotesPrompt(notes);
    assert.match(prompt, /LEAD SOURCE NOTES/);
    assert.match(prompt, /already chose German citizenship/);
    assert.match(prompt, /usually write in English/);
    assert.match(prompt, /Do not mention the source name/);
  });
});
