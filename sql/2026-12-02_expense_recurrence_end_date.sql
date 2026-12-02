-- Optional end date for recurring expense series (stop future payments from this date).

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS recurrence_end_date date NULL;

COMMENT ON COLUMN public.finance_expense_entries.recurrence_end_date IS
  'When set, projected / future occurrences on or after this date are stopped.';
