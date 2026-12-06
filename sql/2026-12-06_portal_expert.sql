-- Client portal Expert tab for German / Austrian citizenship cases.
-- Session-gated: expert identity, eligibility, opinion notes, and expert-classified documents.

CREATE OR REPLACE FUNCTION public.portal_get_expert(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.client_portal_sessions;
  v_lead_number TEXT;
  v_expert_name TEXT;
  v_expert_name_he TEXT;
  v_expert_photo TEXT;
  v_section TEXT;
  v_eligibility TEXT;
  v_notes JSONB;
  v_opinion TEXT;
  v_docs JSONB;
BEGIN
  v_session := public._portal_session_row(p_token);
  IF v_session IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_session.legacy_lead_id IS NOT NULL THEN
    SELECT
      COALESCE(NULLIF(TRIM(ll.lead_number::TEXT), ''), ll.id::TEXT),
      public._portal_role_display(public._portal_parse_employee_id(ll.expert_id::TEXT), NULL),
      public._portal_role_display_he(public._portal_parse_employee_id(ll.expert_id::TEXT), NULL),
      public._portal_role_photo(public._portal_parse_employee_id(ll.expert_id::TEXT), NULL),
      NULLIF(TRIM(ll.section_eligibility::TEXT), ''),
      NULLIF(TRIM(ll.eligibility_status::TEXT), ''),
      to_jsonb(ll.expert_notes),
      NULLIF(TRIM(ll.expert_opinion::TEXT), '')
    INTO
      v_lead_number,
      v_expert_name,
      v_expert_name_he,
      v_expert_photo,
      v_section,
      v_eligibility,
      v_notes,
      v_opinion
    FROM public.leads_lead ll
    WHERE ll.id = v_session.legacy_lead_id;
  ELSE
    SELECT
      COALESCE(NULLIF(TRIM(l.lead_number::TEXT), ''), NULLIF(TRIM(l.manual_id::TEXT), ''), l.id::TEXT),
      public._portal_role_display(public._portal_parse_employee_id(l.expert), l.expert),
      public._portal_role_display_he(public._portal_parse_employee_id(l.expert), l.expert),
      public._portal_role_photo(public._portal_parse_employee_id(l.expert), l.expert),
      NULLIF(TRIM(l.section_eligibility::TEXT), ''),
      NULLIF(TRIM(l.eligibility_status::TEXT), ''),
      to_jsonb(l.expert_notes),
      NULL
    INTO
      v_lead_number,
      v_expert_name,
      v_expert_name_he,
      v_expert_photo,
      v_section,
      v_eligibility,
      v_notes,
      v_opinion
    FROM public.leads l
    WHERE l.id = v_session.new_lead_id;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id::TEXT,
        'file_name', d.file_name,
        'storage_path', d.storage_path,
        'mime_type', d.mime_type,
        'file_size', d.file_size,
        'created_at', d.created_at,
        'uploaded_by', d.uploaded_by,
        'classification_slug', cls.slug,
        'classification_label', cls.label
      )
      ORDER BY d.created_at DESC
    ),
    '[]'::JSONB
  )
  INTO v_docs
  FROM public.lead_case_documents d
  LEFT JOIN public.case_document_classifications cls ON cls.id = d.classification_id
  WHERE v_lead_number IS NOT NULL
    AND d.lead_number = v_lead_number
    AND d.storage_path IS NOT NULL
    AND (d.onedrive_subfolder IS NULL OR d.onedrive_subfolder NOT ILIKE '%internal%')
    AND (
      COALESCE(cls.slug, '') = 'expert'
      OR COALESCE(cls.label, '') ILIKE '%expert%'
    );

  RETURN jsonb_build_object(
    'expert_name', v_expert_name,
    'expert_name_he', v_expert_name_he,
    'expert_photo_url', v_expert_photo,
    'section_eligibility', v_section,
    'eligibility_status', v_eligibility,
    'expert_notes', COALESCE(v_notes, '[]'::JSONB),
    'expert_opinion', v_opinion,
    'documents', COALESCE(v_docs, '[]'::JSONB)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.portal_get_expert(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
