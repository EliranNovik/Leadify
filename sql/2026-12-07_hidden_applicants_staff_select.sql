-- Let signed-in CRM employees read portal_hidden_case_handling_applicants.
-- Needed so AI chat (get_lead_case_file / search_case_handling) can skip people
-- staff hid on a lead because they belong to another file.
-- Run this if you already applied 2026-12-07_portal_case_handling_applicants.sql
-- before the SELECT grant was added.

GRANT SELECT ON public.portal_hidden_case_handling_applicants TO authenticated;

DROP POLICY IF EXISTS portal_hidden_applicants_select_authenticated
  ON public.portal_hidden_case_handling_applicants;
CREATE POLICY portal_hidden_applicants_select_authenticated
  ON public.portal_hidden_case_handling_applicants
  FOR SELECT
  TO authenticated
  USING (true);

NOTIFY pgrst, 'reload schema';
