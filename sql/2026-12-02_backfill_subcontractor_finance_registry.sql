-- Backfill finance_expense_entries for existing lead_subcontractor_fees so the
-- Finance Expenses page shows Kind = Subcontractor, Category = Subcontractor fee,
-- and created_by from the fee row.

INSERT INTO public.finance_expense_entries (
  kind,
  destination_table,
  destination_id,
  expense_date,
  amount,
  currency_code,
  firm_id,
  new_lead_id,
  legacy_lead_id,
  category_label,
  vendor_label,
  notes,
  created_by,
  updated_at
)
SELECT
  'subcontractor'::text AS kind,
  'lead_subcontractor_fees'::text AS destination_table,
  f.id::text AS destination_id,
  (f.created_at AT TIME ZONE 'UTC')::date AS expense_date,
  COALESCE(f.amount, 0) AS amount,
  COALESCE(c.iso_code, c.name, 'ILS') AS currency_code,
  f.firm_id,
  f.new_lead_id,
  f.legacy_lead_id,
  'Subcontractor fee'::text AS category_label,
  firm.name AS vendor_label,
  f.notes,
  f.created_by,
  now() AS updated_at
FROM public.lead_subcontractor_fees f
LEFT JOIN public.accounting_currencies c ON c.id = f.currency_id
LEFT JOIN public.firms firm ON firm.id = f.firm_id
WHERE NOT EXISTS (
  SELECT 1
  FROM public.finance_expense_entries e
  WHERE e.destination_table = 'lead_subcontractor_fees'
    AND e.destination_id = f.id::text
)
ON CONFLICT (destination_table, destination_id) DO UPDATE
SET
  kind = EXCLUDED.kind,
  category_label = COALESCE(NULLIF(public.finance_expense_entries.category_label, ''), EXCLUDED.category_label),
  vendor_label = COALESCE(public.finance_expense_entries.vendor_label, EXCLUDED.vendor_label),
  created_by = COALESCE(public.finance_expense_entries.created_by, EXCLUDED.created_by),
  firm_id = COALESCE(public.finance_expense_entries.firm_id, EXCLUDED.firm_id),
  new_lead_id = COALESCE(public.finance_expense_entries.new_lead_id, EXCLUDED.new_lead_id),
  legacy_lead_id = COALESCE(public.finance_expense_entries.legacy_lead_id, EXCLUDED.legacy_lead_id),
  amount = EXCLUDED.amount,
  currency_code = COALESCE(public.finance_expense_entries.currency_code, EXCLUDED.currency_code),
  updated_at = now();

-- Fix any existing registry rows that point at fee lines but have the wrong kind/category.
UPDATE public.finance_expense_entries e
SET
  kind = 'subcontractor',
  category_label = COALESCE(NULLIF(e.category_label, ''), 'Subcontractor fee'),
  updated_at = now()
WHERE e.destination_table = 'lead_subcontractor_fees'
  AND (e.kind IS DISTINCT FROM 'subcontractor'
    OR e.category_label IS NULL
    OR btrim(e.category_label) = '');
