import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDaysIcon, ClockIcon, MapPinIcon, UserIcon } from '@heroicons/react/24/outline';
import type { SameDayMeetingAlert } from '../lib/sameDayMeetingAlertApi';

type Props = {
  alert: SameDayMeetingAlert | null;
  queueCount: number;
  confirming: boolean;
  confirmError: string | null;
  onConfirm: () => void;
};

function formatAlertDate(value: string): string {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  const date = new Date(`${value}T12:00:00`);
  const weekday = date.toLocaleDateString('en-GB', { weekday: 'long' });
  return `${weekday}, ${match[3]}/${match[2]}/${match[1]}`;
}

const SameDayMeetingAlertModal: React.FC<Props> = ({
  alert,
  queueCount,
  confirming,
  confirmError,
  onConfirm,
}) => {
  useEffect(() => {
    if (!alert) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const blockEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', blockEscape, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', blockEscape, true);
    };
  }, [alert]);

  if (!alert || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="same-day-meeting-alert-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="same-day-meeting-alert-title"
    >
      <div className="same-day-meeting-alert-card">
        <div className="same-day-meeting-alert-hero">
          <div className="same-day-meeting-alert-hero-top">
            <div>
              <p className="same-day-meeting-alert-kicker">Same-day meeting</p>
              <h2 id="same-day-meeting-alert-title">A client booked a meeting for today</h2>
            </div>
            {queueCount > 1 ? (
              <span className="same-day-meeting-alert-queue">1 of {queueCount}</span>
            ) : (
              <span className="same-day-meeting-alert-live">Needs confirmation</span>
            )}
          </div>
          <p className="same-day-meeting-alert-copy">
            This meeting was requested and booked on the same day. Confirm that you have seen it.
          </p>
        </div>

        <div className="same-day-meeting-alert-body">
          <div className="same-day-meeting-alert-client">
            <span className="same-day-meeting-alert-avatar">
              <UserIcon />
            </span>
            <div>
              <p className="same-day-meeting-alert-name">{alert.clientName}</p>
              <p className="same-day-meeting-alert-lead">{alert.leadNumber || 'Client meeting'}</p>
            </div>
          </div>

          <div className="same-day-meeting-alert-grid">
            <div className="same-day-meeting-alert-tile">
              <div className="same-day-meeting-alert-label">
                <CalendarDaysIcon />
                Date
              </div>
              <p>{formatAlertDate(alert.meetingDate)}</p>
            </div>
            <div className="same-day-meeting-alert-tile">
              <div className="same-day-meeting-alert-label">
                <ClockIcon />
                Time
              </div>
              <p>{alert.meetingTime}</p>
            </div>
          </div>

          <div className="same-day-meeting-alert-tile">
            <div className="same-day-meeting-alert-label">
              <MapPinIcon />
              Place
            </div>
            <p>{alert.meetingLocation}</p>
          </div>

          {alert.leadPath ? (
            <a href={alert.leadPath} className="same-day-meeting-alert-link">
              Open lead
            </a>
          ) : null}

          {confirmError ? (
            <p className="same-day-meeting-alert-error">{confirmError}</p>
          ) : null}
        </div>

        <div className="same-day-meeting-alert-footer">
          <button
            type="button"
            className="same-day-meeting-alert-confirm"
            onClick={onConfirm}
            disabled={confirming}
          >
            {confirming ? 'Confirming...' : 'Confirm'}
          </button>
          <p>This alert stays on screen until you confirm.</p>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default SameDayMeetingAlertModal;
