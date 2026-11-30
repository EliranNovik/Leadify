import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthContext } from '../contexts/AuthContext';
import { ClockInGateProvider } from '../contexts/ClockInGateContext';
import ClockInGate from './ClockInGate';

/**
 * ProtectedRoute — uses AuthContext only (no extra auth round-trips).
 * With sync session hydrate, returning users see the app on first paint.
 *
 * Clock-in gate is per employee (`tenants_employee.require_clock_in`, default off).
 * Employees with the flag on must clock in before using the CRM.
 *
 * If a user exists but supabaseSessionReady stays false too long (cross-tab auth lock),
 * we still proceed after a short grace period so the tab is not stuck forever.
 */
const ProtectedRoute: React.FC<{ user: any; children: React.ReactNode }> = ({ children }) => {
  const { user, sessionCheckComplete, supabaseSessionReady } = useAuthContext();
  const [forceReady, setForceReady] = useState(false);

  useEffect(() => {
    if (!user || supabaseSessionReady) {
      setForceReady(false);
      return;
    }
    const timer = window.setTimeout(() => setForceReady(true), 8000);
    return () => window.clearTimeout(timer);
  }, [user, supabaseSessionReady]);

  if (user && (supabaseSessionReady || forceReady)) {
    return (
      <ClockInGateProvider>
        <ClockInGate>
          {children}
        </ClockInGate>
      </ClockInGateProvider>
    );
  }

  if (sessionCheckComplete && !user) {
    return <Navigate to="/login" replace />;
  }

  // Rare: auth keys exist but Supabase not hydrated yet — thin bar + tiny spinner, no “loading session” text
  return (
    <div className="relative min-h-[20vh]" aria-busy="true" aria-label="Loading">
      <div className="fixed top-0 left-0 right-0 z-[100] h-0.5 bg-primary/25 overflow-hidden pointer-events-none">
        <div
          className="h-full w-1/4 bg-primary/60 rounded-r-full"
          style={{ animation: 'auth-shimmer 1s ease-in-out infinite' }}
        />
      </div>
      <style>{`
        @keyframes auth-shimmer {
          0% { transform: translateX(-100%); }
          100% { transform: translateX(500%); }
        }
      `}</style>
      <div className="flex justify-center pt-14 opacity-50">
        <span className="loading loading-spinner loading-sm text-primary" />
      </div>
    </div>
  );
};

export default ProtectedRoute;
