-- Paid / payment method on finance_expense_entries so Future Payments can
-- toggle paid for every recurring kind (not only office / loan / paid-by-office).

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS paid boolean NOT NULL DEFAULT false;

ALTER TABLE public.finance_expense_entries
  ADD COLUMN IF NOT EXISTS payment_method text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'finance_expense_entries_payment_method_chk'
  ) THEN
    ALTER TABLE public.finance_expense_entries
      ADD CONSTRAINT finance_expense_entries_payment_method_chk
      CHECK (
        payment_method IS NULL
        OR payment_method IN ('credit_card', 'bank_transfer', 'cash')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'finance_expense_entries_payment_method_paid_chk'
  ) THEN
    ALTER TABLE public.finance_expense_entries
      ADD CONSTRAINT finance_expense_entries_payment_method_paid_chk
      CHECK (paid = true OR payment_method IS NULL);
  END IF;
END;
$$;

COMMENT ON COLUMN public.finance_expense_entries.paid IS
  'Whether this registry occurrence is marked paid (Future Payments + sync for office/loan/paid-by-office destinations).';

COMMENT ON COLUMN public.finance_expense_entries.payment_method IS
  'How paid: credit_card, bank_transfer, or cash. Null while unpaid.';

CREATE INDEX IF NOT EXISTS idx_finance_expense_entries_paid
  ON public.finance_expense_entries (paid)
  WHERE paid = true;
