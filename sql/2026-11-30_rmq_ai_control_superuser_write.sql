-- RMQ AI Control Center: Rules (ai_chat_guides) + knowledge write access for superusers.
-- Fixes saves that failed even when the UI treated the user as a superuser:
--   1) policies used an inline users lookup instead of is_app_superuser() (SECURITY DEFINER)
--   2) table GRANTs for authenticated were missing on newer AI tables
-- Run in the Supabase SQL editor. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.is_app_superuser()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_id = auth.uid()
      AND (
        u.is_superuser IS TRUE
        OR u.is_superuser::text IN ('true', 't', '1')
      )
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_app_superuser() TO authenticated;

-- ---------------------------------------------------------------------------
-- Rules / behaviour / service guides
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.ai_chat_guides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (category IN ('rule', 'behavior', 'service')),
  title text NOT NULL,
  body text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_chat_guides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_chat_guides_select ON public.ai_chat_guides;
CREATE POLICY ai_chat_guides_select
ON public.ai_chat_guides
FOR SELECT
TO authenticated
USING (true);

DROP POLICY IF EXISTS ai_chat_guides_insert ON public.ai_chat_guides;
CREATE POLICY ai_chat_guides_insert
ON public.ai_chat_guides
FOR INSERT
TO authenticated
WITH CHECK (public.is_app_superuser());

DROP POLICY IF EXISTS ai_chat_guides_update ON public.ai_chat_guides;
CREATE POLICY ai_chat_guides_update
ON public.ai_chat_guides
FOR UPDATE
TO authenticated
USING (public.is_app_superuser())
WITH CHECK (public.is_app_superuser());

DROP POLICY IF EXISTS ai_chat_guides_delete ON public.ai_chat_guides;
CREATE POLICY ai_chat_guides_delete
ON public.ai_chat_guides
FOR DELETE
TO authenticated
USING (public.is_app_superuser());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_guides TO authenticated;

-- ---------------------------------------------------------------------------
-- Knowledge files / chunks (control page edit + firm ingest)
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_knowledge_files TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_knowledge_chunks TO authenticated;

DROP POLICY IF EXISTS ai_knowledge_files_update ON public.ai_knowledge_files;
CREATE POLICY ai_knowledge_files_update
ON public.ai_knowledge_files
FOR UPDATE
TO authenticated
USING (auth.uid() IS NOT NULL AND public.is_app_superuser())
WITH CHECK (auth.uid() IS NOT NULL AND public.is_app_superuser());

DROP POLICY IF EXISTS ai_knowledge_files_delete ON public.ai_knowledge_files;
CREATE POLICY ai_knowledge_files_delete
ON public.ai_knowledge_files
FOR DELETE
TO authenticated
USING (auth.uid() IS NOT NULL AND public.is_app_superuser());

-- Keep insert open for personal playbooks; firm-wide rows still require a logged-in user.
DROP POLICY IF EXISTS ai_knowledge_files_write ON public.ai_knowledge_files;
CREATE POLICY ai_knowledge_files_write
ON public.ai_knowledge_files
FOR INSERT
TO authenticated
WITH CHECK (
  auth.uid() IS NOT NULL
  AND (
    scope IS DISTINCT FROM 'firm'
    OR public.is_app_superuser()
  )
);

DROP POLICY IF EXISTS ai_knowledge_chunks_update ON public.ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_update
ON public.ai_knowledge_chunks
FOR UPDATE
TO authenticated
USING (auth.uid() IS NOT NULL AND public.is_app_superuser())
WITH CHECK (auth.uid() IS NOT NULL AND public.is_app_superuser());

DROP POLICY IF EXISTS ai_knowledge_chunks_delete ON public.ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_delete
ON public.ai_knowledge_chunks
FOR DELETE
TO authenticated
USING (auth.uid() IS NOT NULL AND public.is_app_superuser());

DROP POLICY IF EXISTS ai_knowledge_chunks_write ON public.ai_knowledge_chunks;
CREATE POLICY ai_knowledge_chunks_write
ON public.ai_knowledge_chunks
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() IS NOT NULL);
