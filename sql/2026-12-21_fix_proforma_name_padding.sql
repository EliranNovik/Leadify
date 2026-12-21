-- Fix allocate_next_proforma_name() truncating serials above 99.
--
-- PostgreSQL lpad(text, 2) cuts the string when it is already longer than 2 characters,
-- so serial 4693 was returned as "2026-46 Proforma", 4700 as "2026-47 Proforma", and so on.
-- Re-run this in the Supabase SQL editor. It replaces the allocator only; existing
-- duplicate labels are left unchanged.
--
-- Depends on the helpers created by sql/2026-12-07_allocate_next_proforma_name.sql.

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

    -- Pad to at least 2 digits without truncating serials such as 4693 or 5100.
    RETURN v_year::text || '-' || CASE
        WHEN v_next < 10 THEN '0' || v_next::text
        ELSE v_next::text
    END || ' Proforma';
END;
$$;

REVOKE ALL ON FUNCTION public.allocate_next_proforma_name(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.allocate_next_proforma_name(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
