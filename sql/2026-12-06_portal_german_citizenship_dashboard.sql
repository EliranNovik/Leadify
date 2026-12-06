-- German citizenship client portal dashboard.
-- Run in the Supabase SQL editor after sql/2026-12-06_leads_reference_number.sql
-- (Aktenzeichen lives on leads.reference_number / leads_lead.reference_number).
-- Portal clients read via RPC; staff write the progress row from the CRM.

CREATE TABLE IF NOT EXISTS public.portal_german_progress_stages (
  slug TEXT PRIMARY KEY,
  sort_order INT NOT NULL UNIQUE,
  label_en TEXT NOT NULL,
  label_he TEXT NOT NULL,
  optional BOOLEAN NOT NULL DEFAULT FALSE
);

INSERT INTO public.portal_german_progress_stages (slug, sort_order, label_en, label_he, optional) VALUES
  ('file_preparation', 1, 'File preparation and document collection', 'הכנת התיק ואיסוף מסמכים', FALSE),
  ('applications_dispatched', 2, 'Applications being dispatched', 'הבקשות נשלחות', FALSE),
  ('applications_received', 3, 'Applications received by the German Citizenship Department', 'הבקשות התקבלו במחלקת האזרחות הגרמנית', FALSE),
  ('reference_numbers_issued', 4, 'Official reference numbers issued', 'מספרי תיק רשמיים הונפקו', FALSE),
  ('under_review', 5, 'Applications under review by the German Citizenship Department', 'הבקשות בבחינה במחלקת האזרחות הגרמנית', FALSE),
  ('additional_docs_requested', 6, 'Additional documents or information requested', 'נתבקשו מסמכים או מידע נוספים', FALSE),
  ('additional_docs_submitted', 7, 'Additional documents submitted', 'המסמכים הנוספים הוגשו', FALSE),
  ('criminal_records_requested', 8, 'Criminal record certificates requested', 'נתבקשו תעודות יושר', TRUE),
  ('applications_approved', 9, 'Citizenship applications approved', 'בקשות האזרחות אושרו', FALSE),
  ('certificates_sent', 10, 'Naturalization certificates sent to the relevant German Embassy or Consulate', 'תעודות ההתאזרחות נשלחו לשגרירות או לקונסוליה הגרמנית הרלוונטית', FALSE)
ON CONFLICT (slug) DO UPDATE SET
  sort_order = EXCLUDED.sort_order,
  label_en = EXCLUDED.label_en,
  label_he = EXCLUDED.label_he,
  optional = EXCLUDED.optional;

CREATE TABLE IF NOT EXISTS public.portal_lead_german_progress (
  lead_key TEXT PRIMARY KEY,
  new_lead_id UUID,
  legacy_lead_id BIGINT,
  current_stage_slug TEXT NOT NULL REFERENCES public.portal_german_progress_stages(slug),
  criminal_record_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_portal_lead_german_progress_new
  ON public.portal_lead_german_progress (new_lead_id);
CREATE INDEX IF NOT EXISTS idx_portal_lead_german_progress_legacy
  ON public.portal_lead_german_progress (legacy_lead_id);

ALTER TABLE public.portal_lead_german_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS portal_lead_german_progress_all ON public.portal_lead_german_progress;
CREATE POLICY portal_lead_german_progress_all
  ON public.portal_lead_german_progress
  FOR ALL
  USING (true)
  WITH CHECK (true);

GRANT SELECT ON public.portal_german_progress_stages TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_lead_german_progress TO anon, authenticated;

CREATE OR REPLACE FUNCTION public._portal_german_progress_touch()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS portal_lead_german_progress_touch ON public.portal_lead_german_progress;
CREATE TRIGGER portal_lead_german_progress_touch
BEFORE UPDATE ON public.portal_lead_german_progress
FOR EACH ROW
EXECUTE FUNCTION public._portal_german_progress_touch();

CREATE OR REPLACE FUNCTION public._portal_is_german_citizenship(p_main_category TEXT, p_category TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    COALESCE(p_category, '') ~* 'german citizenship'
    OR (
      COALESCE(p_main_category, '') ~* '^germany$'
      AND COALESCE(p_category, '') !~* 'austria'
    )
    OR (
      COALESCE(p_category, '') ~* '(^|[/(])germany([/)]|$)'
      AND COALESCE(p_category, '') !~* 'austria'
    )
    OR (
      COALESCE(p_category, '') ~* 'german'
      AND COALESCE(p_category, '') !~* 'austria'
      AND COALESCE(p_main_category, '') !~* 'austria'
    );
$$;

CREATE OR REPLACE FUNCTION public.portal_get_german_dashboard(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
  v_lead JSONB;
  v_main_category TEXT;
  v_category TEXT;
  v_category_id TEXT;
  v_is_german BOOLEAN := FALSE;
  v_applicant_count INT;
  v_aktenzeichen TEXT;
  v_section TEXT;
  v_progress public.portal_lead_german_progress;
  v_lead_key TEXT;
  v_contact_count INT;
BEGIN
  v_session := public._portal_session_row(p_token);
  IF v_session IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_session.legacy_lead_id IS NOT NULL THEN
    SELECT public._portal_resolve_lead_ref(v_session.legacy_lead_id::TEXT) INTO v_lead;
    SELECT
      mc.name,
      COALESCE(c.name, ll.category::TEXT),
      ll.category_id::TEXT,
      NULLIF(TRIM(ll.reference_number::TEXT), ''),
      NULLIF(TRIM(ll.section_eligibility::TEXT), ''),
      NULLIF(ll.no_of_applicants, 0)
    INTO v_main_category, v_category, v_category_id, v_aktenzeichen, v_section, v_applicant_count
    FROM public.leads_lead ll
    LEFT JOIN public.misc_category c ON c.id::TEXT = ll.category_id::TEXT
    LEFT JOIN public.misc_maincategory mc ON mc.id = c.parent_id
    WHERE ll.id = v_session.legacy_lead_id;

    v_lead_key := 'legacy:' || v_session.legacy_lead_id::TEXT;

    SELECT COUNT(*)::INT INTO v_contact_count
    FROM public.lead_leadcontact llc
    WHERE llc.lead_id::TEXT = v_session.legacy_lead_id::TEXT;
  ELSE
    SELECT public._portal_resolve_lead_ref(v_session.new_lead_id::TEXT) INTO v_lead;
    SELECT
      mc.name,
      COALESCE(c.name, l.category::TEXT),
      l.category_id::TEXT,
      NULLIF(TRIM(l.reference_number::TEXT), ''),
      NULLIF(TRIM(l.section_eligibility::TEXT), ''),
      NULLIF(l.number_of_applicants_meeting, 0)
    INTO v_main_category, v_category, v_category_id, v_aktenzeichen, v_section, v_applicant_count
    FROM public.leads l
    LEFT JOIN public.misc_category c ON c.id::TEXT = l.category_id::TEXT
    LEFT JOIN public.misc_maincategory mc ON mc.id = c.parent_id
    WHERE l.id = v_session.new_lead_id;

    v_lead_key := 'new:' || lower(v_session.new_lead_id::TEXT);

    SELECT COUNT(*)::INT INTO v_contact_count
    FROM public.lead_leadcontact llc
    WHERE llc.newlead_id::TEXT = v_session.new_lead_id::TEXT;
  END IF;

  IF v_main_category IS NULL THEN
    SELECT r.main_category_name
    INTO v_main_category
    FROM public._portal_resolve_main_category_department(v_category_id, v_category) r
    LIMIT 1;
  END IF;

  v_is_german := public._portal_is_german_citizenship(v_main_category, v_category);

  IF NOT v_is_german THEN
    RETURN jsonb_build_object('is_german', FALSE);
  END IF;

  SELECT * INTO v_progress
  FROM public.portal_lead_german_progress
  WHERE lead_key = v_lead_key;

  RETURN jsonb_build_object(
    'is_german', TRUE,
    'family_name', v_lead ->> 'display_name',
    'file_number', v_lead ->> 'lead_number',
    'applicant_count', COALESCE(v_applicant_count, NULLIF(v_contact_count, 0), 1),
    'aktenzeichen', v_aktenzeichen,
    'section', v_section,
    'current_stage_slug', COALESCE(v_progress.current_stage_slug, 'file_preparation'),
    'criminal_record_applicable', COALESCE(v_progress.criminal_record_applicable, FALSE),
    'stages', (
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
          'slug', s.slug,
          'sort_order', s.sort_order,
          'label_en', s.label_en,
          'label_he', s.label_he,
          'optional', s.optional
        ) ORDER BY s.sort_order
      ), '[]'::jsonb)
      FROM public.portal_german_progress_stages s
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.portal_get_german_dashboard(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public._portal_is_german_citizenship(TEXT, TEXT) TO anon, authenticated;
