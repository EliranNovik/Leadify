-- Allow media expenses to be booked against a marketing channel (Finance → Add expense)
-- as well as the existing per–lead-source rows from Admin.

ALTER TABLE public.source_media_expense
  ADD COLUMN IF NOT EXISTS channel_id uuid REFERENCES public.channels (id) ON DELETE RESTRICT;

ALTER TABLE public.source_media_expense
  ALTER COLUMN lead_source_id DROP NOT NULL;

ALTER TABLE public.source_media_expense
  DROP CONSTRAINT IF EXISTS source_media_expense_target_chk;

ALTER TABLE public.source_media_expense
  ADD CONSTRAINT source_media_expense_target_chk CHECK (
    (lead_source_id IS NOT NULL AND channel_id IS NULL)
    OR (lead_source_id IS NULL AND channel_id IS NOT NULL)
  );

-- Keep the original unique key for source-based rows; add a matching one for channels.
CREATE UNIQUE INDEX IF NOT EXISTS source_media_expense_channel_month_key
  ON public.source_media_expense (channel_id, expense_month)
  WHERE channel_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_source_media_expense_channel_id
  ON public.source_media_expense (channel_id)
  WHERE channel_id IS NOT NULL;

COMMENT ON COLUMN public.source_media_expense.channel_id IS
  'Marketing channel this media spend belongs to. Mutually exclusive with lead_source_id.';
