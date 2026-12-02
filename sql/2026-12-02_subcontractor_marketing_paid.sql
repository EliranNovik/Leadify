-- Paid + payment method for subcontractor fees and marketing expenses
-- (source_media_expense + firm_management_costs for marketing management).

-- Subcontractor: paid/paid_at already exist; add payment_method.
ALTER TABLE public.lead_subcontractor_fees
  ADD COLUMN IF NOT EXISTS payment_method text;

-- Marketing media (source / channel).
ALTER TABLE public.source_media_expense
  ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false;

ALTER TABLE public.source_media_expense
  ADD COLUMN IF NOT EXISTS paid_at date;

ALTER TABLE public.source_media_expense
  ADD COLUMN IF NOT EXISTS payment_method text;

-- Marketing management (and other firm costs) — shared table.
ALTER TABLE public.firm_management_costs
  ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false;

ALTER TABLE public.firm_management_costs
  ADD COLUMN IF NOT EXISTS paid_at date;

ALTER TABLE public.firm_management_costs
  ADD COLUMN IF NOT EXISTS payment_method text;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'lead_subcontractor_fees',
    'source_media_expense',
    'firm_management_costs'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
      t,
      t || '_payment_method_chk'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (
         payment_method IS NULL
         OR payment_method IN (''credit_card'', ''bank_transfer'', ''cash'')
       )',
      t,
      t || '_payment_method_chk'
    );

    EXECUTE format(
      'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
      t,
      t || '_payment_method_paid_chk'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (
         paid = true OR payment_method IS NULL
       )',
      t,
      t || '_payment_method_paid_chk'
    );

    -- paid_at only meaningful when paid (source_media + firm_management).
    IF t IN ('source_media_expense', 'firm_management_costs') THEN
      EXECUTE format(
        'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
        t,
        t || '_paid_at_chk'
      );
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (
           paid = true OR paid_at IS NULL
         )',
        t,
        t || '_paid_at_chk'
      );
    END IF;
  END LOOP;
END;
$$;

COMMENT ON COLUMN public.lead_subcontractor_fees.payment_method IS
  'How the fee was paid: credit_card, bank_transfer, or cash. Null while unpaid.';

COMMENT ON COLUMN public.source_media_expense.paid IS
  'Whether this marketing media expense is marked paid.';
COMMENT ON COLUMN public.source_media_expense.paid_at IS
  'Date paid (date only; set when paid = true).';
COMMENT ON COLUMN public.source_media_expense.payment_method IS
  'How paid: credit_card, bank_transfer, or cash. Null while unpaid.';

COMMENT ON COLUMN public.firm_management_costs.paid IS
  'Whether this firm / marketing-management cost is marked paid.';
COMMENT ON COLUMN public.firm_management_costs.paid_at IS
  'Date paid (date only; set when paid = true).';
COMMENT ON COLUMN public.firm_management_costs.payment_method IS
  'How paid: credit_card, bank_transfer, or cash. Null while unpaid.';

CREATE INDEX IF NOT EXISTS idx_source_media_expense_paid
  ON public.source_media_expense (paid)
  WHERE paid = false;

CREATE INDEX IF NOT EXISTS idx_firm_management_costs_paid
  ON public.firm_management_costs (paid)
  WHERE paid = false;
