-- Track which employee created a firm management / marketing management cost
-- (External Firms report + Finance → Expenses).

ALTER TABLE public.firm_management_costs
  ADD COLUMN IF NOT EXISTS created_by uuid;

COMMENT ON COLUMN public.firm_management_costs.created_by IS
  'Auth user id of the employee who created this cost line.';

CREATE INDEX IF NOT EXISTS idx_firm_management_costs_created_by
  ON public.firm_management_costs (created_by)
  WHERE created_by IS NOT NULL;
