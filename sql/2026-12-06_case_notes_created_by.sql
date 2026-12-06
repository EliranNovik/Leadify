-- First-write attribution for Info tab Case notes (facts / special / general).
-- Backfills from last-edited so existing notes still show a person and date.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS facts_created_by TEXT,
  ADD COLUMN IF NOT EXISTS facts_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS special_notes_created_by TEXT,
  ADD COLUMN IF NOT EXISTS special_notes_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS general_notes_created_by TEXT,
  ADD COLUMN IF NOT EXISTS general_notes_created_at TIMESTAMPTZ;

ALTER TABLE public.leads_lead
  ADD COLUMN IF NOT EXISTS description_created_by TEXT,
  ADD COLUMN IF NOT EXISTS description_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS special_notes_created_by TEXT,
  ADD COLUMN IF NOT EXISTS special_notes_created_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notes_created_by TEXT,
  ADD COLUMN IF NOT EXISTS notes_created_at TIMESTAMPTZ;

UPDATE public.leads
SET
  facts_created_by = COALESCE(facts_created_by, facts_last_edited_by),
  facts_created_at = COALESCE(facts_created_at, facts_last_edited_at),
  special_notes_created_by = COALESCE(special_notes_created_by, special_notes_last_edited_by),
  special_notes_created_at = COALESCE(special_notes_created_at, special_notes_last_edited_at),
  general_notes_created_by = COALESCE(general_notes_created_by, general_notes_last_edited_by),
  general_notes_created_at = COALESCE(general_notes_created_at, general_notes_last_edited_at)
WHERE facts_last_edited_by IS NOT NULL
   OR special_notes_last_edited_by IS NOT NULL
   OR general_notes_last_edited_by IS NOT NULL;

UPDATE public.leads_lead
SET
  description_created_by = COALESCE(description_created_by, description_last_edited_by),
  description_created_at = COALESCE(description_created_at, description_last_edited_at),
  special_notes_created_by = COALESCE(special_notes_created_by, special_notes_last_edited_by),
  special_notes_created_at = COALESCE(special_notes_created_at, special_notes_last_edited_at),
  notes_created_by = COALESCE(notes_created_by, notes_last_edited_by),
  notes_created_at = COALESCE(notes_created_at, notes_last_edited_at)
WHERE description_last_edited_by IS NOT NULL
   OR special_notes_last_edited_by IS NOT NULL
   OR notes_last_edited_by IS NOT NULL;
