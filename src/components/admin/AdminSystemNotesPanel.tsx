import React, { useCallback, useEffect, useState } from 'react';
import { ExclamationTriangleIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { supabase } from '../../lib/supabase';

export type AdminSystemNote = {
  id: number;
  kind: string;
  title: string;
  body: string;
  severity: string;
  failed_count: number | null;
  outbound_count: number | null;
  sample_error: string | null;
  created_at: string;
  updated_at: string;
  status: string;
};

export async function fetchOpenAdminSystemNotes(): Promise<AdminSystemNote[]> {
  const { data, error } = await supabase
    .from('admin_system_notes')
    .select(
      'id, kind, title, body, severity, failed_count, outbound_count, sample_error, created_at, updated_at, status',
    )
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(10);

  if (error) throw error;
  return (data || []) as AdminSystemNote[];
}

export async function acknowledgeAdminSystemNote(id: number): Promise<void> {
  const { data: sessionData } = await supabase.auth.getUser();
  const { error } = await supabase
    .from('admin_system_notes')
    .update({
      status: 'acknowledged',
      acknowledged_at: new Date().toISOString(),
      acknowledged_by: sessionData.user?.id || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('status', 'open');

  if (error) throw error;
}

const AdminSystemNotesPanel: React.FC = () => {
  const [notes, setNotes] = useState<AdminSystemNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await fetchOpenAdminSystemNotes();
      setNotes(rows);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/admin_system_notes/i.test(message)) {
        console.error('Failed to load admin system notes:', error);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const dismiss = async (id: number) => {
    setBusyId(id);
    try {
      await acknowledgeAdminSystemNote(id);
      setNotes((prev) => prev.filter((note) => note.id !== id));
    } catch (error) {
      console.error('Failed to acknowledge admin note:', error);
    } finally {
      setBusyId(null);
    }
  };

  if (loading || notes.length === 0) return null;

  return (
    <div className="w-full max-w-5xl mx-auto mb-8 px-2 sm:px-3 md:px-0 space-y-3">
      {notes.map((note) => {
        const critical = note.severity === 'critical';
        return (
          <div
            key={note.id}
            className={`rounded-2xl border shadow-sm p-4 sm:p-5 ${
              critical
                ? 'bg-red-50 border-red-200 text-red-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-3">
              <ExclamationTriangleIcon
                className={`h-6 w-6 shrink-0 mt-0.5 ${critical ? 'text-red-600' : 'text-amber-600'}`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base sm:text-lg font-semibold leading-snug">{note.title}</h3>
                  <button
                    type="button"
                    onClick={() => void dismiss(note.id)}
                    disabled={busyId === note.id}
                    className={`rounded-lg p-1.5 shrink-0 ${
                      critical ? 'hover:bg-red-100 text-red-700' : 'hover:bg-amber-100 text-amber-800'
                    } disabled:opacity-50`}
                    title="Dismiss this note"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
                {(note.failed_count != null || note.outbound_count != null) && (
                  <p className="text-sm font-medium mt-1">
                    {note.failed_count ?? 0} failed
                    {note.outbound_count != null ? ` of ${note.outbound_count} outgoing` : ''} in the last
                    window
                  </p>
                )}
                <p className="text-sm whitespace-pre-wrap mt-2 leading-relaxed opacity-90">{note.body}</p>
                <p className="text-xs mt-3 opacity-70">
                  Updated {new Date(note.updated_at || note.created_at).toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default AdminSystemNotesPanel;
