-- Case Handling sheets for the German/Austrian client portal applicants tile.
-- Run in the Supabase SQL editor. Portal clients read via RPC; they cannot query case_sheets.
-- Also stores applicants staff hide from the client-facing modal.

CREATE TABLE IF NOT EXISTS public.portal_hidden_case_handling_applicants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  new_lead_id UUID NULL REFERENCES public.leads (id) ON DELETE CASCADE,
  legacy_lead_id BIGINT NULL,
  applicant_key TEXT NOT NULL,
  hidden_by TEXT NULL,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT portal_hidden_applicants_one_lead CHECK (
    (new_lead_id IS NOT NULL AND legacy_lead_id IS NULL)
    OR (new_lead_id IS NULL AND legacy_lead_id IS NOT NULL)
  ),
  CONSTRAINT portal_hidden_applicants_key_len CHECK (
    char_length(btrim(applicant_key)) BETWEEN 1 AND 160
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_hidden_applicants_new
  ON public.portal_hidden_case_handling_applicants (new_lead_id, applicant_key)
  WHERE new_lead_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_hidden_applicants_legacy
  ON public.portal_hidden_case_handling_applicants (legacy_lead_id, applicant_key)
  WHERE legacy_lead_id IS NOT NULL;

ALTER TABLE public.portal_hidden_case_handling_applicants ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.portal_get_case_handling_sheets(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
  v_sheets JSONB;
BEGIN
  v_session := public._portal_session_row(p_token);
  IF v_session IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Session expired', 'sheets', '[]'::jsonb);
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'columns', COALESCE(s.columns, '[]'::jsonb),
        'rtl', COALESCE(s.rtl, false),
        'cells', COALESCE(cells.cells, '[]'::jsonb)
      )
      ORDER BY s.tab_position, s.created_at
    ),
    '[]'::jsonb
  )
  INTO v_sheets
  FROM public.case_sheets s
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'rowIndex', c.row_index,
        'colIndex', c.col_index,
        'value', c.value
      )
      ORDER BY c.row_index, c.col_index
    ) AS cells
    FROM public.case_sheet_cells c
    WHERE c.sheet_id = s.id
      AND NULLIF(btrim(c.value), '') IS NOT NULL
  ) cells ON TRUE
  WHERE
    (v_session.new_lead_id IS NOT NULL AND s.new_lead_id = v_session.new_lead_id)
    OR (v_session.legacy_lead_id IS NOT NULL AND s.legacy_lead_id = v_session.legacy_lead_id);

  RETURN jsonb_build_object(
    'ok', true,
    'sheets', COALESCE(v_sheets, '[]'::jsonb),
    'hidden_keys', COALESCE((
      SELECT jsonb_agg(h.applicant_key ORDER BY h.applicant_key)
      FROM public.portal_hidden_case_handling_applicants h
      WHERE
        (v_session.new_lead_id IS NOT NULL AND h.new_lead_id = v_session.new_lead_id)
        OR (v_session.legacy_lead_id IS NOT NULL AND h.legacy_lead_id = v_session.legacy_lead_id)
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_staff_set_case_handling_applicant_hidden(
  p_token UUID,
  p_applicant_key TEXT,
  p_hidden BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
  v_key TEXT;
BEGIN
  IF NOT public._portal_current_user_is_staff() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only signed-in employees can hide applicants.');
  END IF;

  v_session := public._portal_session_row(p_token);
  IF v_session IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Portal session expired.');
  END IF;

  v_key := lower(btrim(COALESCE(p_applicant_key, '')));
  IF v_key = '' OR char_length(v_key) > 160 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Missing applicant.');
  END IF;

  IF COALESCE(p_hidden, TRUE) THEN
    IF v_session.legacy_lead_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.portal_hidden_case_handling_applicants h
        WHERE h.legacy_lead_id = v_session.legacy_lead_id
          AND h.applicant_key = v_key
      ) THEN
        INSERT INTO public.portal_hidden_case_handling_applicants (
          legacy_lead_id, applicant_key, hidden_by
        )
        VALUES (
          v_session.legacy_lead_id,
          v_key,
          COALESCE(auth.jwt() ->> 'email', auth.uid()::TEXT)
        );
      END IF;
    ELSE
      IF NOT EXISTS (
        SELECT 1
        FROM public.portal_hidden_case_handling_applicants h
        WHERE h.new_lead_id = v_session.new_lead_id
          AND h.applicant_key = v_key
      ) THEN
        INSERT INTO public.portal_hidden_case_handling_applicants (
          new_lead_id, applicant_key, hidden_by
        )
        VALUES (
          v_session.new_lead_id,
          v_key,
          COALESCE(auth.jwt() ->> 'email', auth.uid()::TEXT)
        );
      END IF;
    END IF;
  ELSE
    DELETE FROM public.portal_hidden_case_handling_applicants h
    WHERE h.applicant_key = v_key
      AND (
        (v_session.new_lead_id IS NOT NULL AND h.new_lead_id = v_session.new_lead_id)
        OR (v_session.legacy_lead_id IS NOT NULL AND h.legacy_lead_id = v_session.legacy_lead_id)
      );
  END IF;

  RETURN jsonb_build_object('ok', true, 'applicant_key', v_key, 'hidden', COALESCE(p_hidden, TRUE));
END;
$$;

REVOKE ALL ON FUNCTION public.portal_get_case_handling_sheets(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_get_case_handling_sheets(UUID) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_staff_set_case_handling_applicant_hidden(UUID, TEXT, BOOLEAN)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.portal_staff_set_case_handling_applicant_hidden(UUID, TEXT, BOOLEAN)
  TO authenticated;

-- Signed-in CRM staff (AI chat) must be able to read who was hidden so those applicants
-- are ignored for this lead.
GRANT SELECT ON public.portal_hidden_case_handling_applicants TO authenticated;
DROP POLICY IF EXISTS portal_hidden_applicants_select_authenticated
  ON public.portal_hidden_case_handling_applicants;
CREATE POLICY portal_hidden_applicants_select_authenticated
  ON public.portal_hidden_case_handling_applicants
  FOR SELECT
  TO authenticated
  USING (true);

NOTIFY pgrst, 'reload schema';
