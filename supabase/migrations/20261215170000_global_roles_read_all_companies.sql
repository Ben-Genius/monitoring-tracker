-- Admins, executives and PAs see every company's milestones, approvals,
-- comments, files, subtasks and assignees.
--
-- They already see every company's projects and tasks, but these tables kept
-- an older rule that only matched the reader's own company, so for example
-- the executive saw 5 of 8 milestones and the Approvals page missed requests
-- from the other company. Reading now simply follows the parent: a row is
-- readable when its project (or task) is. That keeps every visibility rule in
-- one place (projects and tasks), including "staff see only their own work".
--
-- Approvals can also be decided across companies now; who may decide is
-- still checked by private.check_approval() (Roles and permissions). Who may
-- add or change milestones, subtasks, comments and files is unchanged.

BEGIN;

-- ── Read through the parent ─────────────────────────────────────────────────

DROP POLICY IF EXISTS "Users can view comments on projects in their company" ON public.project_comments;
DROP POLICY IF EXISTS "Read comments on visible projects" ON public.project_comments;
CREATE POLICY "Read comments on visible projects" ON public.project_comments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_comments.project_id));

DROP POLICY IF EXISTS "Users can view attachments on projects in their company" ON public.project_attachments;
DROP POLICY IF EXISTS "Read files on visible projects" ON public.project_attachments;
CREATE POLICY "Read files on visible projects" ON public.project_attachments
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_attachments.project_id));

DROP POLICY IF EXISTS "Users can view assignees of tasks in their company" ON public.task_assignees;
DROP POLICY IF EXISTS "Read assignees of visible tasks" ON public.task_assignees;
CREATE POLICY "Read assignees of visible tasks" ON public.task_assignees
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_assignees.task_id));

-- ── Milestones: read through the project, write as before ───────────────────

DROP POLICY IF EXISTS "Company members can write milestones" ON public.milestones;
DROP POLICY IF EXISTS "Read milestones on visible projects" ON public.milestones;
CREATE POLICY "Read milestones on visible projects" ON public.milestones
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = milestones.project_id));

DROP POLICY IF EXISTS "Company members can add milestones" ON public.milestones;
CREATE POLICY "Company members can add milestones" ON public.milestones
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = milestones.project_id AND p.company_id = (SELECT private.current_company_id())));
DROP POLICY IF EXISTS "Company members can change milestones" ON public.milestones;
CREATE POLICY "Company members can change milestones" ON public.milestones
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = milestones.project_id AND p.company_id = (SELECT private.current_company_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = milestones.project_id AND p.company_id = (SELECT private.current_company_id())));
DROP POLICY IF EXISTS "Company members can delete milestones" ON public.milestones;
CREATE POLICY "Company members can delete milestones" ON public.milestones
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = milestones.project_id AND p.company_id = (SELECT private.current_company_id())));

-- ── Subtasks: read through the task, write as before ────────────────────────

DROP POLICY IF EXISTS "Company members can write subtasks" ON public.subtasks;
DROP POLICY IF EXISTS "Read subtasks of visible tasks" ON public.subtasks;
CREATE POLICY "Read subtasks of visible tasks" ON public.subtasks
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id));

CREATE OR REPLACE FUNCTION private.task_in_my_company(p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id
     WHERE t.id = p_task
       AND coalesce(p.company_id, t.company_id) = (SELECT company_id FROM public.users WHERE id = auth.uid()));
$$;
REVOKE ALL ON FUNCTION private.task_in_my_company(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.task_in_my_company(UUID) TO authenticated;

DROP POLICY IF EXISTS "Company members can add subtasks" ON public.subtasks;
CREATE POLICY "Company members can add subtasks" ON public.subtasks
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id) AND private.task_in_my_company(task_id));
DROP POLICY IF EXISTS "Company members can change subtasks" ON public.subtasks;
CREATE POLICY "Company members can change subtasks" ON public.subtasks
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id) AND private.task_in_my_company(task_id))
  WITH CHECK (private.task_in_my_company(task_id));
DROP POLICY IF EXISTS "Company members can delete subtasks" ON public.subtasks;
CREATE POLICY "Company members can delete subtasks" ON public.subtasks
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = subtasks.task_id) AND private.task_in_my_company(task_id));

-- ── Approvals: read and write through the project ───────────────────────────
-- Requests without a project fall back to the requester's company, as before.

DROP POLICY IF EXISTS "Company members can write approvals" ON public.approvals;
DROP POLICY IF EXISTS "Approvals on visible projects" ON public.approvals;
CREATE POLICY "Approvals on visible projects" ON public.approvals
  FOR ALL TO authenticated
  USING ((project_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = approvals.project_id))
         OR (project_id IS NULL AND EXISTS (SELECT 1 FROM public.users u
                                             WHERE u.id = approvals.requester_id
                                               AND (u.company_id = (SELECT private.current_company_id()) OR (SELECT private.has_global_access())))))
  WITH CHECK ((project_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = approvals.project_id))
              OR (project_id IS NULL AND EXISTS (SELECT 1 FROM public.users u
                                                  WHERE u.id = approvals.requester_id
                                                    AND u.company_id = (SELECT private.current_company_id()))));

COMMIT;
