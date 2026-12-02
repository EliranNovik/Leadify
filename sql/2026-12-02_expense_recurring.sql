-- Recurring expense metadata on the shared Finance → Expenses registry.
-- Destination tables stay unchanged; frequency / due date / series link live here.

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS due_date date NULL;

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS recurrence_frequency text NULL;

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS recurrence_mode text NULL;

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS recurrence_group_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'finance_expense_entries_recurrence_frequency_check'
  ) THEN
    ALTER TABLE public.finance_expense_entries
      ADD CONSTRAINT finance_expense_entries_recurrence_frequency_check
      CHECK (
        recurrence_frequency IS NULL
        OR recurrence_frequency IN ('weekly', 'monthly', 'yearly')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'finance_expense_entries_recurrence_mode_check'
  ) THEN
    ALTER TABLE public.finance_expense_entries
      ADD CONSTRAINT finance_expense_entries_recurrence_mode_check
      CHECK (
        recurrence_mode IS NULL
        OR recurrence_mode IN ('first_only', 'generate_future')
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_finance_expense_entries_due_date
  ON public.finance_expense_entries (due_date DESC)
  WHERE due_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_finance_expense_entries_recurrence_group
  ON public.finance_expense_entries (recurrence_group_id)
  WHERE recurrence_group_id IS NOT NULL;

COMMENT ON COLUMN public.finance_expense_entries.due_date IS
  'When this occurrence is due (recurring expenses).';
COMMENT ON COLUMN public.finance_expense_entries.recurrence_frequency IS
  'weekly | monthly | yearly when this row is part of a recurring series.';
COMMENT ON COLUMN public.finance_expense_entries.recurrence_mode IS
  'first_only = only the first occurrence was saved; generate_future = series was materialized.';
COMMENT ON COLUMN public.finance_expense_entries.recurrence_group_id IS
  'Shared id linking all finance_expense_entries created from one recurring save.';
