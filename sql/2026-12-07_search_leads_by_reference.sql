-- Header search by German/Austrian official reference numbers (Aktenzeichen / Geschäftszahl).
-- Matches compact form so hyphens/spaces in stored leads_lead.reference_number still hit.
-- Run in the Supabase SQL editor.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_leads_reference_number_compact_trgm
  ON public.leads
  USING gin (
    (regexp_replace(upper(COALESCE(reference_number, '')), '[^A-Z0-9ÄÖÜ]', '', 'g')) gin_trgm_ops
  )
  WHERE reference_number IS NOT NULL AND btrim(reference_number) <> '';

CREATE INDEX IF NOT EXISTS idx_leads_lead_reference_number_compact_trgm
  ON public.leads_lead
  USING gin (
    (regexp_replace(upper(COALESCE(reference_number, '')), '[^A-Z0-9ÄÖÜ]', '', 'g')) gin_trgm_ops
  )
  WHERE reference_number IS NOT NULL AND btrim(reference_number) <> '';

CREATE OR REPLACE FUNCTION public.search_leads_by_reference(
  p_query TEXT,
  p_limit INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
SET statement_timeout = '4s'
AS $$
DECLARE
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 20), 40));
  v_raw TEXT := btrim(COALESCE(p_query, ''));
  v_compact TEXT;
  v_result JSONB;
BEGIN
  IF char_length(v_raw) < 4 THEN
    RETURN '[]'::jsonb;
  END IF;

  v_compact := regexp_replace(upper(v_raw), '[^A-Z0-9ÄÖÜ]', '', 'g');
  IF char_length(v_compact) < 4 THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.match_score DESC, x.created_at DESC NULLS LAST), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT *
    FROM (
      SELECT DISTINCT ON (lead_type, id)
        id,
        lead_number,
        manual_id,
        name,
        email,
        phone,
        mobile,
        topic,
        stage,
        created_at,
        status,
        master_id,
        category_id,
        lead_type,
        reference_number,
        match_score
      FROM (
        (
          SELECT
            l.id::text AS id,
            COALESCE(l.lead_number::text, l.id::text) AS lead_number,
            l.manual_id::text AS manual_id,
            COALESCE(l.name, '') AS name,
            COALESCE(l.email, '') AS email,
            COALESCE(l.phone::text, '') AS phone,
            COALESCE(l.mobile::text, '') AS mobile,
            COALESCE(l.topic, '') AS topic,
            COALESCE(l.stage::text, '') AS stage,
            l.created_at,
            l.status::text AS status,
            l.master_id::text AS master_id,
            l.category_id::text AS category_id,
            'new'::text AS lead_type,
            COALESCE(l.reference_number, '') AS reference_number,
            CASE
              WHEN regexp_replace(upper(COALESCE(l.reference_number, '')), '[^A-Z0-9ÄÖÜ]', '', 'g') = v_compact THEN 100
              WHEN regexp_replace(upper(COALESCE(l.reference_number, '')), '[^A-Z0-9ÄÖÜ]', '', 'g') LIKE v_compact || '%' THEN 90
              ELSE 80
            END AS match_score
          FROM public.leads l
          WHERE l.reference_number IS NOT NULL
            AND btrim(l.reference_number) <> ''
            AND (
              l.reference_number ILIKE ('%' || v_raw || '%')
              OR regexp_replace(upper(l.reference_number), '[^A-Z0-9ÄÖÜ]', '', 'g') LIKE ('%' || v_compact || '%')
            )
          ORDER BY match_score DESC, l.created_at DESC NULLS LAST
          LIMIT v_limit
        )
        UNION ALL
        (
          SELECT
            ll.id::text,
            COALESCE(
              NULLIF(btrim(COALESCE(ll.lead_number::text, '')), ''),
              NULLIF(btrim(COALESCE(ll.manual_id::text, '')), ''),
              ll.id::text
            ),
            ll.manual_id::text,
            COALESCE(ll.name, ''),
            COALESCE(ll.email, ''),
            COALESCE(ll.phone::text, ''),
            COALESCE(ll.mobile::text, ''),
            COALESCE(ll.topic, ''),
            COALESCE(ll.stage::text, ''),
            ll.cdate,
            ll.status::text,
            ll.master_id::text,
            ll.category_id::text,
            'legacy',
            COALESCE(ll.reference_number::text, ''),
            CASE
              WHEN regexp_replace(upper(COALESCE(ll.reference_number::text, '')), '[^A-Z0-9ÄÖÜ]', '', 'g') = v_compact THEN 100
              WHEN regexp_replace(upper(COALESCE(ll.reference_number::text, '')), '[^A-Z0-9ÄÖÜ]', '', 'g') LIKE v_compact || '%' THEN 90
              ELSE 80
            END AS match_score
          FROM public.leads_lead ll
          WHERE ll.reference_number IS NOT NULL
            AND btrim(ll.reference_number::text) <> ''
            AND (
              ll.reference_number::text ILIKE ('%' || v_raw || '%')
              OR regexp_replace(upper(ll.reference_number::text), '[^A-Z0-9ÄÖÜ]', '', 'g') LIKE ('%' || v_compact || '%')
            )
          ORDER BY match_score DESC, ll.cdate DESC NULLS LAST
          LIMIT v_limit
        )
      ) hits
      ORDER BY lead_type, id, match_score DESC
    ) deduped
    ORDER BY match_score DESC, created_at DESC NULLS LAST
    LIMIT v_limit
  ) x;

  RETURN COALESCE(v_result, '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.search_leads_by_reference(TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_leads_by_reference(TEXT, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
