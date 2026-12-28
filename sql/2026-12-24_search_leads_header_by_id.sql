-- Header search by contact ID / passport (also the WizCloud account key).
-- Safe to re-run. Apply in the Supabase SQL editor.
-- The CRM also has a table fallback, so header search still works before this runs.

CREATE INDEX IF NOT EXISTS idx_leads_contact_id_passport_compact
  ON public.leads_contact (
    lower(regexp_replace(coalesce(id_passport, ''), '[\s-]', '', 'g'))
  )
  WHERE id_passport IS NOT NULL
    AND btrim(id_passport) <> ''
    AND id_passport <> '---';

DROP FUNCTION IF EXISTS public.search_leads_header_by_id(text, integer);

CREATE OR REPLACE FUNCTION public.search_leads_header_by_id(
  p_query text,
  p_limit integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
SET statement_timeout = '3s'
AS $$
DECLARE
  v_raw text := btrim(COALESCE(p_query, ''));
  v_compact text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 40);
  v_result jsonb;
BEGIN
  v_compact := regexp_replace(v_raw, '[\s-]', '', 'g');
  IF length(v_compact) < 4 OR length(v_compact) > 15 THEN
    RETURN '[]'::jsonb;
  END IF;
  IF v_compact !~ '^[A-Za-z0-9]+$' OR v_compact !~ '[0-9]' THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.match_score DESC, x.created_at DESC NULLS LAST), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT *
    FROM (
      SELECT DISTINCT ON (lead_type, id, contact_id) *
      FROM (
        SELECT
          COALESCE(llc.newlead_id::text, ll.id::text) AS id,
          COALESCE(nl.lead_number::text, NULLIF(btrim(COALESCE(ll.lead_number::text, '')), ''), ll.id::text, '') AS lead_number,
          COALESCE(nl.manual_id::text, ll.manual_id::text) AS manual_id,
          COALESCE(lc.name, nl.name, ll.name, '') AS name,
          COALESCE(lc.email, nl.email, ll.email, '') AS email,
          COALESCE(lc.phone::text, nl.phone::text, ll.phone::text, '') AS phone,
          COALESCE(lc.mobile::text, nl.mobile::text, ll.mobile::text, '') AS mobile,
          COALESCE(nl.topic, ll.topic, '') AS topic,
          COALESCE(nl.stage::text, ll.stage::text, '') AS stage,
          COALESCE(nl.created_at, ll.cdate) AS created_at,
          COALESCE(nl.status::text, ll.status::text) AS status,
          COALESCE(nl.master_id::text, ll.master_id::text) AS master_id,
          COALESCE(nl.category_id::text, ll.category_id::text) AS category_id,
          CASE WHEN nl.id IS NOT NULL THEN 'new' ELSE 'legacy' END AS lead_type,
          true AS is_contact,
          lc.name AS contact_name,
          (lower(btrim(COALESCE(llc.main::text, ''))) IN ('true', 't', '1', 'yes', 'y')) AS is_main_contact,
          lc.id::text AS contact_id,
          lc.portal_profile_image_path::text AS portal_profile_image_path,
          lc.id_passport AS id_passport,
          CASE
            WHEN lower(regexp_replace(coalesce(lc.id_passport, ''), '[\s-]', '', 'g')) = lower(v_compact) THEN 98
            WHEN lower(regexp_replace(coalesce(lc.id_passport, ''), '[\s-]', '', 'g')) LIKE lower(v_compact) || '%' THEN 92
            ELSE 86
          END AS match_score
        FROM public.leads_contact lc
        JOIN public.lead_leadcontact llc ON llc.contact_id = lc.id
        LEFT JOIN public.leads nl ON nl.id = llc.newlead_id
        LEFT JOIN public.leads_lead ll ON ll.id = llc.lead_id
        WHERE lc.id_passport IS NOT NULL
          AND btrim(lc.id_passport) <> ''
          AND lc.id_passport <> '---'
          AND lower(regexp_replace(lc.id_passport, '[\s-]', '', 'g')) LIKE ('%' || lower(v_compact) || '%')
          AND COALESCE(llc.newlead_id::text, ll.id::text) IS NOT NULL
      ) hits
      ORDER BY lead_type, id, contact_id, match_score DESC
    ) deduped
    ORDER BY match_score DESC, created_at DESC NULLS LAST
    LIMIT v_limit
  ) x;

  RETURN COALESCE(v_result, '[]'::jsonb);
END;
$$;

GRANT EXECUTE ON FUNCTION public.search_leads_header_by_id(text, integer)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
