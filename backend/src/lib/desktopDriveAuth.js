const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const serviceSupabase = require('../config/supabase');
const { createUserScopedClient, mintEmployeeAccessToken } = require('./desktopDriveJwt');

const MAX_FAILED_ATTEMPTS = 8;
const LOCK_MINUTES = 15;
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);
const ipFailures = new Map();

function parseBasicAuth(header) {
  const raw = String(header || '');
  if (!raw.toLowerCase().startsWith('basic ')) return null;
  try {
    const decoded = Buffer.from(raw.slice(6).trim(), 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    if (idx < 0) return { username: decoded, password: '' };
    return { username: decoded.slice(0, idx).trim(), password: decoded.slice(idx + 1) };
  } catch {
    return null;
  }
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
}

function ipBlocked(ip) {
  const entry = ipFailures.get(ip);
  if (!entry) return false;
  if (entry.lockedUntil && entry.lockedUntil > Date.now()) return true;
  if (entry.lockedUntil && entry.lockedUntil <= Date.now()) {
    ipFailures.delete(ip);
    return false;
  }
  return false;
}

function noteIpFailure(ip) {
  const entry = ipFailures.get(ip) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    entry.lockedUntil = Date.now() + LOCK_MINUTES * 60 * 1000;
  }
  ipFailures.set(ip, entry);
}

function clearIpFailures(ip) {
  ipFailures.delete(ip);
}

function generateAppPassword() {
  return crypto.randomBytes(24).toString('base64url');
}

async function hashAppPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

function davUnauthorized(res, message = 'Authorization required') {
  res.set('WWW-Authenticate', 'Basic realm="Leadify Documents"');
  res.status(401).type('text/plain').send(message);
}

async function authenticateDesktopDrive(req, res, next) {
  try {
    const ip = clientIp(req);
    if (ipBlocked(ip)) {
      return davUnauthorized(res, 'Too many failed sign-in attempts. Try again later.');
    }

    const parsed = parseBasicAuth(req.headers.authorization);
    if (!parsed?.username || !parsed.password) {
      return davUnauthorized(res);
    }

    const username = parsed.username.trim().toLowerCase();
    const { data: cred, error } = await serviceSupabase
      .from('drive_device_credentials')
      .select(
        'id, employee_id, username, password_hash, enabled, can_write, can_delete, failed_attempts, locked_until, revoked_at',
      )
      .ilike('username', username)
      .maybeSingle();

    if (error || !cred) {
      noteIpFailure(ip);
      return davUnauthorized(res, 'Invalid username or password');
    }

    if (cred.revoked_at || cred.enabled === false) {
      noteIpFailure(ip);
      return davUnauthorized(res, 'Desktop access has been revoked');
    }

    if (cred.locked_until && new Date(cred.locked_until).getTime() > Date.now()) {
      return davUnauthorized(res, 'Too many failed sign-in attempts. Try again later.');
    }

    const { data: employee, error: employeeError } = await serviceSupabase
      .from('tenants_employee')
      .select('id, display_name')
      .eq('id', cred.employee_id)
      .maybeSingle();

    if (employeeError) {
      console.error('Desktop drive employee lookup failed:', employeeError);
      return res.status(500).type('text/plain').send('Desktop drive authentication failed');
    }

    if (!employee) {
      noteIpFailure(ip);
      return davUnauthorized(res, 'Invalid username or password');
    }

    const { data: staffUsers, error: staffError } = await serviceSupabase
      .from('users')
      .select('id')
      .eq('employee_id', cred.employee_id)
      .eq('is_active', true)
      .eq('is_staff', true)
      .limit(1);

    if (staffError) {
      console.error('Desktop drive staff lookup failed:', staffError);
      return res.status(500).type('text/plain').send('Desktop drive authentication failed');
    }

    if (!staffUsers?.length) {
      await serviceSupabase
        .from('drive_device_credentials')
        .update({ enabled: false, revoked_at: new Date().toISOString() })
        .eq('id', cred.id);
      noteIpFailure(ip);
      return davUnauthorized(res, 'Desktop access has been revoked');
    }

    const ok = await bcrypt.compare(parsed.password, cred.password_hash || '');
    if (!ok) {
      const failed = Number(cred.failed_attempts || 0) + 1;
      const patch = { failed_attempts: failed, last_failed_at: new Date().toISOString() };
      if (failed >= MAX_FAILED_ATTEMPTS) {
        patch.locked_until = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
      }
      await serviceSupabase.from('drive_device_credentials').update(patch).eq('id', cred.id);
      noteIpFailure(ip);
      return davUnauthorized(res, 'Invalid username or password');
    }

    const { data: userRows, error: userError } = await serviceSupabase
      .from('users')
      .select('id, auth_id, email, is_active, employee_id')
      .eq('employee_id', cred.employee_id);

    if (userError) {
      console.error('Desktop drive user lookup failed:', userError);
      return res.status(500).type('text/plain').send('Desktop drive authentication failed');
    }

    const linkedUsers = (userRows || []).filter((row) => row.auth_id);
    linkedUsers.sort((a, b) => Number(b.is_active === true) - Number(a.is_active === true));
    const userRow = linkedUsers[0];

    if (!userRow?.auth_id) {
      noteIpFailure(ip);
      return davUnauthorized(res, 'Employee account is not linked to CRM login');
    }

    if (linkedUsers.every((row) => row.is_active === false)) {
      noteIpFailure(ip);
      return davUnauthorized(res, 'Employee account is not linked to CRM login');
    }

    const { token } = await mintEmployeeAccessToken(userRow.auth_id, userRow.email || username);
    const supabase = createUserScopedClient(token);

    await serviceSupabase
      .from('drive_device_credentials')
      .update({
        failed_attempts: 0,
        locked_until: null,
        last_used_at: new Date().toISOString(),
      })
      .eq('id', cred.id);

    clearIpFailures(ip);

    req.driveAuth = {
      credentialId: cred.id,
      employeeId: cred.employee_id,
      username,
      canWrite: cred.can_write !== false,
      canDelete: cred.can_delete === true,
      authUserId: userRow.auth_id,
      email: userRow.email || username,
      accessToken: token,
      supabase,
    };
    return next();
  } catch (err) {
    console.error('Desktop drive auth failed:', err);
    return res.status(500).type('text/plain').send('Desktop drive authentication failed');
  }
}

function requireDesktopWrite(req, res) {
  if (!req.driveAuth?.canWrite) {
    res.status(403).type('text/plain').send('Desktop write access is disabled for this account');
    return false;
  }
  return true;
}

function requireDesktopDelete(req, res) {
  if (!req.driveAuth?.canDelete) {
    res.status(403).type('text/plain').send('Desktop delete is disabled for this account');
    return false;
  }
  return true;
}

module.exports = {
  MAX_FAILED_ATTEMPTS,
  authenticateDesktopDrive,
  generateAppPassword,
  hashAppPassword,
  parseBasicAuth,
  requireDesktopDelete,
  requireDesktopWrite,
};
