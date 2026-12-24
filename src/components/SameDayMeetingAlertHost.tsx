import React, { useCallback, useEffect, useState } from 'react';
import { useAuthContext } from '../contexts/AuthContext';
import SameDayMeetingAlertModal from './SameDayMeetingAlertModal';
import {
  confirmSameDayMeetingAlert,
  fetchCurrentEmployeeId,
  fetchPendingSameDayMeetingAlerts,
  type SameDayMeetingAlert,
} from '../lib/sameDayMeetingAlertApi';

const POLL_MS = 3000;
const ALERT_EMPLOYEE_IDS = [1, 3];

function isAlertEmployee(employeeId: number | null): boolean {
  return employeeId != null && ALERT_EMPLOYEE_IDS.includes(employeeId);
}

const SameDayMeetingAlertHost: React.FC = () => {
  const { user, supabaseSessionReady } = useAuthContext();
  const [employeeId, setEmployeeId] = useState<number | null>(null);
  const [alerts, setAlerts] = useState<SameDayMeetingAlert[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.id || !supabaseSessionReady) {
      setEmployeeId(null);
      return;
    }
    let cancelled = false;
    void fetchCurrentEmployeeId().then((id) => {
      if (!cancelled) setEmployeeId(id);
    });
    return () => {
      cancelled = true;
    };
  }, [user?.id, supabaseSessionReady]);

  const refreshAlerts = useCallback(async () => {
    if (!isAlertEmployee(employeeId)) {
      setAlerts([]);
      return;
    }
    try {
      const pending = await fetchPendingSameDayMeetingAlerts();
      setAlerts(pending);
    } catch (error) {
      console.warn('Same-day meeting alerts could not be loaded:', error);
    }
  }, [employeeId]);

  useEffect(() => {
    if (!isAlertEmployee(employeeId)) return undefined;
    void refreshAlerts();
    const timer = window.setInterval(() => {
      void refreshAlerts();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshAlerts();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [employeeId, refreshAlerts]);

  const current = alerts[0] || null;

  const handleConfirm = async () => {
    if (!current || confirming) return;
    setConfirming(true);
    setConfirmError(null);
    try {
      await confirmSameDayMeetingAlert(current.id);
      setAlerts((prev) => prev.filter((alert) => alert.id !== current.id));
      await refreshAlerts();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not confirm this alert';
      setConfirmError(message);
      console.warn('Same-day meeting alert could not be confirmed:', error);
    } finally {
      setConfirming(false);
    }
  };

  if (!isAlertEmployee(employeeId)) return null;

  return (
    <SameDayMeetingAlertModal
      alert={current}
      queueCount={alerts.length}
      confirming={confirming}
      confirmError={confirmError}
      onConfirm={() => {
        void handleConfirm();
      }}
    />
  );
};

export default SameDayMeetingAlertHost;
