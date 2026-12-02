-- With / without VAT on every finance expense rubric (same meaning as lead_expenses.include_vat).

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'lead_subcontractor_fees',
    'firm_management_costs',
    'source_media_expense',
    'office_rent_expense',
    'partner_draw_expense',
    'loan_payment_expense',
    'paid_by_office_expense'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS include_vat boolean NOT NULL DEFAULT false',
      t
    );
    EXECUTE format(
      'COMMENT ON COLUMN public.%I.include_vat IS %L',
      t,
      'When true, amount is exclusive of VAT and VAT should be added for reporting totals.'
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (include_vat) WHERE include_vat = true',
      'idx_' || t || '_include_vat',
      t
    );
  END LOOP;
END;
$$;
