-- Fix duplicate new-lead proforma numbers (e.g. many rows all named "2026-1700 Proforma").
--
-- Cause: generateProformaName() scanned payment_plans in the browser. PostgREST returns at most
-- 1000 rows, so once that page no longer contained the true max, every new invoice reused max+1.
--
-- This RPC takes a transaction lock, scans every payment_plans.proforma and proformainvoice.notes
-- row, and advances a per-year counter so concurrent creates cannot collide.
-- Run in the Supabase SQL editor.

CREATE TABLE IF NOT EXISTS public.proforma_year_counters (
    year integer PRIMARY KEY,
    last_number integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.proforma_year_counters IS
    'Highest allocated YYYY-N proforma serial per calendar year. Floor only; data scan can raise it.';

ALTER TABLE public.proforma_year_counters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.proforma_year_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.proforma_serial_from_label(p_label text, p_year integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT NULLIF(
        (regexp_match(
            COALESCE(p_label, ''),
            '(^|[^0-9])' || p_year::text || '-([0-9]+)[[:space:]]+Proforma'
        ))[2],
        ''
    )::integer;
$$;

CREATE OR REPLACE FUNCTION public.payment_plan_proforma_label(p_proforma jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_raw text;
    v_parsed jsonb;
BEGIN
    IF p_proforma IS NULL THEN
        RETURN NULL;
    END IF;

    IF jsonb_typeof(p_proforma) = 'object' THEN
        RETURN NULLIF(btrim(p_proforma->>'proformaName'), '');
    END IF;

    v_raw := p_proforma #>> '{}';
    IF v_raw IS NULL OR btrim(v_raw) = '' THEN
        RETURN NULL;
    END IF;

    BEGIN
        v_parsed := v_raw::jsonb;
        IF jsonb_typeof(v_parsed) = 'object' THEN
            RETURN NULLIF(btrim(v_parsed->>'proformaName'), '');
        END IF;
    EXCEPTION WHEN others THEN
        NULL;
    END;

    RETURN NULLIF(btrim(v_raw), '');
END;
$$;

CREATE OR REPLACE FUNCTION public.max_existing_proforma_serial(p_year integer)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
    v_from_plans integer := 0;
    v_from_legacy integer := 0;
BEGIN
    -- Read the raw text so jsonb and text columns both work, and a broken JSON row cannot abort the max.
    SELECT COALESCE(
        MAX(
            public.proforma_serial_from_label(
                COALESCE(
                    (regexp_match(pp.proforma::text, '"proformaName"\s*:\s*"([^"]+)"'))[1],
                    pp.proforma::text
                ),
                p_year
            )
        ),
        0
    )
    INTO v_from_plans
    FROM public.payment_plans pp
    WHERE pp.proforma IS NOT NULL
      AND pp.proforma::text LIKE '%' || p_year::text || '-%';

    BEGIN
        SELECT COALESCE(MAX(public.proforma_serial_from_label(pi.notes, p_year)), 0)
        INTO v_from_legacy
        FROM public.proformainvoice pi
        WHERE pi.notes IS NOT NULL
          AND pi.notes LIKE '%' || p_year::text || '-%Proforma%';
    EXCEPTION
        WHEN undefined_table THEN
            v_from_legacy := 0;
    END;

    RETURN GREATEST(v_from_plans, v_from_legacy);
END;
$$;

CREATE OR REPLACE FUNCTION public.allocate_next_proforma_name(p_year integer DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_year integer;
    v_data_max integer;
    v_last integer;
    v_next integer;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    v_year := COALESCE(
        p_year,
        EXTRACT(YEAR FROM timezone('Asia/Jerusalem', now()))::integer
    );

    PERFORM pg_advisory_xact_lock(hashtext('allocate_next_proforma_name'));

    INSERT INTO public.proforma_year_counters (year, last_number)
    VALUES (v_year, 0)
    ON CONFLICT (year) DO NOTHING;

    SELECT last_number
    INTO v_last
    FROM public.proforma_year_counters
    WHERE year = v_year
    FOR UPDATE;

    v_data_max := public.max_existing_proforma_serial(v_year);
    v_next := GREATEST(COALESCE(v_last, 0), COALESCE(v_data_max, 0)) + 1;

    UPDATE public.proforma_year_counters
    SET last_number = v_next,
        updated_at = now()
    WHERE year = v_year;

    -- Pad to at least 2 digits. PostgreSQL lpad() truncates when the serial is
    -- already longer than the requested width, which turned 4693 into 46.
    RETURN v_year::text || '-' || CASE
        WHEN v_next < 10 THEN '0' || v_next::text
        ELSE v_next::text
    END || ' Proforma';
END;
$$;

REVOKE ALL ON FUNCTION public.proforma_serial_from_label(text, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.payment_plan_proforma_label(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.max_existing_proforma_serial(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.allocate_next_proforma_name(integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.proforma_serial_from_label(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.payment_plan_proforma_label(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.max_existing_proforma_serial(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.allocate_next_proforma_name(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
