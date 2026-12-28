-- Email Intake: partner-referral email templates per category.
-- Reuses the existing Refer to partners toggle on whatsapp_intake_category_config.
-- Run in the Supabase SQL editor. Safe to run more than once.

ALTER TABLE public.whatsapp_intake_category_config
  ADD COLUMN IF NOT EXISTS partner_referral_email_template_id bigint,
  ADD COLUMN IF NOT EXISTS partner_referral_email_template_ids bigint[] NOT NULL DEFAULT ARRAY[]::bigint[];

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral_email_template_id IS
  'Legacy single misc_emailtemplate.id for email partner referral. Prefer partner_referral_email_template_ids.';

COMMENT ON COLUMN public.whatsapp_intake_category_config.partner_referral_email_template_ids IS
  'misc_emailtemplate ids for email partner referral, usually the same template name in English and Hebrew.';
