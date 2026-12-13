-- Full inbound webhook/form payload as received by the backend (POST /hook/catch, Facebook import).
-- Displayed on the external-user Marketing tab. Safe to run more than once.

ALTER TABLE leads
ADD COLUMN IF NOT EXISTS inbound_request_body jsonb DEFAULT NULL;

COMMENT ON COLUMN leads.inbound_request_body IS
  'Raw request the backend received when this lead was created (body + query). NULL for leads created in the CRM.';
