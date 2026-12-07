function tryParseJsonObject(text) {
  const trimmed = String(text || '')
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  const start = trimmed.indexOf('{');
  if (start < 0) return null;
  const end = trimmed.lastIndexOf('}');
  if (end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* truncated — try the first complete documents row below */
    }
  }
  const docsAt = trimmed.search(/"documents"\s*:\s*\[/);
  if (docsAt < 0) return null;
  const arrayStart = trimmed.indexOf('[', docsAt);
  if (arrayStart < 0) return null;
  const firstObjStart = trimmed.indexOf('{', arrayStart);
  if (firstObjStart < 0) return null;
  let depth = 0;
  for (let i = firstObjStart; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const row = JSON.parse(trimmed.slice(firstObjStart, i + 1));
          return { documents: [row], splitUncertain: true, notes: 'Recovered from truncated model JSON' };
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

module.exports = { tryParseJsonObject };
