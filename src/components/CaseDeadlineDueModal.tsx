import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { CalendarDaysIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type { CaseDeadlineAlert } from '../lib/caseDeadline';
import { formatDeadlineLabel } from '../lib/caseDeadline';

type Props = {
  open: boolean;
  alerts: CaseDeadlineAlert[];
  onClose: () => void;
};

const CaseDeadlineDueModal: React.FC<Props> = ({ open, alerts, onClose }) => {
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(false), 180);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!visible || typeof document === 'undefined' || alerts.length === 0) return null;

  return createPortal(
    <div className="fixed inset-0 z-[13000] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-slate-900/50" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="deadline-due-title"
        className="relative z-10 flex w-full max-h-[88vh] flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-w-lg sm:rounded-2xl dark:bg-base-100"
      >
        <div className="flex items-start justify-between gap-3 border-b border-base-200 px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-red-100 text-red-700">
              <CalendarDaysIcon className="h-6 w-6" aria-hidden />
            </span>
            <div>
              <h2 id="deadline-due-title" className="text-base font-semibold text-base-content">
                Case deadline
              </h2>
              <p className="text-xs text-base-content/60">
                {alerts.length === 1
                  ? 'This case is due tomorrow, today, or missed. Close this reminder once you have seen it.'
                  : `${alerts.length} cases are due tomorrow, today, or missed. Close this reminder once you have seen them.`}
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm btn-square" onClick={onClose} aria-label="Close">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {alerts.map((alert) => (
            <button
              key={alert.key}
              type="button"
              className="w-full rounded-2xl bg-red-50 px-4 py-3 text-left transition-colors hover:bg-red-100/80 dark:bg-red-500/10"
              onClick={() => {
                onClose();
                if (alert.leadRouteId) navigate(`/clients/${encodeURIComponent(alert.leadRouteId)}`);
              }}
            >
              <p className="text-sm font-semibold text-red-900 dark:text-red-100">
                {alert.leadNumber} {alert.leadName}
              </p>
              <p className="mt-0.5 text-xs font-medium text-red-800/80 dark:text-red-200/80">
                {formatDeadlineLabel(alert.deadline, alert.daysUntil)}
              </p>
              {alert.note ? (
                <p className="mt-2 text-sm text-red-950/80 dark:text-red-50/80">{alert.note}</p>
              ) : null}
            </button>
          ))}
        </div>
        <div className="border-t border-base-200 px-5 py-4">
          <button type="button" className="btn btn-neutral w-full" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default CaseDeadlineDueModal;
