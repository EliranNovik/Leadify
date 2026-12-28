-- Archive WhatsApp inbox contacts by a stable key (canonical phone, contact id, or client id).
-- A later chat from the same contact stays in Archive until the contact is restored.

CREATE TABLE IF NOT EXISTS public.whatsapp_contacts_archive (
  archive_key TEXT PRIMARY KEY,
  phone_number TEXT,
  contact_id INTEGER,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_contacts_archive_archived_at
  ON public.whatsapp_contacts_archive (archived_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_contacts_archive_phone
  ON public.whatsapp_contacts_archive (phone_number);

ALTER TABLE public.whatsapp_contacts_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "whatsapp_contacts_archive_authenticated_all" ON public.whatsapp_contacts_archive;
CREATE POLICY "whatsapp_contacts_archive_authenticated_all"
  ON public.whatsapp_contacts_archive
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_contacts_archive TO authenticated;

COMMENT ON TABLE public.whatsapp_contacts_archive IS
  'WhatsApp inbox contacts archived from /whatsapp. Matching uses canonical phone so a new chat from the same contact stays archived.';
