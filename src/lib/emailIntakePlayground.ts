export function emailPlaygroundSubject(subject: string | null | undefined, fallback = 'Immigration inquiry'): string {
  return String(subject || '').trim() || fallback;
}

export function emailPlaygroundReplySubject(subject: string | null | undefined): string {
  const value = emailPlaygroundSubject(subject);
  return /^re:/i.test(value) ? value : `Re: ${value}`;
}
