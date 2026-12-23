-- WhatsApp Intake: per-category partner referral templates.
-- Run in the Supabase SQL editor. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_category_config
  ADD COLUMN IF NOT EXISTS partner_referral boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS partner_referral_template_id bigint,
  ADD COLUMN IF NOT EXISTS partner_referral_template_ids bigint[] NOT NULL DEFAULT ARRAY[]::bigint[];

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral IS
  'When true, this category is handled by partners rather than the office.';

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral_template_id IS
  'Legacy single whatsapp_templates_v2.id. Prefer partner_referral_template_ids.';

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral_template_ids IS
  'whatsapp_templates_v2 ids for partner referral, usually the same template name in English and Hebrew.';

ALTER TABLE public.whatsapp_intake_sessions
  ADD COLUMN IF NOT EXISTS partner_referral_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS partner_referral_template_id bigint;
