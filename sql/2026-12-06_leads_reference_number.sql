-- German authority file reference (Aktenzeichen) from Ermittlungsschreiben.
-- Same value on new leads and legacy leads so Smart Scan can automatch later scans.
-- Safe to run more than once.

ALTER TABLE public.leads
ADD COLUMN IF NOT EXISTS reference_number TEXT;

ALTER TABLE public.leads_lead
ADD COLUMN IF NOT EXISTS reference_number TEXT;

COMMENT ON COLUMN public.leads.reference_number IS
  'German authority Aktenzeichen from Ermittlungsschreiben (e.g. TSIITF-202406140192-E15).';
COMMENT ON COLUMN public.leads_lead.reference_number IS
  'German authority Aktenzeichen from Ermittlungsschreiben (e.g. TSIITF-202406140192-E15).';

CREATE INDEX IF NOT EXISTS idx_leads_reference_number
  ON public.leads (reference_number)
  WHERE reference_number IS NOT NULL AND btrim(reference_number) <> '';

CREATE INDEX IF NOT EXISTS idx_leads_lead_reference_number
  ON public.leads_lead (reference_number)
  WHERE reference_number IS NOT NULL AND btrim(reference_number) <> '';

INSERT INTO public.lead_case_document_types (name, sort_order)
SELECT 'Ermittlungsschreiben', 68
WHERE NOT EXISTS (
  SELECT 1
  FROM public.lead_case_document_types t
  WHERE lower(trim(t.name)) = lower('Ermittlungsschreiben')
);
