-- Lets the RMQ AI control page replace the text of a knowledge file.
-- Prefer sql/2026-11-30_rmq_ai_control_superuser_write.sql for the full Rules + Knowledge fix.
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
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_knowledge_chunks TO authenticated;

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
