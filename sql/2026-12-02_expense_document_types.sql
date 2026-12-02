-- Expense document labels: Proforma Invoice, Tax Invoice, Receipt.

ALTER TABLE public.finance_expense_documents
  DROP CONSTRAINT IF EXISTS finance_expense_documents_document_type_check;

-- Map legacy values onto the three labels used in Finance → Expenses.
UPDATE public.finance_expense_documents
SET document_type = CASE document_type
  WHEN 'invoice' THEN 'tax_invoice'
  WHEN 'other' THEN 'receipt'
  ELSE document_type
END
WHERE document_type IN ('invoice', 'other');

ALTER TABLE public.finance_expense_documents
  ALTER COLUMN document_type SET DEFAULT 'receipt';

ALTER TABLE public.finance_expense_documents
  ADD CONSTRAINT finance_expense_documents_document_type_check
  CHECK (document_type IN ('proforma_invoice', 'tax_invoice', 'receipt'));

COMMENT ON COLUMN public.finance_expense_documents.document_type IS
  'proforma_invoice | tax_invoice | receipt';
