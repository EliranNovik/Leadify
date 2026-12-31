import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  deadlineBellKey,
  deadlineModalKey,
  fetchHandlerDeadlineAlerts,
  type CaseDeadlineAlert,
} from '../lib/caseDeadline';

export function useCaseDeadlineAlerts(params: {
  enabled: boolean;
  employeeId: string | number | null | undefined;
  displayNames?: string[];
  dismissedKeys: Set<string>;
}) {
  const [alerts, setAlerts] = useState<CaseDeadlineAlert[]>([]);

  const load = useCallback(async () => {
    if (!params.enabled || params.employeeId == null) {
      setAlerts([]);
      return;
    }
    try {
      const next = await fetchHandlerDeadlineAlerts({
        employeeId: params.employeeId,
        displayNames: params.displayNames,
      });
      setAlerts(next);
    } catch (error) {
      console.error('Failed to load case deadlines', error);
    }
  }, [params.enabled, params.employeeId, (params.displayNames || []).join('|')]);

  useEffect(() => {
    void load();
    if (!params.enabled) return undefined;
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load, params.enabled]);

  const bellAlerts = useMemo(
    () => alerts.filter((alert) => !params.dismissedKeys.has(deadlineBellKey(alert))),
    [alerts, params.dismissedKeys],
  );

  const modalAlerts = useMemo(
    () =>
      alerts.filter(
        (alert) => alert.daysUntil <= 1 && !params.dismissedKeys.has(deadlineModalKey(alert)),
      ),
    [alerts, params.dismissedKeys],
  );

  return { alerts, bellAlerts, modalAlerts, reload: load };
}
