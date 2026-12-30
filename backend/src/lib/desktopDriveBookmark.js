const PRODUCTION_DAV_ORIGIN = 'https://leadify-crm-backend.onrender.com';

function isLocalOrigin(origin) {
  try {
    const url = new URL(origin.includes('://') ? origin : `https://${origin}`);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
  } catch {
    return /localhost|127\.0\.0\.1/i.test(String(origin || ''));
  }
}

function drivePublicOrigin() {
  const candidates = [
    process.env.DESKTOP_DRIVE_PUBLIC_URL,
    process.env.BACKEND_PUBLIC_URL,
    process.env.BACKEND_URL,
    PRODUCTION_DAV_ORIGIN,
  ];
  for (const raw of candidates) {
    const origin = String(raw || '').trim().replace(/\/+$/, '');
    if (!origin || isLocalOrigin(origin)) continue;
    return origin;
  }
  return PRODUCTION_DAV_ORIGIN;
}

function driveHostPortPath(origin = drivePublicOrigin()) {
  try {
    const url = new URL(origin.includes('://') ? origin : `https://${origin}`);
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    return {
      hostname: url.hostname,
      port,
      path: '/dav',
      protocol: url.protocol === 'http:' ? 'dav' : 'davs',
    };
  } catch {
    return { hostname: origin, port: '443', path: '/dav', protocol: 'davs' };
  }
}

function mountainDuckBookmark({ username, nickname = 'Leadify Documents' } = {}) {
  const { hostname, port, path, protocol } = driveHostPortPath();
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Protocol</key>
  <string>${protocol}</string>
  <key>Nickname</key>
  <string>${nickname}</string>
  <key>Hostname</key>
  <string>${hostname}</string>
  <key>Port</key>
  <string>${port}</string>
  <key>Username</key>
  <string>${username || ''}</string>
  <key>Path</key>
  <string>${path}</string>
</dict>
</plist>
`;
}

function onboardingSheet({ username } = {}) {
  const { hostname, port, path } = driveHostPortPath();
  return [
    'Leadify Documents — Mountain Duck setup',
    '',
    'Install Mountain Duck, then import the Leadify Documents bookmark (or fill the WebDAV dialog):',
    '',
    `  Protocol: WebDAV (HTTPS)`,
    `  Server:   ${hostname}`,
    `  Port:     ${port}`,
    `  Path:     ${path}`,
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
    '',
    'Pilot checks (Windows first, then Mac):',
    '  - Open and save Word and Excel; Save As',
    '  - Copy a file; move it between folders in the same case (not between clients)',
    '  - Drag an Outlook attachment onto the case folder',
    '  - Open a large PDF',
    '  - Two computers on the same file should lock, not silently overwrite',
    '  - Disconnect during a save, then reconnect',
    '  - Hebrew, Russian and English filenames',
  ].join('\n');
}

module.exports = {
  driveHostPortPath,
  drivePublicOrigin,
  mountainDuckBookmark,
  onboardingSheet,
};
