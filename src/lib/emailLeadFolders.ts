import { supabase } from './supabase';
import { isMissingEmailLeadsRelation } from './emailLeadsArchive';

export type EmailLeadFolder = {
  id: string;
  name: string;
  sort_order: number;
};

function normalizeSenderEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export async function fetchEmailLeadFolders(): Promise<EmailLeadFolder[]> {
  const { data, error } = await supabase
    .from('email_lead_folders')
    .select('id, name, sort_order')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    if (isMissingEmailLeadsRelation(error)) return [];
    console.error('Error fetching email lead folders:', error);
    throw error;
  }

  return (data ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name || '').trim(),
    sort_order: Number(row.sort_order) || 0,
  })).filter((folder) => folder.id && folder.name);
}

export async function fetchEmailLeadFolderItems(): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from('email_lead_folder_items')
    .select('sender_email, folder_id');

  if (error) {
    if (isMissingEmailLeadsRelation(error)) return new Map();
    console.error('Error fetching email lead folder items:', error);
    throw error;
  }

  const items = new Map<string, string>();
  (data ?? []).forEach((row) => {
    const sender = normalizeSenderEmail(row.sender_email);
    const folderId = String(row.folder_id || '').trim();
    if (sender && folderId) items.set(sender, folderId);
  });
  return items;
}

export async function createEmailLeadFolder(name: string): Promise<EmailLeadFolder> {
  const trimmed = name.trim();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { data, error } = await supabase
    .from('email_lead_folders')
    .insert({
      name: trimmed,
      created_by: session?.user?.id ?? null,
    })
    .select('id, name, sort_order')
    .single();

  if (error) {
    console.error('Error creating email lead folder:', error);
    throw error;
  }

  return {
    id: String(data.id),
    name: String(data.name || trimmed),
    sort_order: Number(data.sort_order) || 0,
  };
}

export async function renameEmailLeadFolder(folderId: string, name: string): Promise<EmailLeadFolder> {
  const trimmed = name.trim();
  const { data, error } = await supabase
    .from('email_lead_folders')
    .update({ name: trimmed })
    .eq('id', folderId)
    .select('id, name, sort_order')
    .single();

  if (error) {
    console.error('Error renaming email lead folder:', error);
    throw error;
  }

  return {
    id: String(data.id),
    name: String(data.name || trimmed),
    sort_order: Number(data.sort_order) || 0,
  };
}

export async function moveEmailLeadToFolder(senderEmail: string, folderId: string | null): Promise<void> {
  const email = normalizeSenderEmail(senderEmail);
  if (!folderId) {
    const { error } = await supabase
      .from('email_lead_folder_items')
      .delete()
      .eq('sender_email', email);
    if (error) {
      console.error('Error moving email lead back to inbox:', error);
      throw error;
    }
    return;
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { error } = await supabase.from('email_lead_folder_items').upsert(
    {
      sender_email: email,
      folder_id: folderId,
      moved_at: new Date().toISOString(),
      moved_by: session?.user?.id ?? null,
    },
    { onConflict: 'sender_email' },
  );

  if (error) {
    console.error('Error moving email lead to folder:', error);
    throw error;
  }
}
