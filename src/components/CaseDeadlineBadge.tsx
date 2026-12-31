import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BellAlertIcon,
  CalendarDaysIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  FlagIcon,
  PencilSquareIcon,
  XCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  caseDeadlineTone,
  daysUntilDeadline,
  deadlineRmqCopy,
  formatDeadlineDayCount,
  formatDeadlineLabel,
  formatDeadlinePretty,
  formatDeadlineTitle,
  normalizeDeadlineDate,
  recordDeadlineSends,
  resolveHandlerEmployeeId,
  saveCaseDeadline,
  sendDeadlineRmqToHandler,
} from '../lib/caseDeadline';

type Props = {
  client: any;
  employees?: Array<{ id?: unknown; display_name?: unknown }>;
  onSaved?: (patch: { case_deadline: string | null; case_deadline_note: string | null }) => void;
  size?: 'header' | 'compact';
  /** Hide the header pill until a date is saved. */
  hideWhenEmpty?: boolean;
  /** Render only the editor modal (trigger lives elsewhere). */
  hideTrigger?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

const TONE_CLASS: Record<'grey' | 'orange' | 'red', string> = {
  grey: 'bg-gray-100 text-gray-600 dark:bg-base-200 dark:text-base-content/60',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200',
  red: 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200',
};

const CaseDeadlineBadge: React.FC<Props> = ({
  client,
  employees = [],
  onSaved,
  size = 'header',
  hideWhenEmpty = false,
  hideTrigger = false,
  open: openProp,
  onOpenChange,
}) => {
  const storedDeadline = normalizeDeadlineDate(client?.case_deadline);
  const storedNote = String(client?.case_deadline_note || '').trim();
  const daysUntil = daysUntilDeadline(storedDeadline);
  const tone = caseDeadlineTone(daysUntil);
  const title = formatDeadlineTitle(daysUntil);
  const dayCount = formatDeadlineDayCount(daysUntil);
  const dateLine = storedDeadline ? formatDeadlinePretty(storedDeadline) : '';
  const hoverTitle = [dateLine, storedNote].filter(Boolean).join('\n');

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof onOpenChange === 'function';
  const open = isControlled ? Boolean(openProp) : internalOpen;
  const setOpen = (next: boolean) => {
    if (isControlled) onOpenChange?.(next);
    else setInternalOpen(next);
  };
  const [draftDate, setDraftDate] = useState(storedDeadline);
  const [draftNote, setDraftNote] = useState(storedNote);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) return;
    setDraftDate(storedDeadline);
    setDraftNote(storedNote);
  }, [open, storedDeadline, storedNote]);

  const showTrigger = !hideTrigger && !(hideWhenEmpty && !storedDeadline);
  const showModal = hideTrigger || !isControlled;

  const previewDays = useMemo(() => daysUntilDeadline(draftDate), [draftDate]);

  const save = async (nextDate: string | null, nextNote: string | null) => {
    setSaving(true);
    try {
      const { error } = await saveCaseDeadline({
        client,
        deadline: nextDate,
        note: nextNote,
      });
      if (error) {
        toast.error(error);
        return;
      }
      onSaved?.({ case_deadline: nextDate, case_deadline_note: nextNote });
      setOpen(false);
      toast.success(nextDate ? 'Deadline saved' : 'Deadline cleared');

      const days = daysUntilDeadline(nextDate);
      if (!nextDate || days == null || days > 7) return;
      const handlerId = resolveHandlerEmployeeId(client, employees);
      const { data: authData } = await supabase.auth.getUser();
      const authId = authData.user?.id;
      if (!authId || handlerId == null) return;
      const { data: sender } = await supabase.from('users').select('id').eq('auth_id', authId).maybeSingle();
      if (!sender?.id) return;
      const conversationId = await sendDeadlineRmqToHandler({
        senderUserId: String(sender.id),
        handlerEmployeeId: handlerId,
        content: deadlineRmqCopy({
          leadNumber: String(client?.lead_number || client?.id || ''),
          leadName: String(client?.name || 'this case'),
          deadline: nextDate,
          daysUntil: days,
          note: nextNote || '',
        }),
      });
      await recordDeadlineSends({
        client,
        deadline: nextDate,
        daysUntil: days,
        employeeId: handlerId,
        conversationId,
      });
    } finally {
      setSaving(false);
    }
  };

  const compact = size === 'compact';
  const StatusIcon =
    daysUntil == null
      ? FlagIcon
      : daysUntil < 0
        ? XCircleIcon
        : daysUntil === 0
          ? ExclamationTriangleIcon
          : daysUntil === 1
            ? BellAlertIcon
            : daysUntil <= 7
              ? ClockIcon
              : FlagIcon;

  return (
    <>
      {showTrigger ? (
        <button
          type="button"
          title={hoverTitle}
          onClick={() => setOpen(true)}
          className={`inline-flex max-w-[16rem] flex-col items-center justify-center rounded-2xl px-3 font-semibold leading-tight shadow-none transition-colors hover:opacity-90 ${
            compact ? 'py-1' : 'py-1.5'
          } ${TONE_CLASS[tone]}`}
        >
          <span className={`text-center ${compact ? 'text-[10px]' : 'text-[11px]'}`}>
            {title}
          </span>
          {dayCount ? (
            <span className={`mt-0.5 inline-flex max-w-full items-center gap-1 ${compact ? 'text-xs' : 'text-sm'}`}>
              <StatusIcon className={compact ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'} aria-hidden />
              <span className="truncate">{dayCount}</span>
            </span>
          ) : null}
        </button>
      ) : null}

      {showModal && open && typeof document !== 'undefined'
        ? createPortal(
            <div className="fixed inset-0 z-[12000] flex items-end sm:items-center justify-center p-0 sm:p-4">
              <button
                type="button"
                aria-label="Close"
                className="absolute inset-0 bg-slate-900/45"
                onClick={() => setOpen(false)}
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="case-deadline-title"
                className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl dark:bg-base-100"
              >
                <div className="mb-4 flex items-start justify-between gap-3">
                  <div>
                    <h2 id="case-deadline-title" className="text-base font-semibold text-base-content">
                      Case deadline
                    </h2>
                    <p className="mt-0.5 text-xs text-base-content/55">
                      When this case has to be submitted and dealt with
                    </p>
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm btn-square" onClick={() => setOpen(false)}>
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
                <label className="block">
                  <span className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                    Date
                  </span>
                  <span className="relative block">
                    <CalendarDaysIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" aria-hidden />
                    <input
                      type="date"
                      className="h-12 w-full rounded-2xl border-0 bg-neutral-100 pl-12 pr-4 text-sm font-medium text-neutral-900 outline-none ring-1 ring-inset ring-transparent transition placeholder:text-neutral-400 focus:bg-white focus:ring-neutral-900/15 dark:bg-base-200 dark:text-base-content dark:focus:bg-base-100"
                      value={draftDate}
                      onChange={(event) => setDraftDate(event.target.value)}
                    />
                  </span>
                  {draftDate ? (
                    <span className="mt-2 block text-xs font-medium text-neutral-500">
                      {formatDeadlineLabel(draftDate, previewDays)}
                    </span>
                  ) : null}
                </label>
                <label className="mt-4 block">
                  <span className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                    <PencilSquareIcon className="h-3.5 w-3.5" aria-hidden />
                    Note
                  </span>
                  <span className="relative block">
                    <textarea
                      className="min-h-[8rem] w-full resize-none rounded-2xl border border-neutral-300 bg-white px-4 py-3.5 text-sm leading-relaxed text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-neutral-900 focus:ring-2 focus:ring-neutral-900/10 dark:border-base-300 dark:bg-base-100 dark:text-base-content dark:placeholder:text-base-content/40 dark:focus:border-base-content"
                      placeholder="Shown when hovering the deadline badge"
                      value={draftNote}
                      onChange={(event) => setDraftNote(event.target.value)}
                      maxLength={500}
                    />
                    <span className="pointer-events-none absolute bottom-2.5 right-3 text-[10px] font-medium tabular-nums text-neutral-400">
                      {draftNote.length}/500
                    </span>
                  </span>
                </label>
                <div className="mt-5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={saving || (!storedDeadline && !storedNote)}
                    onClick={() => void save(null, null)}
                  >
                    Clear
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex h-12 min-w-[7.5rem] items-center justify-center rounded-full border border-base-300 bg-transparent px-8 text-base font-semibold text-base-content hover:bg-base-200 disabled:cursor-not-allowed disabled:opacity-50"
                      onClick={() => setOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-12 min-w-[7.5rem] items-center justify-center rounded-full bg-neutral px-8 text-base font-semibold text-neutral-content hover:bg-neutral/90 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={saving}
                      onClick={() => void save(draftDate || null, draftNote)}
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};

export default CaseDeadlineBadge;
