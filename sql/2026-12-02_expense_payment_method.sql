-- How an office / loan / paid-by-office expense was settled when marked paid.
-- Values: credit_card | bank_transfer | cash (null while unpaid).

ALTER TABLE public.office_expenses
  ADD COLUMN IF NOT EXISTS payment_method text;

ALTER TABLE public.loan_payment_expense
  ADD COLUMN IF NOT EXISTS payment_method text;

ALTER TABLE public.paid_by_office_expense
  ADD COLUMN IF NOT EXISTS payment_method text;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['office_expenses', 'loan_payment_expense', 'paid_by_office_expense'] LOOP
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
  END LOOP;
END;
$$;

COMMENT ON COLUMN public.office_expenses.payment_method IS
  'How the expense was paid: credit_card, bank_transfer, or cash. Null while unpaid.';
COMMENT ON COLUMN public.loan_payment_expense.payment_method IS
  'How the repayment was paid: credit_card, bank_transfer, or cash. Null while unpaid.';
COMMENT ON COLUMN public.paid_by_office_expense.payment_method IS
  'How the office paid this out: credit_card, bank_transfer, or cash. Null while unpaid.';
