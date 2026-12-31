const serviceSupabase = require('../config/supabase');
const { createUserScopedClient, detectSupabaseJwtMode } = require('../lib/desktopDriveJwt');
const { generateAppPassword, hashAppPassword } = require('../lib/desktopDriveAuth');
const { mountainDuckBookmark, onboardingSheet, driveHostPortPath } = require('../lib/desktopDriveBookmark');
const { encrypt, decrypt } = require('../utils/encryption');

function usernameForEmployee(employee, userEmail) {
  const email = String(userEmail || '').trim().toLowerCase();
  return email || `employee-${employee.id}`;
}

function pickEmployeeEmail(candidates) {
  const usable = (candidates || []).filter((row) => String(row.email || '').trim());
  if (!usable.length) return '';
  usable.sort((a, b) => {
    const activeDelta = Number(b.is_active === true) - Number(a.is_active === true);
    if (activeDelta !== 0) return activeDelta;
    return String(a.email).toLowerCase().localeCompare(String(b.email).toLowerCase());
  });
  return String(usable[0].email).trim();
}

function isActiveStaffUser(user) {
  return user?.is_active === true && user?.is_staff === true;
}

async function loadEmployees() {
  const { data, error } = await serviceSupabase
    .from('tenants_employee')
    .select('id, display_name')
    .order('display_name', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function usersByEmployeeId(employeeIds) {
  if (!employeeIds.length) return new Map();
  const { data } = await serviceSupabase
    .from('users')
    .select('employee_id, email, is_active, is_staff')
    .in('employee_id', employeeIds);
  const byEmployee = new Map();
  for (const row of data || []) {
    const id = Number(row.employee_id);
    if (!id) continue;
    const list = byEmployee.get(id) || [];
    list.push(row);
    byEmployee.set(id, list);
  }
  return byEmployee;
}

function emailsFromUsers(byEmployee) {
  const map = new Map();
  for (const [id, rows] of byEmployee) {
    const email = pickEmployeeEmail(rows);
    if (email) map.set(id, email);
  }
  return map;
}

function activeEmployeeIdsFromUsers(byEmployee) {
  const ids = new Set();
  for (const [id, rows] of byEmployee) {
    if ((rows || []).some(isActiveStaffUser)) ids.add(id);
  }
  return ids;
}

async function emailsByEmployeeId(employeeIds) {
  return emailsFromUsers(await usersByEmployeeId(employeeIds));
}

async function employeeIsActive(employeeId) {
  const users = await usersByEmployeeId([employeeId]);
  return activeEmployeeIdsFromUsers(users).has(Number(employeeId));
}

async function status(_req, res) {
  try {
    const mode = detectSupabaseJwtMode();
    const host = driveHostPortPath();
    return res.json({
      success: true,
      jwtMode: mode,
      jwtReady: mode === 'hs256' || mode === 'auth_admin',
      host,
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function list(req, res) {
  try {
    const employees = await loadEmployees();
    const users = await usersByEmployeeId(employees.map((row) => row.id));
    const emails = emailsFromUsers(users);
    const activeIds = activeEmployeeIdsFromUsers(users);
    let { data: creds, error } = await serviceSupabase
      .from('drive_device_credentials')
      .select(
        'id, employee_id, username, enabled, can_write, can_delete, last_used_at, failed_attempts, locked_until, revoked_at, created_at, password_encrypted',
      );
    if (error && /password_encrypted/i.test(error.message || '')) {
      ({ data: creds, error } = await serviceSupabase
        .from('drive_device_credentials')
        .select(
          'id, employee_id, username, enabled, can_write, can_delete, last_used_at, failed_attempts, locked_until, revoked_at, created_at',
        ));
    }
    if (error) throw error;
    const byEmployee = new Map(
      (creds || []).map((row) => {
        const { password_encrypted: passwordEncrypted, ...safe } = row;
        return [
          Number(row.employee_id),
          { ...safe, password_viewable: Boolean(passwordEncrypted) },
        ];
      }),
    );
    const rows = employees.map((employee) => {
      const email = emails.get(Number(employee.id)) || null;
      return {
        employeeId: employee.id,
        name: employee.display_name || usernameForEmployee(employee, email),
        email,
        active: activeIds.has(Number(employee.id)),
        credential: byEmployee.get(Number(employee.id)) || null,
      };
    });
    return res.json({ success: true, rows });
  } catch (error) {
    console.error('desktop drive list:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function upsert(req, res) {
  try {
    const employeeId = Number(req.body.employeeId);
    if (!Number.isFinite(employeeId)) {
      return res.status(400).json({ success: false, error: 'employeeId is required' });
    }
    const { data: employee, error: empErr } = await serviceSupabase
      .from('tenants_employee')
      .select('id, display_name')
      .eq('id', employeeId)
      .maybeSingle();
    if (empErr || !employee) {
      return res.status(404).json({ success: false, error: 'Employee not found' });
    }
    const emails = await emailsByEmployeeId([employeeId]);
    const username = usernameForEmployee(employee, emails.get(employeeId));
    const enabled = req.body.enabled !== false;
    if (enabled && !(await employeeIsActive(employeeId))) {
      return res.status(400).json({ success: false, error: 'Inactive employees cannot have desktop access' });
    }
    const canWrite = req.body.canWrite !== false;
    const canDelete = req.body.canDelete === true;
    const rotatePassword = req.body.rotatePassword === true;

    const { data: existing } = await serviceSupabase
      .from('drive_device_credentials')
      .select('id, password_hash, password_encrypted')
      .eq('employee_id', employeeId)
      .maybeSingle();

    let plainPassword = null;
    let passwordHash = existing?.password_hash || null;
    let passwordEncrypted = existing?.password_encrypted || null;
    if (!existing || rotatePassword || !passwordHash) {
      plainPassword = generateAppPassword();
      passwordHash = await hashAppPassword(plainPassword);
      passwordEncrypted = encrypt(plainPassword);
    }

    const payload = {
      employee_id: employeeId,
      username,
      password_hash: passwordHash,
      password_encrypted: passwordEncrypted,
      enabled,
      can_write: canWrite,
      can_delete: canDelete,
      revoked_at: enabled ? null : new Date().toISOString(),
      failed_attempts: 0,
      locked_until: null,
      created_by_employee_id: req.adminUserRow?.employee_id || null,
    };

    const query = existing
      ? serviceSupabase.from('drive_device_credentials').update(payload).eq('id', existing.id)
      : serviceSupabase.from('drive_device_credentials').insert(payload);

    const { error } = await query;
    if (error) throw error;

    return res.json({
      success: true,
      username,
      password: plainPassword,
      bookmark: mountainDuckBookmark({ username }),
      onboarding: onboardingSheet({ username }),
    });
  } catch (error) {
    console.error('desktop drive upsert:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function revealPassword(req, res) {
  try {
    const employeeId = Number(req.body.employeeId || req.query.employeeId);
    if (!Number.isFinite(employeeId)) {
      return res.status(400).json({ success: false, error: 'employeeId is required' });
    }
    const { data: cred, error } = await serviceSupabase
      .from('drive_device_credentials')
      .select('username, enabled, revoked_at, password_encrypted')
      .eq('employee_id', employeeId)
      .maybeSingle();
    if (error) throw error;
    if (!cred || cred.enabled !== true || cred.revoked_at) {
      return res.status(404).json({ success: false, error: 'Desktop access is not enabled' });
    }
    if (!cred.password_encrypted) {
      return res.status(409).json({
        success: false,
        needsRotate: true,
        error: 'This password was created before viewing was available. Rotate it once, then you can view it anytime.',
      });
    }
    const password = decrypt(cred.password_encrypted);
    if (!password) {
      return res.status(500).json({ success: false, error: 'Could not read the stored password' });
    }
    return res.json({
      success: true,
      username: cred.username,
      password,
      bookmark: mountainDuckBookmark({ username: cred.username }),
      onboarding: onboardingSheet({ username: cred.username }),
    });
  } catch (error) {
    console.error('desktop drive reveal password:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function revoke(req, res) {
  try {
    const employeeId = Number(req.body.employeeId);
    const { error } = await serviceSupabase
      .from('drive_device_credentials')
      .update({
        enabled: false,
        revoked_at: new Date().toISOString(),
        can_write: false,
        can_delete: false,
      })
      .eq('employee_id', employeeId);
    if (error) throw error;
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function activity(req, res) {
  try {
    const { data, error } = await serviceSupabase
      .from('drive_file_activity')
      .select('id, employee_id, verb, path, source, row_id, result, detail, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    const rows = data || [];
    const ids = [...new Set(rows.map((row) => row.employee_id).filter(Boolean))];
    let names = new Map();
    if (ids.length) {
      const { data: employees } = await serviceSupabase
        .from('tenants_employee')
        .select('id, display_name')
        .in('id', ids);
      names = new Map((employees || []).map((employee) => [employee.id, employee.display_name]));
    }
    return res.json({
      success: true,
      rows: rows.map((row) => ({
        ...row,
        employee_name: names.get(row.employee_id) || null,
      })),
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

function adminUserClient(req) {
  if (!req.accessToken) throw new Error('Admin session missing');
  return createUserScopedClient(req.accessToken);
}

async function trash(req, res) {
  try {
    const { data, error } = await adminUserClient(req).rpc('document_engine_list_trash');
    if (error) throw error;
    return res.json({ success: true, rows: data || [] });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

async function restore(req, res) {
  try {
    const { source, rowId } = req.body || {};
    const { error } = await adminUserClient(req).rpc('document_engine_restore', {
      p_source: source,
      p_row_id: String(rowId),
    });
    if (error) throw error;
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

module.exports = {
  activity,
  list,
  restore,
  revealPassword,
  revoke,
  status,
  trash,
  upsert,
};
