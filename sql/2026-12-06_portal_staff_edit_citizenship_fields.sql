-- Staff (signed-in CRM employees) can edit Aktenzeichen / Geschäftszahl and applicant count
-- from the German/Austrian client portal. Clients cannot call these RPCs.

CREATE OR REPLACE FUNCTION public._portal_current_user_is_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.users u
      WHERE (
        u.auth_id = auth.uid()
        OR (
          auth.jwt() ->> 'email' IS NOT NULL
          AND lower(COALESCE(u.email, '')) = lower(auth.jwt() ->> 'email')
        )
      )
      AND (
        u.is_active IS TRUE
        OR u.is_active IS NULL
        OR lower(COALESCE(u.is_active::text, 'true')) IN ('true', 't', '1')
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.portal_staff_can_edit(p_token UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
BEGIN
  IF NOT public._portal_current_user_is_staff() THEN
    RETURN FALSE;
  END IF;
  v_session := public._portal_session_row(p_token);
  RETURN v_session IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_staff_update_citizenship_fields(
  p_token UUID,
  p_aktenzeichen TEXT,
  p_applicant_count INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
  v_aktenzeichen TEXT;
  v_applicants INT;
BEGIN
  IF NOT public._portal_current_user_is_staff() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only signed-in employees can edit this.');
  END IF;

  v_session := public._portal_session_row(p_token);
  IF v_session IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Portal session expired.');
  END IF;

  v_aktenzeichen := NULLIF(TRIM(p_aktenzeichen), '');
  v_applicants := GREATEST(COALESCE(p_applicant_count, 1), 1);

  IF v_session.legacy_lead_id IS NOT NULL THEN
    UPDATE public.leads_lead
    SET
      reference_number = v_aktenzeichen,
      no_of_applicants = v_applicants
    WHERE id = v_session.legacy_lead_id;
  ELSE
    UPDATE public.leads
    SET
      reference_number = v_aktenzeichen,
      number_of_applicants_meeting = v_applicants
    WHERE id = v_session.new_lead_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'aktenzeichen', v_aktenzeichen,
    'applicant_count', v_applicants
  );
END;
$$;

REVOKE ALL ON FUNCTION public._portal_current_user_is_staff() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_staff_can_edit(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.portal_staff_update_citizenship_fields(UUID, TEXT, INT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.portal_staff_can_edit(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_staff_update_citizenship_fields(UUID, TEXT, INT) TO authenticated;

NOTIFY pgrst, 'reload schema';
