import { supabase } from './supabase';

function normalizeSenderEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export function isMissingEmailLeadsRelation(error: { code?: string; message?: string } | null | undefined): boolean {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message.includes('does not exist') ||
    message.includes('schema cache')
  );
}

export async function fetchArchivedEmailLeadSenders(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('email_leads_archive')
    .select('sender_email');

  if (error) {
    if (isMissingEmailLeadsRelation(error)) return new Set();
    console.error('Error fetching archived email leads:', error);
    throw error;
  }

  return new Set(
    (data ?? [])
      .map((row) => normalizeSenderEmail(row.sender_email))
      .filter(Boolean),
  );
}

export async function archiveEmailLeadSender(senderEmail: string): Promise<void> {
  const email = normalizeSenderEmail(senderEmail);
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { error } = await supabase.from('email_leads_archive').upsert(
    {
      sender_email: email,
      archived_at: new Date().toISOString(),
      archived_by: session?.user?.id ?? null,
    },
    { onConflict: 'sender_email' },
  );

  if (error) {
    console.error('Error archiving email lead:', error);
    throw error;
  }
}

export async function unarchiveEmailLeadSender(senderEmail: string): Promise<void> {
  const { error } = await supabase
    .from('email_leads_archive')
    .delete()
    .eq('sender_email', normalizeSenderEmail(senderEmail));

  if (error) {
    console.error('Error restoring email lead from archive:', error);
    throw error;
  }
}
