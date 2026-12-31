import { buildBackendApiUrl } from './backendApiBase';
import { supabase } from './supabase';

async function accessToken() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in required');
  return token;
}

async function parseJson(response: Response) {
  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};
  if (!response.ok || payload.success === false) {
    throw new Error(payload.error || `Request failed (${response.status})`);
  }
  return payload;
}

async function driveFetch(path: string, init: RequestInit = {}) {
  const token = await accessToken();
  const response = await fetch(buildBackendApiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  return parseJson(response);
}

export type DesktopDriveCredential = {
  id: string;
  employee_id: number;
  username: string;
  enabled: boolean;
  can_write: boolean;
  can_delete: boolean;
  last_used_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  revoked_at: string | null;
  created_at: string;
  password_viewable?: boolean;
};

export type DesktopDriveEmployeeRow = {
  employeeId: number;
  name: string;
  email: string | null;
  active: boolean;
  credential: DesktopDriveCredential | null;
};

export async function fetchDesktopDriveStatus() {
  return driveFetch('/api/admin/desktop-drive/status') as Promise<{
    success: boolean;
    jwtMode: string;
    jwtReady: boolean;
    host: { hostname: string; port: string; path: string; protocol: string };
  }>;
}

export async function fetchDesktopDriveEmployees() {
  const payload = await driveFetch('/api/admin/desktop-drive');
  return (payload.rows || []) as DesktopDriveEmployeeRow[];
}

export type DesktopDriveIssuedAccess = {
  employeeId?: number;
  name?: string;
  username: string;
  password: string;
  bookmark: string;
  onboarding: string;
};

export async function saveDesktopDriveAccess(body: {
  employeeId: number;
  enabled: boolean;
  canWrite: boolean;
  canDelete: boolean;
  rotatePassword?: boolean;
}) {
  return driveFetch('/api/admin/desktop-drive', {
    method: 'POST',
    body: JSON.stringify(body),
  }) as Promise<{
    success: boolean;
    username: string;
    password: string | null;
    bookmark: string;
    onboarding: string;
  }>;
}

export async function viewDesktopDrivePassword(employeeId: number) {
  return driveFetch('/api/admin/desktop-drive/password', {
    method: 'POST',
    body: JSON.stringify({ employeeId }),
  }) as Promise<{
    success: boolean;
    username: string;
    password: string;
    bookmark: string;
    onboarding: string;
    needsRotate?: boolean;
  }>;
}

export async function revokeDesktopDriveAccess(employeeId: number) {
  return driveFetch('/api/admin/desktop-drive/revoke', {
    method: 'POST',
    body: JSON.stringify({ employeeId }),
  });
}

export type DesktopDriveActivityRow = {
  id: number;
  employee_id: number | null;
  employee_name?: string | null;
  verb: string;
  path: string | null;
  source: string | null;
  row_id: string | null;
  result: string;
  detail: string | null;
  created_at: string;
};

export type DesktopDriveTrashRow = {
  source: string;
  row_id: string;
  file_name: string;
  scope_key: string | null;
  deleted_at: string | null;
};

export async function fetchDesktopDriveActivity() {
  const payload = await driveFetch('/api/admin/desktop-drive/activity');
  return (payload.rows || []) as DesktopDriveActivityRow[];
}

export async function fetchDesktopDriveTrash() {
  const payload = await driveFetch('/api/admin/desktop-drive/trash');
  return (payload.rows || []) as DesktopDriveTrashRow[];
}

const STAFF_DAV_HOST = {
  hostname: 'leadify-crm-backend.onrender.com',
  port: '443',
  path: '/dav',
  protocol: 'davs',
};

export function staffDavHost(host?: {
  hostname?: string;
  port?: string;
  path?: string;
  protocol?: string;
} | null) {
  const hostname = String(host?.hostname || '').trim();
  if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1') {
    return STAFF_DAV_HOST;
  }
  return {
    hostname,
    port: host?.port || STAFF_DAV_HOST.port,
    path: host?.path || STAFF_DAV_HOST.path,
    protocol: host?.protocol || (host?.port === '80' ? 'dav' : 'davs'),
  };
}

export function mountainDuckBookmarkXml(
  username: string,
  host?: { hostname?: string; port?: string; path?: string; protocol?: string } | null,
) {
  const dav = staffDavHost(host);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Protocol</key>
  <string>${dav.protocol}</string>
  <key>Nickname</key>
  <string>Leadify Documents</string>
  <key>Hostname</key>
  <string>${dav.hostname}</string>
  <key>Port</key>
  <string>${dav.port}</string>
  <key>Username</key>
  <string>${username || ''}</string>
  <key>Path</key>
  <string>${dav.path}</string>
</dict>
</plist>
`;
}

export function desktopDriveOnboardingSheet(
  username: string,
  host?: { hostname?: string; port?: string; path?: string; protocol?: string } | null,
) {
  const dav = staffDavHost(host);
  return [
    'Leadify Documents — Mountain Duck setup',
    '',
    'Install Mountain Duck, then import the Leadify Documents bookmark (or fill the WebDAV dialog):',
    '',
    '  Protocol: WebDAV (HTTPS)',
    `  Server:   ${dav.hostname}`,
    `  Port:     ${dav.port}`,
    `  Path:     ${dav.path}`,
    `  Username: ${username || '(work email)'}`,
    '  Password: (the app password shown once in Admin → Desktop Document Access)',
    '',
    'Connection mode: Online (do not sync the whole drive).',
    'Enable: Connect when computer starts / reconnect automatically.',
    'Enable: Server-side locking (WebDAV LOCK).',
    '',
    'Windows: after connecting, the drive appears in File Explorer (map as L: if you like).',
    'macOS: the drive appears in Finder after Mountain Duck connects.',
    '',
    'Do not use your CRM website password. Revoking access in Admin blocks new connections immediately.',
    'Desktop delete is off by default. Deleted files go to trash for admin restore once delete is enabled.',
  ].join('\n');
}

export async function restoreDesktopDriveTrash(source: string, rowId: string) {
  return driveFetch('/api/admin/desktop-drive/restore', {
    method: 'POST',
    body: JSON.stringify({ source, rowId }),
  });
}
