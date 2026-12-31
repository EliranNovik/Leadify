-- Approved Meta template used to open WhatsApp with webhook/Facebook leads
-- before the 24-hour session window exists. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_config
  ADD COLUMN IF NOT EXISTS outreach_template_id bigint;

ALTER TABLE public.whatsapp_intake_config
  ADD COLUMN IF NOT EXISTS outreach_template_ids bigint[] NOT NULL DEFAULT ARRAY[]::bigint[];

COMMENT ON COLUMN public.whatsapp_intake_config.outreach_template_id IS
  'Legacy single whatsapp_templates_v2.id. Prefer outreach_template_ids.';

COMMENT ON COLUMN public.whatsapp_intake_config.outreach_template_ids IS
  'whatsapp_templates_v2.id values for the first-contact family (Hebrew + English). Hebrew leads get he, everyone else gets en.';

UPDATE public.whatsapp_intake_config
SET outreach_template_ids = ARRAY[outreach_template_id]
WHERE outreach_template_id IS NOT NULL
  AND (outreach_template_ids IS NULL OR outreach_template_ids = ARRAY[]::bigint[]);
