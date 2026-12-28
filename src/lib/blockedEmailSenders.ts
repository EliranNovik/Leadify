import { supabase } from './supabase';
import { isMissingEmailLeadsRelation } from './emailLeadsArchive';

function normalizeSenderEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

let cachedBlockedSenders = new Set<string>();
let loadPromise: Promise<Set<string>> | null = null;

export function getCachedBlockedEmailSenders(): Set<string> {
  return cachedBlockedSenders;
}

export function rememberBlockedEmailSender(senderEmail: string): void {
  const email = normalizeSenderEmail(senderEmail);
  if (email) cachedBlockedSenders.add(email);
}

export async function fetchBlockedEmailSenders(): Promise<Set<string>> {
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const { data, error } = await supabase
      .from('blocked_email_senders')
      .select('sender_email');

    if (error) {
      if (!isMissingEmailLeadsRelation(error)) {
        console.error('Error fetching blocked email senders:', error);
      }
      return cachedBlockedSenders;
    }

    cachedBlockedSenders = new Set(
      (data ?? [])
        .map((row) => normalizeSenderEmail(row.sender_email))
        .filter(Boolean),
    );
    return cachedBlockedSenders;
  })();

  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

export async function blockEmailLeadSender(senderEmail: string, reason = 'blocked from Email Leads'): Promise<void> {
  const email = normalizeSenderEmail(senderEmail);
  const { error } = await supabase.from('blocked_email_senders').upsert(
    {
      sender_email: email,
      reason,
    },
    { onConflict: 'sender_email' },
  );

  if (error) {
    console.error('Error blocking email sender:', error);
    throw error;
  }

  rememberBlockedEmailSender(email);
}
