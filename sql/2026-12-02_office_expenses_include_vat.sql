-- Office expenses: with / without VAT (same meaning as lead_expenses.include_vat).

ALTER TABLE public.office_expenses
  ADD COLUMN IF NOT EXISTS include_vat boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.office_expenses.include_vat IS
  'When true, amount is exclusive of VAT and VAT should be added for reporting totals.';

CREATE INDEX IF NOT EXISTS idx_office_expenses_include_vat
  ON public.office_expenses (include_vat)
  WHERE include_vat = true;
