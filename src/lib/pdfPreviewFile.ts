export function isPdfFile(filename: string | null | undefined, mimeType?: string | null): boolean {
  const name = String(filename || '').trim().toLowerCase();
  const mime = String(mimeType || '').trim().toLowerCase();
  return name.endsWith('.pdf') || mime === 'application/pdf' || mime.includes('pdf');
}
