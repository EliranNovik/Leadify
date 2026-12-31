-- Intake assistant notes per CRM lead source (misc_leadsource).
-- Safe to run more than once. Does not create sources.

CREATE TABLE IF NOT EXISTS public.whatsapp_intake_source_config (
  source_id bigint PRIMARY KEY REFERENCES public.misc_leadsource(id) ON DELETE CASCADE,
  remarks text,
  differences text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

COMMENT ON TABLE public.whatsapp_intake_source_config IS
  'Optional AI intake remarks and source-specific differences for an existing misc_leadsource row.';

COMMENT ON COLUMN public.whatsapp_intake_source_config.remarks IS
  'Notes the intake assistant should keep in mind for leads from this source.';

COMMENT ON COLUMN public.whatsapp_intake_source_config.differences IS
  'How inquiries from this landing source typically differ from other sources.';

ALTER TABLE public.whatsapp_intake_source_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_intake_source_config_select ON public.whatsapp_intake_source_config;
CREATE POLICY whatsapp_intake_source_config_select
ON public.whatsapp_intake_source_config FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS whatsapp_intake_source_config_write ON public.whatsapp_intake_source_config;
CREATE POLICY whatsapp_intake_source_config_write
ON public.whatsapp_intake_source_config FOR ALL TO authenticated
USING (public.is_app_superuser())
WITH CHECK (public.is_app_superuser());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_intake_source_config TO authenticated;
