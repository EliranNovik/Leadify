-- Case submission deadline on new + legacy leads, plus RMQ reminder send log.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS case_deadline date,
  ADD COLUMN IF NOT EXISTS case_deadline_note text;

ALTER TABLE public.leads_lead
  ADD COLUMN IF NOT EXISTS case_deadline date,
  ADD COLUMN IF NOT EXISTS case_deadline_note text;

COMMENT ON COLUMN public.leads.case_deadline IS 'Date the case must be submitted / dealt with';
COMMENT ON COLUMN public.leads.case_deadline_note IS 'Optional note shown on the header deadline badge';
COMMENT ON COLUMN public.leads_lead.case_deadline IS 'Date the case must be submitted / dealt with';
COMMENT ON COLUMN public.leads_lead.case_deadline_note IS 'Optional note shown on the header deadline badge';

CREATE INDEX IF NOT EXISTS leads_case_deadline_idx
  ON public.leads (case_deadline)
  WHERE case_deadline IS NOT NULL;

CREATE INDEX IF NOT EXISTS leads_lead_case_deadline_idx
  ON public.leads_lead (case_deadline)
  WHERE case_deadline IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lead_deadline_sends (
  id bigserial PRIMARY KEY,
  lead_type text NOT NULL CHECK (lead_type IN ('new', 'legacy')),
  lead_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('reminder_7d', 'reminder_1d')),
  deadline_date date NOT NULL,
  employee_id integer,
  rmq_conversation_id bigint,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_type, lead_id, kind, deadline_date)
);

CREATE INDEX IF NOT EXISTS lead_deadline_sends_deadline_idx
  ON public.lead_deadline_sends (deadline_date DESC);

ALTER TABLE public.lead_deadline_sends ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.lead_deadline_sends TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.lead_deadline_sends_id_seq TO authenticated, service_role;

DROP POLICY IF EXISTS "Authenticated can read deadline sends" ON public.lead_deadline_sends;
CREATE POLICY "Authenticated can read deadline sends"
  ON public.lead_deadline_sends
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated can insert deadline sends" ON public.lead_deadline_sends;
CREATE POLICY "Authenticated can insert deadline sends"
  ON public.lead_deadline_sends
  FOR INSERT
  TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated can update deadline sends" ON public.lead_deadline_sends;
CREATE POLICY "Authenticated can update deadline sends"
  ON public.lead_deadline_sends
  FOR UPDATE
  TO authenticated
  USING (true)
  WITH CHECK (true);
