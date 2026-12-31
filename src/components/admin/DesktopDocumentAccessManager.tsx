import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  ArrowPathIcon,
  ArrowUpTrayIcon,
  ArrowsRightLeftIcon,
  DocumentPlusIcon,
  EllipsisVerticalIcon,
  FolderPlusIcon,
  FunnelIcon,
  LockClosedIcon,
  MagnifyingGlassIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import {
  fetchDesktopDriveActivity,
  fetchDesktopDriveEmployees,
  fetchDesktopDriveStatus,
  fetchDesktopDriveTrash,
  desktopDriveOnboardingSheet,
  mountainDuckBookmarkXml,
  restoreDesktopDriveTrash,
  revokeDesktopDriveAccess,
  saveDesktopDriveAccess,
  viewDesktopDrivePassword,
  type DesktopDriveActivityRow,
  type DesktopDriveEmployeeRow,
  type DesktopDriveIssuedAccess,
  type DesktopDriveTrashRow,
} from '../../lib/desktopDriveAdminApi';

type AccessFilter = 'all' | 'on' | 'off';
type FlagFilter = 'all' | 'yes' | 'no';
type EmployeeFilter = 'active' | 'inactive' | 'all';

function isAccessOn(row: DesktopDriveEmployeeRow) {
  return Boolean(row.credential?.enabled && !row.credential?.revoked_at);
}

function decodeDriveText(value: string) {
  let current = value;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(current.replace(/\+/g, ' '));
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

function drivePathSegments(path: string | null | undefined) {
  if (!path) return [];
  return decodeDriveText(path)
    .replace(/^\/dav\/?/i, '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
}

function formatWhen(iso: string | null | undefined) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleString();
}

const SOURCE_LABEL: Record<string, string> = {
  lead: 'Cases',
  office: 'Office',
  personal: 'My space',
  staff_meeting: 'Meetings',
};

function trashLocation(item: DesktopDriveTrashRow) {
  const space = SOURCE_LABEL[item.source] || item.source || 'Drive';
  if (item.source === 'lead' && item.scope_key) return `${space} · ${item.scope_key}`;
  if (item.scope_key) return `${space} · ${item.scope_key}`;
  return space;
}

const ACTIVITY_COPY: Record<string, { title: string; hint: string }> = {
  put: { title: 'Saved a file', hint: 'Uploaded or overwritten from Mountain Duck' },
  mkcol: { title: 'Created a folder', hint: 'New folder on the desktop drive' },
  delete: { title: 'Moved to trash', hint: 'Can be restored from Trash until permanently cleared' },
  'delete-folder': { title: 'Deleted a folder', hint: 'Folder was sent to trash' },
  restore: { title: 'Restored a file', hint: 'Brought back from trash' },
  replace: { title: 'Saved a new version', hint: 'Office save replaced the previous file' },
  rename: { title: 'Renamed a file', hint: 'File name changed' },
  move: { title: 'Moved a file', hint: 'Stayed in the same case or space' },
  copy: { title: 'Copied a file', hint: 'A copy was created on the drive' },
  lock: { title: 'Locked for editing', hint: 'Word or Excel is holding this file' },
  unlock: { title: 'Unlocked', hint: 'Editing lock released' },
};

function activitySummary(item: DesktopDriveActivityRow, employeeName: string | null) {
  const copy = ACTIVITY_COPY[item.verb] || {
    title: item.verb,
    hint: 'Desktop drive action',
  };
  const segments = drivePathSegments(item.path);
  const fromPath = segments[segments.length - 1] || '';
  const fromDetail = decodeDriveText(item.detail || '');
  const leaf =
    fromPath ||
    (fromDetail && fromDetail !== 'root' && fromDetail !== 'trash' && /[./ \u0590-\u05FF]/.test(fromDetail)
      ? fromDetail
      : null);
  const location = segments.slice(0, -1).join(' / ') || SOURCE_LABEL[item.source || ''] || null;
  return {
    title: copy.title,
    hint: copy.hint,
    leaf: leaf && leaf !== 'root' && leaf !== 'trash' ? leaf : null,
    location,
    who: employeeName || 'Someone',
    ok: item.result === 'ok',
    when: formatWhen(item.created_at),
    whenFull: item.created_at ? new Date(item.created_at).toLocaleString() : '',
  };
}

function activityIcon(verb: string) {
  if (verb === 'mkcol') return FolderPlusIcon;
  if (verb === 'put' || verb === 'replace') return ArrowUpTrayIcon;
  if (verb === 'move' || verb === 'copy') return ArrowsRightLeftIcon;
  if (verb === 'delete' || verb === 'delete-folder') return TrashIcon;
  if (verb === 'restore') return ArrowPathIcon;
  if (verb === 'lock' || verb === 'unlock') return LockClosedIcon;
  return DocumentPlusIcon;
}

function downloadText(filename: string, contents: string) {
  const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function DesktopDocumentAccessManager() {
  const [rows, setRows] = useState<DesktopDriveEmployeeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<{ jwtMode: string; jwtReady: boolean; host?: { hostname: string; port: string; path: string } } | null>(null);
  const [activity, setActivity] = useState<DesktopDriveActivityRow[]>([]);
  const [trash, setTrash] = useState<DesktopDriveTrashRow[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [issued, setIssued] = useState<DesktopDriveIssuedAccess[] | null>(null);
  const issuedRef = useRef<HTMLDivElement | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [rowMenu, setRowMenu] = useState<{ employeeId: number; top: number; left: number } | null>(null);
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [employeeFilter, setEmployeeFilter] = useState<EmployeeFilter>('active');
  const [accessFilter, setAccessFilter] = useState<AccessFilter>('all');
  const [writeFilter, setWriteFilter] = useState<FlagFilter>('all');
  const [deleteFilter, setDeleteFilter] = useState<FlagFilter>('all');

  const filtersActive =
    employeeFilter !== 'active' || accessFilter !== 'all' || writeFilter !== 'all' || deleteFilter !== 'all';

  const visibleRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (employeeFilter === 'active' && !row.active) return false;
      if (employeeFilter === 'inactive' && row.active) return false;
      if (accessFilter === 'on' && !isAccessOn(row)) return false;
      if (accessFilter === 'off' && isAccessOn(row)) return false;
      if (writeFilter === 'yes' && !row.credential?.can_write) return false;
      if (writeFilter === 'no' && row.credential?.can_write) return false;
      if (deleteFilter === 'yes' && !row.credential?.can_delete) return false;
      if (deleteFilter === 'no' && row.credential?.can_delete) return false;
      if (!term) return true;
      const haystack = [row.name, row.email, row.credential?.username]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [rows, search, employeeFilter, accessFilter, writeFilter, deleteFilter]);

  const selectedVisibleRows = useMemo(
    () => visibleRows.filter((row) => selectedIds.has(row.employeeId)),
    [visibleRows, selectedIds],
  );
  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((row) => selectedIds.has(row.employeeId));
  const someVisibleSelected = visibleRows.some((row) => selectedIds.has(row.employeeId));
  const actionsBusy = busyId !== null || bulkBusy;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [employeeRows, driveStatus, activityRows, trashRows] = await Promise.all([
        fetchDesktopDriveEmployees(),
        fetchDesktopDriveStatus(),
        fetchDesktopDriveActivity().catch(() => [] as DesktopDriveActivityRow[]),
        fetchDesktopDriveTrash().catch(() => [] as DesktopDriveTrashRow[]),
      ]);
      setRows(employeeRows);
      setStatus(driveStatus);
      setActivity(activityRows);
      setTrash(Array.isArray(trashRows) ? trashRows : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load desktop access');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!issued) return;
    issuedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [issued]);

  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [rowMenu]);

  const save = async (
    row: DesktopDriveEmployeeRow,
    patch: { enabled?: boolean; canWrite?: boolean; canDelete?: boolean; rotatePassword?: boolean },
  ) => {
    setBusyId(row.employeeId);
    try {
      const result = await saveDesktopDriveAccess({
        employeeId: row.employeeId,
        enabled: patch.enabled ?? row.credential?.enabled ?? true,
        canWrite: patch.canWrite ?? row.credential?.can_write ?? true,
        canDelete: patch.canDelete ?? row.credential?.can_delete ?? false,
        rotatePassword: patch.rotatePassword === true,
      });
      if (result.password) {
        setIssued([
          {
            employeeId: row.employeeId,
            name: row.name,
            username: result.username,
            password: result.password,
            bookmark: result.bookmark,
            onboarding: result.onboarding,
          },
        ]);
        toast.success('App password generated — copy it now, or view it later from this page');
      } else if (patch.rotatePassword) {
        toast.error('The new password was not returned. Click Rotate password again.');
      } else {
        toast.success('Desktop access updated');
      }
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save');
    } finally {
      setBusyId(null);
    }
  };

  const viewPassword = async (row: DesktopDriveEmployeeRow) => {
    setBusyId(row.employeeId);
    try {
      const result = await viewDesktopDrivePassword(row.employeeId);
      setIssued([
        {
          employeeId: row.employeeId,
          name: row.name,
          username: result.username,
          password: result.password,
          bookmark: result.bookmark,
          onboarding: result.onboarding,
        },
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not view password');
    } finally {
      setBusyId(null);
    }
  };

  const revoke = async (row: DesktopDriveEmployeeRow) => {
    setBusyId(row.employeeId);
    try {
      await revokeDesktopDriveAccess(row.employeeId);
      toast.success('Desktop access revoked');
      await reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not revoke');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSelected = (employeeId: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        visibleRows.forEach((row) => next.delete(row.employeeId));
      } else {
        visibleRows.forEach((row) => next.add(row.employeeId));
      }
      return next;
    });
  };

  const runBulk = async (
    action: 'enable' | 'readOnly' | 'write',
  ) => {
    const selected = selectedVisibleRows;
    if (!selected.length) {
      toast.error('Select at least one employee');
      return;
    }

    const targets =
      action === 'enable'
        ? selected.filter((row) => row.active && !isAccessOn(row))
        : selected.filter((row) => isAccessOn(row));

    if (!targets.length) {
      toast.error(
        action === 'enable'
          ? 'Select active employees whose access is off'
          : 'Select employees whose access is on',
      );
      return;
    }

    const skipped = selected.length - targets.length;
    const confirmText =
      action === 'enable'
        ? `Enable desktop access for ${targets.length} employee${targets.length === 1 ? '' : 's'}? Each will get a new app password.`
        : action === 'readOnly'
          ? `Set ${targets.length} employee${targets.length === 1 ? '' : 's'} to read only?`
          : `Allow write for ${targets.length} employee${targets.length === 1 ? '' : 's'}?`;
    if (!window.confirm(skipped ? `${confirmText}\n\n${skipped} selected employee${skipped === 1 ? '' : 's'} will be skipped.` : confirmText)) {
      return;
    }

    setBulkBusy(true);
    const issuedRows: DesktopDriveIssuedAccess[] = [];
    let failed = 0;
    try {
      for (const row of targets) {
        try {
          const result = await saveDesktopDriveAccess({
            employeeId: row.employeeId,
            enabled: true,
            canWrite: action === 'readOnly' ? false : action === 'write' ? true : (row.credential?.can_write ?? true),
            canDelete: row.credential?.can_delete ?? false,
            rotatePassword: action === 'enable',
          });
          if (action === 'enable' && result.password) {
            issuedRows.push({
              employeeId: row.employeeId,
              name: row.name,
              username: result.username,
              password: result.password,
              bookmark: result.bookmark,
              onboarding: result.onboarding,
            });
          }
        } catch {
          failed += 1;
        }
      }
      if (issuedRows.length) setIssued(issuedRows);
      if (failed) {
        toast.error(`${failed} employee${failed === 1 ? '' : 's'} could not be updated`);
      } else if (action === 'enable') {
        toast.success(
          issuedRows.length
            ? `Enabled ${issuedRows.length} employee${issuedRows.length === 1 ? '' : 's'} — copy the app passwords now`
            : 'Desktop access enabled',
        );
      } else {
        toast.success(action === 'readOnly' ? 'Selected employees are read only' : 'Write enabled for selected employees');
      }
      setSelectedIds(new Set());
      await reload();
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-6 p-4">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">Desktop Document Access</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Employees mount Leadify Documents with Mountain Duck (WebDAV). They use a generated app
          password, not the CRM login. Desktop delete stays off until you enable it; deleted files
          go to trash.
        </p>
        {status && (
          <p className="mt-2 text-xs text-slate-500">
            JWT mode: {status.jwtMode}
            {status.host ? ` · ${status.host.hostname}:${status.host.port}${status.host.path}` : ''}
            {!status.jwtReady ? ' · set SUPABASE_JWT_SECRET on the backend if listings fail' : ''}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="input input-bordered flex w-72 max-w-full items-center gap-2 bg-white">
          <MagnifyingGlassIcon className="h-5 w-5 shrink-0 text-slate-400" />
          <input
            type="search"
            className="grow"
            placeholder="Search name, email, or username"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search employees"
          />
          {search ? (
            <button
              type="button"
              className="btn btn-ghost btn-xs btn-circle"
              aria-label="Clear the search"
              onClick={() => setSearch('')}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          ) : null}
        </label>
        <div className="relative">
        <button
          type="button"
          className={`btn btn-outline ${filtersActive || filtersOpen ? 'btn-primary' : ''}`}
          aria-label="Filter employees"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <FunnelIcon className="h-5 w-5" />
          Filter
          {filtersActive ? <span className="badge badge-primary badge-sm">On</span> : null}
        </button>
        {filtersOpen ? (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setFiltersOpen(false)} />
            <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-semibold">Filters</p>
                {filtersActive ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => {
                      setEmployeeFilter('active');
                      setAccessFilter('all');
                      setWriteFilter('all');
                      setDeleteFilter('all');
                    }}
                  >
                    Clear
                  </button>
                ) : null}
              </div>
              <label className="form-control mb-3">
                <span className="label-text mb-1 text-xs">Employees</span>
                <select
                  className="select select-bordered select-sm"
                  value={employeeFilter}
                  onChange={(event) => setEmployeeFilter(event.target.value as EmployeeFilter)}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Non-active</option>
                  <option value="all">All</option>
                </select>
              </label>
              <label className="form-control mb-3">
                <span className="label-text mb-1 text-xs">Access</span>
                <select
                  className="select select-bordered select-sm"
                  value={accessFilter}
                  onChange={(event) => setAccessFilter(event.target.value as AccessFilter)}
                >
                  <option value="all">All</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </label>
              <label className="form-control mb-3">
                <span className="label-text mb-1 text-xs">Write</span>
                <select
                  className="select select-bordered select-sm"
                  value={writeFilter}
                  onChange={(event) => setWriteFilter(event.target.value as FlagFilter)}
                >
                  <option value="all">All</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </label>
              <label className="form-control">
                <span className="label-text mb-1 text-xs">Delete</span>
                <select
                  className="select select-bordered select-sm"
                  value={deleteFilter}
                  onChange={(event) => setDeleteFilter(event.target.value as FlagFilter)}
                >
                  <option value="all">All</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </label>
            </div>
          </>
        ) : null}
        </div>
        <span className="text-xs text-slate-500">
          {loading ? 'Loading…' : `${visibleRows.length} of ${rows.length}`}
        </span>
        {selectedVisibleRows.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">
              {selectedVisibleRows.length} selected
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm rounded-full px-4"
              disabled={actionsBusy}
              onClick={() => void runBulk('enable')}
            >
              {bulkBusy ? 'Working…' : 'Enable'}
            </button>
            <button
              type="button"
              className="btn btn-sm rounded-full px-4"
              disabled={actionsBusy}
              onClick={() => void runBulk('readOnly')}
            >
              Read only
            </button>
            <button
              type="button"
              className="btn btn-sm rounded-full px-4"
              disabled={actionsBusy}
              onClick={() => void runBulk('write')}
            >
              Write
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={actionsBusy}
              onClick={() => setSelectedIds(new Set())}
            >
              Clear selection
            </button>
          </div>
        ) : null}
      </div>

      {issued && issued.length > 0 && (
        <div
          ref={issuedRef}
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-amber-900">
              {issued.length === 1
                ? 'App password for Mountain Duck'
                : `App passwords for ${issued.length} employees`}
            </div>
            {issued.length > 1 ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const text = issued
                    .map((item) => `${item.name || item.username}\t${item.username}\t${item.password}`)
                    .join('\n');
                  void navigator.clipboard.writeText(text).then(
                    () => toast.success('All passwords copied'),
                    () => toast.error('Could not copy passwords'),
                  );
                }}
              >
                Copy all
              </button>
            ) : null}
          </div>
          <div className="mt-3 space-y-4">
            {issued.map((item) => (
              <div key={`${item.username}-${item.password}`} className="rounded-lg border border-amber-100 bg-white/70 p-3">
                {item.name ? <div className="mb-2 font-medium text-slate-900">{item.name}</div> : null}
                <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="rounded-lg bg-white px-3 py-2 font-mono text-slate-900">
                    Username: {item.username}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(item.username).then(
                        () => toast.success('Username copied'),
                        () => toast.error('Could not copy username'),
                      );
                    }}
                  >
                    Copy username
                  </button>
                  <div className="rounded-lg bg-white px-3 py-2 font-mono text-base font-semibold tracking-wide text-slate-900">
                    Password: {item.password}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      void navigator.clipboard.writeText(item.password).then(
                        () => toast.success('Password copied'),
                        () => toast.error('Could not copy password'),
                      );
                    }}
                  >
                    Copy password
                  </button>
                </div>
                {issued.length === 1 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        downloadText('Leadify Documents.duck', mountainDuckBookmarkXml(item.username, status?.host))
                      }
                    >
                      Download Mountain Duck bookmark
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        downloadText(
                          'Leadify-Documents-setup.txt',
                          desktopDriveOnboardingSheet(item.username, status?.host),
                        )
                      }
                    >
                      Download setup sheet
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="mt-3">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIssued(null)}>
              Hide
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="table table-sm">
          <thead>
            <tr>
              <th className="w-10">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={allVisibleSelected}
                  ref={(element) => {
                    if (element) element.indeterminate = someVisibleSelected && !allVisibleSelected;
                  }}
                  disabled={loading || visibleRows.length === 0 || actionsBusy}
                  onChange={toggleSelectAllVisible}
                  aria-label="Select all visible employees"
                />
              </th>
              <th>Employee</th>
              <th>Username</th>
              <th>Access</th>
              <th>Write</th>
              <th>Delete</th>
              <th>Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8}>Loading…</td>
              </tr>
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="text-slate-500">
                  No employees match this search.
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => {
                const cred = row.credential;
                const enabled = isAccessOn(row);
                return (
                  <tr key={row.employeeId} className={row.active ? '' : 'opacity-50'}>
                    <td>
                      <input
                        type="checkbox"
                        className="checkbox checkbox-sm"
                        checked={selectedIds.has(row.employeeId)}
                        disabled={actionsBusy}
                        onChange={() => toggleSelected(row.employeeId)}
                        aria-label={`Select ${row.name}`}
                      />
                    </td>
                    <td>
                      <div className="font-medium">{row.name}</div>
                      <div className="text-xs text-slate-500">{row.email || 'No CRM email'}</div>
                    </td>
                    <td className="font-mono text-xs">{cred?.username || '—'}</td>
                    <td>{enabled ? 'On' : row.active ? 'Off' : 'Inactive'}</td>
                    <td>{cred?.can_write ? 'Yes' : 'No'}</td>
                    <td>{cred?.can_delete ? 'Yes' : 'No'}</td>
                    <td className="text-xs">{cred?.last_used_at ? new Date(cred.last_used_at).toLocaleString() : '—'}</td>
                    <td className="w-12 text-right">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs btn-circle"
                        disabled={actionsBusy}
                        aria-label={`Actions for ${row.name}`}
                        aria-expanded={rowMenu?.employeeId === row.employeeId}
                        onClick={(event) => {
                          event.stopPropagation();
                          const rect = event.currentTarget.getBoundingClientRect();
                          const menuHeight = enabled ? 196 : 44;
                          const openUp = rect.bottom + 4 + menuHeight > window.innerHeight;
                          setRowMenu((current) =>
                            current?.employeeId === row.employeeId
                              ? null
                              : {
                                  employeeId: row.employeeId,
                                  top: openUp ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4,
                                  left: Math.max(8, rect.right - 176),
                                },
                          );
                        }}
                      >
                        <EllipsisVerticalIcon className="h-5 w-5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
              <TrashIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-semibold text-slate-900">Trash</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Files deleted from Mountain Duck or the CRM drive land here instead of being erased.
                Restore puts them back in the same case or space. Desktop delete stays off until you
                enable it for someone above, so this list is often empty.
              </p>
            </div>
          </div>
          <div className="max-h-80 overflow-auto">
            {trash.length === 0 ? (
              <div className="rounded-lg bg-slate-50 px-3 py-4 text-sm text-slate-500">
                Nothing in trash. When an employee with delete access removes a document, you can
                bring it back from this list.
              </div>
            ) : (
              trash.map((item) => {
                const key = `${item.source}-${item.row_id}`;
                return (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-3 border-b border-slate-100 py-3 last:border-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-900">
                        {item.file_name || 'Untitled file'}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {trashLocation(item)}
                        {item.deleted_at ? ` · Deleted ${formatWhen(item.deleted_at)}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline shrink-0"
                      disabled={restoringId === key}
                      onClick={() => {
                        setRestoringId(key);
                        void restoreDesktopDriveTrash(item.source, item.row_id)
                          .then(() => {
                            toast.success(`Restored ${item.file_name || 'file'}`);
                            return reload();
                          })
                          .catch((error) => toast.error(error.message))
                          .finally(() => setRestoringId(null));
                      }}
                    >
                      {restoringId === key ? 'Restoring…' : 'Restore'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
              <ArrowPathIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="font-semibold text-slate-900">Recent activity</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                What people did from Mountain Duck or the web drive: saves, new folders, moves, and
                trash. Open a client folder in Finder and save a file to see a row appear here.
              </p>
            </div>
          </div>
          <div className="max-h-80 overflow-auto">
            {activity.length === 0 ? (
              <div className="rounded-lg bg-slate-50 px-3 py-4 text-sm text-slate-500">
                No desktop activity yet. Folder creates and file saves from Mountain Duck are logged
                as soon as they succeed.
              </div>
            ) : (
              activity.map((item) => {
                const employeeName =
                  item.employee_name ||
                  rows.find((row) => row.employeeId === item.employee_id)?.name ||
                  null;
                const summary = activitySummary(item, employeeName);
                const Icon = activityIcon(item.verb);
                return (
                  <div
                    key={item.id}
                    className="flex items-start gap-3 border-b border-slate-100 py-3 last:border-0"
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                        summary.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-slate-900">{summary.title}</p>
                        <span
                          className={`shrink-0 text-[11px] ${
                            summary.ok ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                          title={summary.whenFull}
                        >
                          {summary.ok ? 'OK' : 'Failed'}
                        </span>
                      </div>
                      {summary.leaf ? (
                        <p className="truncate text-sm text-slate-700">{summary.leaf}</p>
                      ) : null}
                      <p className="truncate text-xs text-slate-500">
                        {[summary.location, summary.who, summary.when].filter(Boolean).join(' · ')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{summary.hint}</p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
      {rowMenu && typeof document !== 'undefined'
        ? createPortal(
            (() => {
              const row = rows.find((item) => item.employeeId === rowMenu.employeeId);
              if (!row) return null;
              const cred = row.credential;
              const enabled = isAccessOn(row);
              const itemClass =
                'flex w-full px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50';
              return (
                <div
                  className="fixed z-[80] w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
                  style={{ top: rowMenu.top, left: rowMenu.left }}
                  onClick={(event) => event.stopPropagation()}
                >
                  {!enabled ? (
                    <button
                      type="button"
                      className={itemClass}
                      disabled={actionsBusy || !row.active}
                      onClick={() => {
                        setRowMenu(null);
                        void save(row, { enabled: true, rotatePassword: true });
                      }}
                    >
                      Enable
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={itemClass}
                        disabled={actionsBusy}
                        onClick={() => {
                          setRowMenu(null);
                          void viewPassword(row);
                        }}
                      >
                        View password
                      </button>
                      <button
                        type="button"
                        className={itemClass}
                        disabled={actionsBusy || !row.active}
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Generate a new app password for ${row.name}? The current Mountain Duck password will stop working.`,
                            )
                          ) {
                            return;
                          }
                          setRowMenu(null);
                          void save(row, { enabled: true, rotatePassword: true });
                        }}
                      >
                        Rotate password
                      </button>
                      <button
                        type="button"
                        className={itemClass}
                        disabled={actionsBusy}
                        onClick={() => {
                          setRowMenu(null);
                          void save(row, { canWrite: !cred?.can_write });
                        }}
                      >
                        {cred?.can_write ? 'Read only' : 'Allow write'}
                      </button>
                      <button
                        type="button"
                        className={itemClass}
                        disabled={actionsBusy}
                        onClick={() => {
                          setRowMenu(null);
                          void save(row, { canDelete: !cred?.can_delete });
                        }}
                      >
                        {cred?.can_delete ? 'Disable delete' : 'Allow delete'}
                      </button>
                      <button
                        type="button"
                        className={`${itemClass} text-rose-600`}
                        disabled={actionsBusy}
                        onClick={() => {
                          setRowMenu(null);
                          void revoke(row);
                        }}
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </div>
              );
            })(),
            document.body,
          )
        : null}
    </div>
  );
}
