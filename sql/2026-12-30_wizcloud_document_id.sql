-- Per payment row: WizCloud income chart key (מפתח חשבון), e.g. 8001–8006.
-- This is not MainAccount (1=לקוחות) and not DocumentsDef.
-- payment_links snapshots the key at checkout so the tax receipt after pay uses it.

ALTER TABLE public.payment_plans
  ADD COLUMN IF NOT EXISTS wizcloud_income_account_key text NOT NULL DEFAULT '8001';

ALTER TABLE public.finances_paymentplanrow
  ADD COLUMN IF NOT EXISTS wizcloud_income_account_key text NOT NULL DEFAULT '8001';

ALTER TABLE public.payment_links
  ADD COLUMN IF NOT EXISTS wizcloud_income_account_key text;

COMMENT ON COLUMN public.payment_plans.wizcloud_income_account_key IS
  'WizCloud chart-of-accounts key (מפתח חשבון) the tax receipt posts income to. e.g. 8001 הכנסות חייבות, 8003 הכנסות נוטריון.';
COMMENT ON COLUMN public.finances_paymentplanrow.wizcloud_income_account_key IS
  'WizCloud chart-of-accounts key (מפתח חשבון) the tax receipt posts income to. e.g. 8001 הכנסות חייבות, 8003 הכנסות נוטריון.';
COMMENT ON COLUMN public.payment_links.wizcloud_income_account_key IS
  'Snapshot of the installment wizcloud_income_account_key at checkout. Used when issuing the WizCloud tax receipt after a successful card pay.';
