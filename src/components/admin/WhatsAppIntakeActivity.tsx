import React from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ExternalLink, MessageCircle } from 'lucide-react';

type ActivityJob = {
  id: string;
  dataset?: string;
  attempt_count?: number;
  retry_limit?: number;
  last_error?: string | null;
  friendlyError?: string;
  displayName?: string;
  displayPhone?: string;
  inquirySummary?: string | null;
  lastInboundPreview?: string;
  lastInboundAt?: string | null;
  updated_at?: string;
  chatPath?: string | null;
  lifecycle?: string | null;
  phone?: string | null;
  failureCount?: number;
};

type ActivityRow = {
  id: string;
  dataset?: string;
  action?: string;
  friendlyAction?: string;
  displayName?: string;
  displayPhone?: string;
  inquirySummary?: string | null;
  classification?: string | null;
  lifecycle?: string | null;
  created_at?: string;
  chatPath?: string | null;
  model_version?: string | null;
  phone?: string | null;
  turnCount?: number;
};

function clientKey(row: { phone?: string | null; displayPhone?: string; id: string }) {
  return String(row.phone || row.displayPhone || row.id).replace(/\D/g, '') || row.id;
}

function uniqueClients<T extends { phone?: string | null; displayPhone?: string; id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const next: T[] = [];
  for (const row of rows) {
    const key = clientKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(row);
  }
  return next;
}

function formatWhen(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ChatLink({
  path,
  label,
}: {
  path?: string | null;
  label: string;
}) {
  const navigate = useNavigate();
  if (!path) return null;
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-content hover:brightness-110"
      onClick={() => navigate(path)}
    >
      <ExternalLink className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

const WhatsAppIntakeActivity: React.FC<{
  failedJobs: ActivityJob[];
  audit: ActivityRow[];
}> = ({ failedJobs, audit }) => {
  const navigate = useNavigate();
  const uniqueFailedJobs = uniqueClients(failedJobs);
  const uniqueAudit = uniqueClients(audit);
  const needsPerson = uniqueAudit.filter((row) => row.lifecycle === 'ready_for_review' || row.lifecycle === 'human_owned').length;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-base-200 bg-base-100 px-4 py-3 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Clients with failed jobs</p>
          <p className="mt-1 text-2xl font-bold">{uniqueFailedJobs.length}</p>
        </div>
        <div className="rounded-2xl border border-base-200 bg-base-100 px-4 py-3 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Clients with recent activity</p>
          <p className="mt-1 text-2xl font-bold">{uniqueAudit.length}</p>
        </div>
        <div className="rounded-2xl border border-base-200 bg-base-100 px-4 py-3 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Clients who need a person</p>
          <p className="mt-1 text-2xl font-bold">{needsPerson}</p>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-2xl border border-base-200 bg-base-100 shadow-sm">
          <div className="border-b border-base-200 px-4 py-3">
            <h3 className="font-semibold">Failed jobs</h3>
            <p className="text-sm text-gray-500">Open the original chat to see what the client wrote and take over.</p>
          </div>
          <div className="max-h-[36rem] space-y-3 overflow-auto p-4">
            {uniqueFailedJobs.length === 0 ? (
              <p className="text-sm text-gray-500">No failed jobs</p>
            ) : uniqueFailedJobs.map((job) => (
              <article key={job.id} className="rounded-2xl border border-red-100 bg-red-50/60 p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-gray-900">{job.displayName || 'Unknown contact'}</p>
                    <p className="text-sm text-gray-600">{job.displayPhone || 'No phone number'}</p>
                  </div>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold uppercase text-red-700">
                    {job.dataset === 'test' ? 'Test' : 'Production'}
                  </span>
                </div>
                <p className="mt-2 flex items-start gap-2 text-sm text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{job.friendlyError || job.last_error || 'The intake job failed.'}</span>
                </p>
                {job.last_error && job.friendlyError && job.last_error !== job.friendlyError && (
                  <p className="mt-1 pl-6 text-xs text-gray-500">Technical detail: {job.last_error}</p>
                )}
                {job.inquirySummary && (
                  <p className="mt-2 text-sm text-gray-700">{job.inquirySummary}</p>
                )}
                {job.lastInboundPreview && (
                  <p className="mt-1 text-xs text-gray-500">Last client message: {job.lastInboundPreview}</p>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-gray-500">
                    {formatWhen(job.updated_at)}
                    {job.attempt_count ? ` · ${job.attempt_count}/${job.retry_limit || job.attempt_count} attempts` : ''}
                    {job.lifecycle ? ` · ${job.lifecycle.replace(/_/g, ' ')}` : ''}
                    {job.failureCount && job.failureCount > 1 ? ` · ${job.failureCount} failed turns` : ''}
                  </p>
                  <ChatLink path={job.chatPath} label="Open chat" />
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-base-200 bg-base-100 shadow-sm">
          <div className="border-b border-base-200 px-4 py-3">
            <h3 className="font-semibold">Recent activity</h3>
            <p className="text-sm text-gray-500">One latest row per client, with a shortcut back to the chat.</p>
          </div>
          <div className="max-h-[36rem] space-y-3 overflow-auto p-4">
            {uniqueAudit.length === 0 ? (
              <p className="text-sm text-gray-500">No activity yet</p>
            ) : uniqueAudit.map((row) => (
              <button
                key={row.id}
                type="button"
                className="w-full rounded-2xl border border-base-200 bg-base-100 p-3 text-left hover:border-primary/30 hover:bg-primary/5"
                onClick={() => row.chatPath && navigate(row.chatPath)}
                disabled={!row.chatPath}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-gray-900">{row.displayName || 'Unknown contact'}</p>
                    <p className="text-sm text-gray-600">{row.displayPhone || 'No phone number'}</p>
                  </div>
                  <MessageCircle className="h-4 w-4 shrink-0 text-primary" />
                </div>
                <p className="mt-2 text-sm text-gray-800">{row.friendlyAction || row.action}</p>
                {row.inquirySummary && (
                  <p className="mt-1 line-clamp-2 text-xs text-gray-500">{row.inquirySummary}</p>
                )}
                <p className="mt-2 text-xs text-gray-500">
                  {formatWhen(row.created_at)}
                  {row.dataset === 'test' ? ' · Test' : ''}
                  {row.model_version ? ` · ${row.model_version}` : ''}
                  {row.turnCount && row.turnCount > 1 ? ` · ${row.turnCount} turns` : ''}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default WhatsAppIntakeActivity;
