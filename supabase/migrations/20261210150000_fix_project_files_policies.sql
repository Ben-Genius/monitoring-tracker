-- Fix: nobody could upload or open project files.
--
-- The project-files policies (20261031190000_ecas_status_updates_evidence_nudges.sql)
-- said storage.foldername(name) inside a subquery on public.projects, and
-- projects has its own "name" column. Postgres took the project's name, not
-- the file's path, so "project id = first folder of the project's NAME" was
-- never true and every upload failed with "new row violates row-level
-- security policy". Qualifying the column as objects.name fixes both.
--
-- Files live at project-files/<project_id>/<file>. A person may upload or open
-- a file when they can see the project (the projects table's own read rules
-- apply inside the subquery).

BEGIN;

DROP POLICY IF EXISTS "Upload files for visible projects" ON storage.objects;
CREATE POLICY "Upload files for visible projects" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'project-files'
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id::text = (storage.foldername(objects.name))[1])
  );

DROP POLICY IF EXISTS "Read files for visible projects" ON storage.objects;
CREATE POLICY "Read files for visible projects" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'project-files'
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id::text = (storage.foldername(objects.name))[1])
  );

COMMIT;
