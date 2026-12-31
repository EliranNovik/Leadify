function trimText(value) {
  const text = String(value || '').trim();
  return text || null;
}

function hasSourceNotes(row) {
  return Boolean(trimText(row?.remarks) || trimText(row?.differences));
}

function formatIntakeSourceNotes(row) {
  if (!hasSourceNotes(row)) return null;
  const notes = {
    sourceId: Number(row.source_id || row.id) || null,
    sourceName: trimText(row.source_name || row.name),
    remarks: trimText(row.remarks),
    differences: trimText(row.differences),
  };
  if (!notes.sourceId && !notes.sourceName && !notes.remarks && !notes.differences) return null;
  return notes;
}

function intakeSourceNotesPrompt(row) {
  const notes = formatIntakeSourceNotes(row);
  if (!notes) return '';
  return [
    `LEAD SOURCE NOTES: ${JSON.stringify(notes)}`,
    'Use these source remarks and differences for this inquiry. They describe how this landing source typically differs and what is already known from that source.',
    'Do not mention the source name, a campaign, or these internal notes to the client.',
    'If a source note conflicts with something the client already said, the client answer wins.',
  ].join(' ');
}

module.exports = {
  hasSourceNotes,
  formatIntakeSourceNotes,
  intakeSourceNotesPrompt,
};
