import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  CalendarDaysIcon,
  ChevronDownIcon,
  VideoCameraIcon,
} from '@heroicons/react/24/outline';
import ClientBookingScheduler from '../../../components/client-booking/ClientBookingScheduler';
import { BookingMeetingCardActions } from '../../../components/client-booking/BookingMeetingCardActions';
import { portalGetBookingAccess, type PortalMeetingRow } from '../../../lib/portalApi';
import {
  getPortalTabHeaderCoverImage,
  HorizontalCardCarousel,
  PortalCard,
  PortalLoading,
  PortalSectionLabel,
  PortalTabFrame,
} from '../components/portalTheme';
import PortalMeetingLocationLines from '../components/PortalMeetingLocationLines';

function formatDate(d: string | null | undefined, locale?: string): string {
  if (!d) return '—';
  try {
    return new Date(d).toLocaleDateString(locale);
  } catch {
    return d;
  }
}

function formatTime(t: string | null | undefined): string {
  if (!t) return '';
  const raw = t.trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (match) return `${match[1].padStart(2, '0')}:${match[2]}`;
  return raw;
}

function formatTime12h(t: string | null | undefined): string {
  const raw = formatTime(t);
  if (!raw) return '';
  const [hStr, mStr] = raw.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h)) return raw;
  const period = h >= 12 ? 'pm' : 'am';
  const hour12 = h % 12 || 12;
  return m ? `${hour12}:${String(m).padStart(2, '0')}${period}` : `${hour12}${period}`;
}

function formatMeetingTitle(
  date: string | null | undefined,
  time: string | null | undefined,
  t: TFunction,
  locale: string,
): string {
  if (!date) return formatTime12h(time) || t('meetings.meetingTitleFallback');
  try {
    const d = new Date(`${date.includes('T') ? date : `${date}T12:00:00`}`);
    const dateLabel = d.toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const timeLabel = formatTime12h(time);
    return timeLabel ? `${dateLabel} · ${timeLabel}` : dateLabel;
  } catch {
    const timeLabel = formatTime12h(time);
    return timeLabel ? `${formatDate(date, locale)} · ${timeLabel}` : formatDate(date, locale);
  }
}

function meetingSortKey(m: PortalMeetingRow): number {
  const date = m.meeting_date ? new Date(m.meeting_date).getTime() : 0;
  const time = m.meeting_time ? formatTime(m.meeting_time) : '00:00';
  const [h, min] = time.split(':').map(Number);
  return date + (h || 0) * 3600000 + (min || 0) * 60000;
}

function ColoredBadge({
  children,
  className,
}: {
  children: React.ReactNode;
  className: string;
}) {
  return (
    <span className={`inline-flex rounded-full px-3.5 py-1 text-sm font-semibold ${className}`}>
      {children}
    </span>
  );
}

function MeetingStatusBadge({ status }: { status: string | null | undefined }) {
  const { t } = useTranslation();
  const normalized = String(status ?? '').toLowerCase();
  if (normalized === 'completed') {
    return <ColoredBadge className="bg-emerald-500/15 text-emerald-800">{t('common.status.completed')}</ColoredBadge>;
  }
  if (normalized === 'canceled' || normalized === 'cancelled') {
    return <ColoredBadge className="bg-red-500/10 text-red-500/90">{t('common.status.cancelled')}</ColoredBadge>;
  }
  return <ColoredBadge className="bg-primary/15 text-primary">{t('common.status.scheduled')}</ColoredBadge>;
}

function MeetingCardActions({ meeting, title }: { meeting: PortalMeetingRow; title: string }) {
  return (
    <BookingMeetingCardActions
      title={title}
      meetingDate={meeting.meeting_date}
      meetingTime={meeting.meeting_time}
      meetingLocation={meeting.meeting_location}
      joinUrl={meeting.join_url}
    />
  );
}

function PortalMeetingCard({
  meeting,
  muted = false,
}: {
  meeting: PortalMeetingRow;
  muted?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const title = formatMeetingTitle(meeting.meeting_date, meeting.meeting_time, t, i18n.language);
  const isTeams = (meeting.meeting_location || '').toLowerCase() === 'teams';

  return (
    <article
      className={`group relative flex h-full flex-col overflow-hidden rounded-[20px] border border-gray-100/90 bg-white shadow-[0_2px_14px_rgba(15,23,42,0.05)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgba(15,23,42,0.09)] ${
        muted ? 'opacity-80' : ''
      }`}
    >
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-3">
          {meeting.join_url ? (
            <a
              href={meeting.join_url}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex h-9 min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold shadow-sm transition-colors ${
                isTeams
                  ? 'bg-primary text-primary-content hover:bg-primary/90'
                  : 'border border-gray-200 bg-white text-gray-800 hover:border-gray-300 hover:bg-gray-50'
              }`}
            >
              <VideoCameraIcon className="h-5 w-5 shrink-0" />
              {t('meetings.joinMeeting')}
            </a>
          ) : null}
          <span className="ml-auto shrink-0">
            <MeetingStatusBadge status={meeting.status || 'scheduled'} />
          </span>
        </div>

        <div className="mt-2 flex items-center gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
              muted ? 'bg-neutral-100 text-neutral-500' : 'bg-primary/10 text-primary'
            }`}
          >
            <CalendarDaysIcon className="h-5 w-5" aria-hidden />
          </div>
          <h3
            className="min-w-0 flex-1 truncate text-base font-bold leading-snug tracking-tight text-gray-900 md:text-[1.05rem]"
            title={title}
          >
            {title}
          </h3>
        </div>

        <PortalMeetingLocationLines
          className="mt-3 space-y-1"
          location={meeting.meeting_location}
          isPhysicalMeeting={meeting.is_physical_meeting}
          meetingAddress={meeting.meeting_address}
        />

        <MeetingCardActions meeting={meeting} title={title} />
      </div>
    </article>
  );
}

type Props = {
  meetings: PortalMeetingRow[];
  sessionContactId?: number | null;
  onMeetingsChange?: () => void;
  navAction?: string | null;
  onNavActionHandled?: () => void;
};

const PortalMeetingsTab: React.FC<Props> = ({
  meetings,
  sessionContactId = null,
  onMeetingsChange,
  navAction = null,
  onNavActionHandled,
}) => {
  const { t } = useTranslation();
  const [bookingToken, setBookingToken] = useState<string | null>(null);
  const [bookingAccessLoading, setBookingAccessLoading] = useState(true);
  const [bookingAccessError, setBookingAccessError] = useState<{
    message?: string;
    fallbackKey: 'meetings.bookingAccessUnavailable' | 'meetings.bookingAccessLoadFailed';
  } | null>(null);
  const [bookingFlowActive, setBookingFlowActive] = useState(false);
  const [openBookingSignal, setOpenBookingSignal] = useState(0);
  const [closeBookingSignal, setCloseBookingSignal] = useState(0);
  const [pastOpen, setPastOpen] = useState(false);

  useEffect(() => {
    setBookingAccessLoading(true);
    void portalGetBookingAccess()
      .then((result) => {
        if (result?.ok && result.booking_token) {
          setBookingToken(result.booking_token);
          setBookingAccessError(null);
        } else {
          setBookingToken(null);
          setBookingAccessError({
            message: result?.error || undefined,
            fallbackKey: 'meetings.bookingAccessUnavailable',
          });
        }
      })
      .catch((e) => {
        setBookingToken(null);
        setBookingAccessError({
          message: e instanceof Error ? e.message : undefined,
          fallbackKey: 'meetings.bookingAccessLoadFailed',
        });
      })
      .finally(() => setBookingAccessLoading(false));
  }, []);

  const { upcoming, past } = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const upcomingList: PortalMeetingRow[] = [];
    const pastList: PortalMeetingRow[] = [];

    for (const m of meetings) {
      const d = m.meeting_date ? new Date(m.meeting_date) : null;
      if (d) d.setHours(0, 0, 0, 0);
      const isPast =
        m.status?.toLowerCase() === 'completed' ||
        m.status?.toLowerCase() === 'canceled' ||
        m.status?.toLowerCase() === 'cancelled' ||
        (d !== null && d.getTime() < now.getTime());

      if (isPast) pastList.push(m);
      else upcomingList.push(m);
    }

    upcomingList.sort((a, b) => meetingSortKey(a) - meetingSortKey(b));
    pastList.sort((a, b) => meetingSortKey(b) - meetingSortKey(a));
    return { upcoming: upcomingList, past: pastList };
  }, [meetings]);

  const bookingAccessErrorText = bookingAccessError
    ? !bookingAccessError.message ||
      bookingAccessError.message ===
        'Self-scheduling is not enabled for your case. Please contact our office.'
      ? t(bookingAccessError.fallbackKey)
      : bookingAccessError.message
    : null;

  const renderMeetingCard = (m: PortalMeetingRow, muted = false) => (
    <PortalMeetingCard key={String(m.id)} meeting={m} muted={muted} />
  );

  useEffect(() => {
    if (!navAction || bookingAccessLoading) return;
    if (navAction === 'create') {
      setOpenBookingSignal((n) => n + 1);
    }
    if (navAction === 'past') {
      setCloseBookingSignal((n) => n + 1);
      setPastOpen(true);
      window.setTimeout(() => {
        document.getElementById('portal-past-meetings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
    onNavActionHandled?.();
  }, [bookingAccessLoading, navAction, onNavActionHandled]);

  const pastMeetingsSection = (
    <section id="portal-past-meetings" className="mt-10 space-y-5">
      <details
        className="group"
        open={pastOpen}
        onToggle={(event) => setPastOpen((event.currentTarget as HTMLDetailsElement).open)}
      >
        <summary className="inline-flex w-fit cursor-pointer list-none items-center gap-2.5 rounded-full bg-white px-4 py-2 shadow-[0_2px_10px_rgba(15,23,42,0.06)] transition-shadow hover:shadow-[0_4px_14px_rgba(15,23,42,0.1)] [&::-webkit-details-marker]:hidden">
          <PortalSectionLabel>{t('meetings.sections.past')}</PortalSectionLabel>
          <span className="text-sm font-medium text-base-content/45">{past.length}</span>
          <ChevronDownIcon className="h-4 w-4 text-base-content/45 transition-transform group-open:rotate-180" />
        </summary>
        <div className="pt-3">
          {past.length > 0 ? (
            <HorizontalCardCarousel>
              {past.map((m) => renderMeetingCard(m, true))}
            </HorizontalCardCarousel>
          ) : (
            <PortalCard>
              <p className="text-sm text-base-content/45">{t('meetings.emptyPast')}</p>
            </PortalCard>
          )}
        </div>
      </details>
    </section>
  );

  if (bookingAccessLoading) {
    return (
      <PortalTabFrame
        title={t('meetings.title')}
        subtitle={t('meetings.subtitle')}
        headerCoverImage={getPortalTabHeaderCoverImage('meetings')}
      >
        <PortalLoading className="py-16" />
      </PortalTabFrame>
    );
  }

  if (bookingToken) {
    return (
      <>
        <ClientBookingScheduler
          bookingToken={bookingToken}
          variant="public"
          inClientPortal
          defaultContactId={sessionContactId}
          onBooked={onMeetingsChange}
          onBookingFlowChange={setBookingFlowActive}
          openBookingSignal={openBookingSignal}
          closeBookingSignal={closeBookingSignal}
        />
        {!bookingFlowActive ? pastMeetingsSection : null}
      </>
    );
  }

  return (
    <PortalTabFrame
      title={t('meetings.title')}
      subtitle={t('meetings.subtitle')}
      headerCoverImage={getPortalTabHeaderCoverImage('meetings')}
    >
      <section className="space-y-5">
        <PortalSectionLabel>{t('meetings.sections.upcoming')}</PortalSectionLabel>
        {upcoming.length === 0 ? (
          <PortalCard>
            <p className="text-sm text-base-content/45">{t('meetings.emptyUpcoming')}</p>
          </PortalCard>
        ) : (
          <HorizontalCardCarousel>
            {upcoming.map((m) => renderMeetingCard(m))}
          </HorizontalCardCarousel>
        )}
      </section>

      {bookingAccessErrorText ? (
        <section className="space-y-5">
          <PortalCard>
            <p className="text-sm text-base-content/55">{bookingAccessErrorText}</p>
          </PortalCard>
        </section>
      ) : null}

      {pastMeetingsSection}
    </PortalTabFrame>
  );
};

export default PortalMeetingsTab;
