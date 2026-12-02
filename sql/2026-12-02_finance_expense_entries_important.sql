-- Mark expenses as important on the finance registry (expenses report icon).

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS important boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.finance_expense_entries.important IS
  'User-flagged important expense; shown as an icon on the Finance → Expenses report.';

CREATE INDEX IF NOT EXISTS idx_finance_expense_entries_important
  ON public.finance_expense_entries (important)
  WHERE important = true;
