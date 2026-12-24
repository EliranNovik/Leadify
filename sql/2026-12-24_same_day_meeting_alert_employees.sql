-- Same-day meeting alerts for employees 1 and 3.
-- Each employee confirms the alert on their own screen.
-- Run in the Supabase SQL editor. Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.same_day_meeting_alert_confirmations (
  id bigserial PRIMARY KEY,
  alert_id bigint NOT NULL REFERENCES public.same_day_meeting_alerts(id) ON DELETE CASCADE,
  employee_id integer NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alert_id, employee_id)
);

CREATE INDEX IF NOT EXISTS same_day_meeting_alert_confirmations_employee_idx
  ON public.same_day_meeting_alert_confirmations (employee_id, alert_id);

COMMENT ON TABLE public.same_day_meeting_alert_confirmations IS
  'Per-employee confirmation of a same-day client meeting alert. Employees 1 and 3 each confirm on their own screen.';

INSERT INTO public.same_day_meeting_alert_confirmations (alert_id, employee_id, confirmed_at)
SELECT
  id,
  COALESCE(confirmed_by_employee_id, 1),
  confirmed_at
FROM public.same_day_meeting_alerts
WHERE confirmed_at IS NOT NULL
ON CONFLICT (alert_id, employee_id) DO NOTHING;

ALTER TABLE public.same_day_meeting_alert_confirmations ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.same_day_meeting_alerts IS
  'Client meetings booked for the same Jerusalem day they were created. Employees 1 and 3 each confirm the alert.';
