-- Deleting a project file: the list entry (project_attachments) and the stored
-- file (project-files/<project_id>/<file>) go together.
--
-- Who may delete: the person who uploaded it, or an admin or lead who can see
-- the project. Before, any member of the project's company could delete
-- anyone's attachment row, and nobody could delete the stored file (there was
-- no storage DELETE policy), so files would have been left behind.

BEGIN;

-- The stored file. The Storage API looks the row up (SELECT, already allowed
-- by "Read files for visible projects") and then deletes it.
DROP POLICY IF EXISTS "Delete files for visible projects" ON storage.objects;
CREATE POLICY "Delete files for visible projects" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'project-files'
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id::text = (storage.foldername(objects.name))[1])
    AND (
      objects.owner = (SELECT auth.uid())
      OR (SELECT private.current_user_role()) IN ('admin', 'lead')
    )
  );

-- The list entry, with the same rule.
DROP POLICY IF EXISTS "Delete project files" ON public.project_attachments;
CREATE POLICY "Delete project files" ON public.project_attachments
  FOR DELETE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_attachments.project_id)
    AND (
      uploaded_by = (SELECT auth.uid())
      OR (SELECT private.current_user_role()) IN ('admin', 'lead')
    )
  );

COMMIT;
