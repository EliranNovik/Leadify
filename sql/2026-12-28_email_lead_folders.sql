-- Custom folders for Email Leads threads (grouped by sender email).

CREATE TABLE IF NOT EXISTS public.email_lead_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_lead_folders_name_lower
  ON public.email_lead_folders (lower(btrim(name)));

CREATE TABLE IF NOT EXISTS public.email_lead_folder_items (
  sender_email TEXT PRIMARY KEY,
  folder_id UUID NOT NULL REFERENCES public.email_lead_folders(id) ON DELETE CASCADE,
  moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  moved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_email_lead_folder_items_folder_id
  ON public.email_lead_folder_items (folder_id);

ALTER TABLE public.email_lead_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_lead_folder_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_lead_folders_authenticated_all" ON public.email_lead_folders;
CREATE POLICY "email_lead_folders_authenticated_all"
  ON public.email_lead_folders
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "email_lead_folder_items_authenticated_all" ON public.email_lead_folder_items;
CREATE POLICY "email_lead_folder_items_authenticated_all"
  ON public.email_lead_folder_items
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_lead_folders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_lead_folder_items TO authenticated;

COMMENT ON TABLE public.email_lead_folders IS
  'Custom folders on the Email Leads page.';
COMMENT ON TABLE public.email_lead_folder_items IS
  'Email Leads threads assigned to a custom folder, keyed by sender email.';
