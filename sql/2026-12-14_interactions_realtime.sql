-- Live inbox, sent, and interaction cards on the lead Interactions tab.
-- Run in the Supabase SQL editor. Safe to run more than once.

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'emails',
    'whatsapp_messages',
    'lead_manual_interactions',
    'leads_leadinteractions',
    'call_logs',
    'leads'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = table_name
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
    END IF;
  END LOOP;
END $$;
