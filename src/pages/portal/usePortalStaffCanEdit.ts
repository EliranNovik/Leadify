import { useEffect, useState } from 'react';
import { useAuthContext } from '../../contexts/AuthContext';
import { readCachedSupabaseSessionFromStorage } from '../../lib/authBootstrap';
import { supabase } from '../../lib/supabase';
import { isPortalStaffView } from '../../lib/portalSession';

function isSignedInEmployee(user: { id?: string } | null | undefined): boolean {
  return Boolean(user?.id);
}

function hasCachedEmployeeSession(): boolean {
  try {
    return Boolean(readCachedSupabaseSessionFromStorage()?.user?.id);
  } catch {
    return false;
  }
}

/** Signed-in CRM employees only. Client portal logins never have a Supabase auth user. */
export function usePortalStaffCanEdit(): boolean {
  const { user } = useAuthContext();
  const [fromSession, setFromSession] = useState(
    () => isPortalStaffView() || hasCachedEmployeeSession(),
  );

  useEffect(() => {
    if (isSignedInEmployee(user) || isPortalStaffView()) {
      setFromSession(true);
      return;
    }
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled) setFromSession(Boolean(data.session?.user?.id) || isPortalStaffView());
      })
      .catch(() => {
        if (!cancelled) setFromSession(isPortalStaffView());
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  return isSignedInEmployee(user) || fromSession;
}
