-- Same-day meeting alerts blocked staff meeting inserts for today.
-- The trigger writes to same_day_meeting_alerts, that table has row-level security,
-- and the trigger function ran as the signed-in user, so the meeting insert rolled back.
-- Run in the Supabase SQL editor. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.enqueue_same_day_meeting_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jerusalem_today date;
  created_day date;
BEGIN
  jerusalem_today := (timezone('Asia/Jerusalem', now()))::date;
  created_day := (timezone('Asia/Jerusalem', COALESCE(NEW.created_at, now())))::date;

  IF NEW.meeting_date IS DISTINCT FROM jerusalem_today THEN
    RETURN NEW;
  END IF;
  IF created_day IS DISTINCT FROM jerusalem_today THEN
    RETURN NEW;
  END IF;
  IF NEW.client_id IS NULL AND NEW.legacy_lead_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF lower(COALESCE(NEW.status, 'scheduled')) IN ('canceled', 'cancelled') THEN
    RETURN NEW;
  END IF;

  BEGIN
    INSERT INTO public.same_day_meeting_alerts (
      meeting_id,
      client_id,
      legacy_lead_id,
      meeting_date,
      meeting_time,
      meeting_location
    ) VALUES (
      NEW.id,
      NEW.client_id,
      NEW.legacy_lead_id,
      NEW.meeting_date,
      NEW.meeting_time,
      NEW.meeting_location
    )
    ON CONFLICT (meeting_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'same-day meeting alert failed for meeting %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_same_day_meeting_alert() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_same_day_meeting_alert() TO authenticated, anon, service_role;

DROP TRIGGER IF EXISTS meetings_same_day_alert ON public.meetings;
CREATE TRIGGER meetings_same_day_alert
AFTER INSERT ON public.meetings
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_same_day_meeting_alert();
