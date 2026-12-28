import { supabase } from './supabase';
import {
  buildUserAdminBypass,
  fetchBypassStaffUsers,
  readAdminClockInBypassRaw,
  verifyAuthUserIsSuperuser,
  writeAdminClockInBypass,
  type BypassStaffUser,
} from './adminClockInBypass';
import { writeAdminImpersonationGrant } from './adminImpersonationGrant';
import {
  requestWorkerLoginToken,
  signInWithWorkerLoginToken,
} from './adminWorkerLoginApi';
import { switchToAdminWorker } from './adminSwitchWorker';
import { clearDashboardWelcomePending } from './dashboardWelcomeSession';

async function findEmployeeStaffUser(employeeId: number): Promise<BypassStaffUser> {
  const staffUsers = await fetchBypassStaffUsers();
  const match = staffUsers.find((staff) => staff.employeeId === employeeId);
  if (match) return match;

  const { data, error } = await supabase
    .from('users')
    .select(`
      id,
      first_name,
      last_name,
      full_name,
      email,
      auth_id,
      employee_id,
      is_active,
      tenants_employee!employee_id (
        display_name,
        photo_url,
        photo
      )
    `)
    .eq('employee_id', employeeId)
    .eq('is_active', true)
    .not('auth_id', 'is', null)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Could not find the employee login.');
  }
  if (!data?.id || !data.email) {
    throw new Error('This employee has no active login account.');
  }

  const employee = Array.isArray(data.tenants_employee) ? data.tenants_employee[0] : data.tenants_employee;
  const displayName =
    String(employee?.display_name || '').trim() ||
    String(data.full_name || '').trim() ||
    [data.first_name, data.last_name].filter(Boolean).join(' ').trim() ||
    String(data.email);

  return {
    userId: String(data.id),
    employeeId,
    displayName,
    photoUrl: String(employee?.photo_url || employee?.photo || '').trim() || null,
    email: String(data.email),
    accountKind: 'employee',
  };
}

export async function signInAsEmployeeAndOpenMyWhatsApp(employeeId: number): Promise<void> {
  if (!Number.isFinite(employeeId) || employeeId <= 0) {
    throw new Error('A valid employee is required.');
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const session = sessionData.session;
  if (sessionError || !session?.access_token || !session.user?.id) {
    throw new Error('Sign in as an admin to open this employee WhatsApp page.');
  }

  const staffUser = await findEmployeeStaffUser(employeeId);
  const { data: currentUser } = await supabase
    .from('users')
    .select('employee_id')
    .eq('auth_id', session.user.id)
    .maybeSingle();
  const currentEmployeeId = Number(currentUser?.employee_id);
  if (Number.isFinite(currentEmployeeId) && currentEmployeeId === employeeId) {
    clearDashboardWelcomePending();
    window.location.assign('/my-whatsapp');
    return;
  }

  const bypass = readAdminClockInBypassRaw();
  if (bypass?.mode === 'user' && bypass.adminAuthUserId) {
    await switchToAdminWorker(bypass.adminAuthUserId, staffUser);
  } else {
    const isSuper = await verifyAuthUserIsSuperuser(session.user.id);
    if (!isSuper) {
      throw new Error('Only an admin can sign in as this employee.');
    }

    const tokenPayload = await requestWorkerLoginToken(session.access_token, staffUser.userId);
    const { authUserId } = await signInWithWorkerLoginToken(
      tokenPayload.email,
      tokenPayload.token_hash,
    );
    const switchGrant = tokenPayload.switch_grant ?? null;
    if (switchGrant) {
      writeAdminImpersonationGrant({
        adminAuthUserId: session.user.id,
        switchGrant,
      });
    }
    writeAdminClockInBypass(
      buildUserAdminBypass(session.user.id, staffUser, authUserId, switchGrant),
    );
  }

  clearDashboardWelcomePending();
  window.location.assign('/my-whatsapp');
}
