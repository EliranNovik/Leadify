-- WhatsApp Intake: multiple partner-referral templates per category, one per language.
-- Run in the Supabase SQL editor. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_category_config
  ADD COLUMN IF NOT EXISTS partner_referral_template_ids bigint[] NOT NULL DEFAULT ARRAY[]::bigint[];

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral_template_ids IS
  'whatsapp_templates_v2 ids for partner referral, usually the same template name in English and Hebrew.';

UPDATE public.whatsapp_intake_category_config
SET partner_referral_template_ids = ARRAY[partner_referral_template_id]
WHERE partner_referral_template_id IS NOT NULL
  AND (partner_referral_template_ids IS NULL OR partner_referral_template_ids = ARRAY[]::bigint[]);
