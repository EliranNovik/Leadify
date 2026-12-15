export function summaryLines(summary: string): string[] {
  const lines = summary
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z\u0590-\u05FF])|;\s+|,\s+but\s+/i)
    .map((part) => part.trim().replace(/^[,\s]+/, '').replace(/\.\s*$/, ''))
    .filter((part) => part.length > 1);
  return lines.map((part) => part.charAt(0).toUpperCase() + part.slice(1));
}
