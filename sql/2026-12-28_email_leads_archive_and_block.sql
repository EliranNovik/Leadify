-- Archive Email Leads threads by sender, and allow staff to block senders
-- from the Email Leads Actions menu.

CREATE TABLE IF NOT EXISTS public.email_leads_archive (
  sender_email TEXT PRIMARY KEY,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_email_leads_archive_archived_at
  ON public.email_leads_archive (archived_at DESC);

ALTER TABLE public.email_leads_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_leads_archive_authenticated_all" ON public.email_leads_archive;
CREATE POLICY "email_leads_archive_authenticated_all"
  ON public.email_leads_archive
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, DELETE ON public.email_leads_archive TO authenticated;

COMMENT ON TABLE public.email_leads_archive IS
  'Sender emails archived from the Email Leads inbox (hidden from main list until restored).';

CREATE TABLE IF NOT EXISTS public.blocked_email_senders (
  sender_email text PRIMARY KEY,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.blocked_email_senders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "blocked_email_senders_authenticated_all" ON public.blocked_email_senders;
CREATE POLICY "blocked_email_senders_authenticated_all"
  ON public.blocked_email_senders
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, DELETE ON public.blocked_email_senders TO authenticated;
GRANT SELECT ON public.blocked_email_senders TO anon, service_role;

CREATE OR REPLACE FUNCTION public.reject_blocked_email_sender()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.sender_email IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.blocked_email_senders b
       WHERE b.sender_email = lower(btrim(NEW.sender_email))
     )
  THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reject_blocked_email_sender ON public.emails;
CREATE TRIGGER trg_reject_blocked_email_sender
  BEFORE INSERT OR UPDATE OF sender_email ON public.emails
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_blocked_email_sender();
