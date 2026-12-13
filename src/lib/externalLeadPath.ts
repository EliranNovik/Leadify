/** Path for the external-user lead page (full page, not a modal). */
export function externalLeadPath(lead: {
  id?: string | number | null;
  lead_type?: string | null;
}): string {
  const raw = String(lead.id ?? '').trim();
  if (!raw) return '/external-home';
  const isLegacy =
    lead.lead_type === 'legacy' || raw.startsWith('legacy_');
  const id = isLegacy && !raw.startsWith('legacy_') ? `legacy_${raw}` : raw;
  return `/external-leads/${encodeURIComponent(id)}`;
}
