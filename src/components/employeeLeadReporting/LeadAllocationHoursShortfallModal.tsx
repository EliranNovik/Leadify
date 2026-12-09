import React from 'react';
import {
  AdjustmentsHorizontalIcon,
  ClockIcon,
  PencilSquareIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { formatAllocationWorkedDuration } from '../../lib/employeeLeadReporting';

type LeadAllocationHoursShortfallModalProps = {
  open: boolean;
  workedMs: number;
  allocatedMs: number;
  shortfallMs: number;
  canAutoBalance: boolean;
  canMatchWorkedHours: boolean;
  busy?: boolean;
  onAutoBalance: () => void;
  onCorrectManually: () => void;
  onMatchWorkedHours: () => void;
  onClose: () => void;
};

const LeadAllocationHoursShortfallModal: React.FC<LeadAllocationHoursShortfallModalProps> = ({
  open,
  workedMs,
  allocatedMs,
  shortfallMs,
  canAutoBalance,
  canMatchWorkedHours,
  busy = false,
  onAutoBalance,
  onCorrectManually,
  onMatchWorkedHours,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="modal modal-open z-[120]">
      <div className="modal-box max-w-lg p-0">
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-2">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-gray-900">Hours not fully allocated</h3>
            <p className="mt-1 text-sm text-gray-500">
              You worked{' '}
              <span className="font-bold text-gray-800">
                {formatAllocationWorkedDuration(workedMs)}
              </span>{' '}
              and allocated{' '}
              <span className="font-bold text-gray-800">
                {formatAllocationWorkedDuration(allocatedMs)}
              </span>
              . That leaves{' '}
              <span className="font-bold text-error">
                {formatAllocationWorkedDuration(shortfallMs)}
              </span>{' '}
              unassigned.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-circle"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2 px-6 py-4">
          <button
            type="button"
            className="flex w-full items-start gap-4 rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-left hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy || !canAutoBalance}
            onClick={onAutoBalance}
          >
            <AdjustmentsHorizontalIcon className="mt-0.5 h-7 w-7 shrink-0 text-primary" />
            <span>
              <span className="block font-semibold text-gray-900">Auto-balance hours and submit</span>
              <span className="mt-0.5 block text-sm text-gray-600">
                Split the leftover time across the lines you already filled, then save.
              </span>
            </span>
          </button>

          <button
            type="button"
            className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={onCorrectManually}
          >
            <PencilSquareIcon className="mt-0.5 h-7 w-7 shrink-0 text-gray-500" />
            <span>
              <span className="block font-semibold text-gray-900">Correct the hours manually</span>
              <span className="mt-0.5 block text-sm text-gray-600">
                Close this and add the remaining time yourself.
              </span>
            </span>
          </button>

          <button
            type="button"
            className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy || !canMatchWorkedHours}
            onClick={onMatchWorkedHours}
          >
            <ClockIcon className="mt-0.5 h-7 w-7 shrink-0 text-gray-500" />
            <span>
              <span className="block font-semibold text-gray-900">
                Match time worked to allocated hours
              </span>
              <span className="mt-0.5 block text-sm text-gray-600">
                Shorten your work day to {formatAllocationWorkedDuration(allocatedMs)} and save.
              </span>
            </span>
          </button>
        </div>
      </div>
      <button
        type="button"
        className="modal-backdrop bg-black/40"
        aria-label="Close"
        disabled={busy}
        onClick={onClose}
      />
    </div>
  );
};

export default LeadAllocationHoursShortfallModal;
