import { supabase } from './supabase';
import type { DocumentIndexRow, DocumentIndexSource } from './documentIndex';

export type DocumentLockHolder = {
  employee_id: number;
  lock_token: string;
  expires_at: string;
  mine: boolean;
} | null;

function rpcMessage(error: { message?: string; code?: string } | null, fallback: string) {
  if (error?.code === '55P03' || /locked by another/i.test(error?.message || '')) {
    return 'This document is open on another computer. Try again when they close it.';
  }
  return error?.message || fallback;
}

export async function documentEngineSoftDelete(row: Pick<DocumentIndexRow, 'source' | 'row_id'>) {
  const { error } = await supabase.rpc('document_engine_soft_delete', {
    p_source: row.source,
    p_row_id: String(row.row_id),
  });
  if (error) throw new Error(rpcMessage(error, 'Could not delete this document'));
}

export async function documentEngineRename(
  row: Pick<DocumentIndexRow, 'source' | 'row_id'>,
  fileName: string,
) {
  const { data, error } = await supabase.rpc('document_engine_rename', {
    p_source: row.source,
    p_row_id: String(row.row_id),
    p_file_name: fileName,
  });
  if (error) throw new Error(rpcMessage(error, 'Could not rename this document'));
  return String((data as { file_name?: string } | null)?.file_name || fileName);
}

export async function documentEngineLockHolder(
  source: DocumentIndexSource,
  rowId: string,
): Promise<DocumentLockHolder> {
  const { data, error } = await supabase.rpc('document_engine_lock_holder', {
    p_source: source,
    p_row_id: String(rowId),
  });
  if (error) throw new Error(rpcMessage(error, 'Could not read the lock'));
  return (data as DocumentLockHolder) || null;
}

export async function documentEngineLockAcquire(
  source: DocumentIndexSource,
  rowId: string,
  token: string,
  seconds = 600,
) {
  const { error } = await supabase.rpc('document_engine_lock_acquire', {
    p_source: source,
    p_row_id: String(rowId),
    p_token: token,
    p_seconds: seconds,
  });
  if (error) throw new Error(rpcMessage(error, 'Could not lock this document'));
}

export async function documentEngineLockRelease(
  source: DocumentIndexSource,
  rowId: string,
  token?: string | null,
) {
  const { error } = await supabase.rpc('document_engine_lock_release', {
    p_source: source,
    p_row_id: String(rowId),
    p_token: token || null,
  });
  if (error) throw new Error(rpcMessage(error, 'Could not unlock this document'));
}

export async function documentEngineRestore(source: string, rowId: string) {
  const { error } = await supabase.rpc('document_engine_restore', {
    p_source: source,
    p_row_id: String(rowId),
  });
  if (error) throw new Error(error.message || 'Could not restore');
}
