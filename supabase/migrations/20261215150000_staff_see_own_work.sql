-- Staff see their own work, not everyone's.
--
-- Until now staff could read every project and task in their company. Now a
-- member of staff (role 'employee') sees:
--   * tasks they are assigned to (as the owner or a helper), or created;
--   * projects they own, created, are on the team of, or have one of those tasks in.
-- Other people's tasks stay hidden even on a project they share. Everything
-- hanging off a project or task (milestones, comments, files, subtasks,
-- assignees, approvals, costs, history) follows, because it is only readable
-- when its project or task is. Admins, executives, PAs and leads are unchanged.
--
-- Written as RESTRICTIVE policies, so they narrow the existing rules without
-- rewriting them. The checks run as SECURITY DEFINER so that the projects rule
-- can look at tasks and the tasks rule at projects without looping.

BEGIN;

CREATE OR REPLACE FUNCTION private.is_staff()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT role = 'employee' FROM public.users WHERE id = auth.uid()), false);
$$;

-- Is this task the signed-in person's own work?
CREATE OR REPLACE FUNCTION private.my_task(p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t
     WHERE t.id = p_task
       AND (t.assignee_id = auth.uid() OR t.created_by = auth.uid()
            OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())));
$$;

-- Is the signed-in person on this project: owner, creator, team member, or working on one of its tasks?
CREATE OR REPLACE FUNCTION private.my_project(p_project UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project AND (p.engineer_id = auth.uid() OR p.created_by = auth.uid()))
      OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project AND m.user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.tasks t
                  WHERE t.project_id = p_project
                    AND (t.assignee_id = auth.uid() OR t.created_by = auth.uid()
                         OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())));
$$;

REVOKE ALL ON FUNCTION private.is_staff(), private.my_task(UUID), private.my_project(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_staff(), private.my_task(UUID), private.my_project(UUID) TO authenticated;

-- ── The two main tables ─────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Staff see their own projects" ON public.projects;
CREATE POLICY "Staff see their own projects" ON public.projects
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(id));

DROP POLICY IF EXISTS "Staff see their own tasks" ON public.tasks;
CREATE POLICY "Staff see their own tasks" ON public.tasks
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(id));

-- ── What hangs off a project ────────────────────────────────────────────────

DROP POLICY IF EXISTS "Staff see their own projects" ON public.milestones;
CREATE POLICY "Staff see their own projects" ON public.milestones
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(project_id));

DROP POLICY IF EXISTS "Staff see their own projects" ON public.project_comments;
CREATE POLICY "Staff see their own projects" ON public.project_comments
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(project_id));

DROP POLICY IF EXISTS "Staff see their own projects" ON public.project_attachments;
CREATE POLICY "Staff see their own projects" ON public.project_attachments
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(project_id));

DROP POLICY IF EXISTS "Staff see their own projects" ON public.project_members;
CREATE POLICY "Staff see their own projects" ON public.project_members
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(project_id));

DROP POLICY IF EXISTS "Staff see their own projects" ON public.project_costs;
CREATE POLICY "Staff see their own projects" ON public.project_costs
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_project(project_id));

-- Requests they made, and sign-offs of their own tasks or projects.
DROP POLICY IF EXISTS "Staff see their own requests" ON public.approvals;
CREATE POLICY "Staff see their own requests" ON public.approvals
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR requester_id = (SELECT auth.uid())
         OR (entity_type = 'task' AND private.my_task(entity_id))
         OR (entity_type <> 'task' AND private.my_project(project_id)));

-- ── What hangs off a task ───────────────────────────────────────────────────

DROP POLICY IF EXISTS "Staff see their own tasks" ON public.subtasks;
CREATE POLICY "Staff see their own tasks" ON public.subtasks
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(task_id));

DROP POLICY IF EXISTS "Staff see their own tasks" ON public.task_comments;
CREATE POLICY "Staff see their own tasks" ON public.task_comments
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(task_id));

DROP POLICY IF EXISTS "Staff see their own tasks" ON public.task_assignees;
CREATE POLICY "Staff see their own tasks" ON public.task_assignees
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(task_id));

-- A link is shown when either end is theirs, so they can see what their task waits on.
DROP POLICY IF EXISTS "Staff see their own tasks" ON public.task_dependencies;
CREATE POLICY "Staff see their own tasks" ON public.task_dependencies
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(task_id) OR private.my_task(depends_on));

DROP POLICY IF EXISTS "Staff see their own tasks" ON public.task_escalations;
CREATE POLICY "Staff see their own tasks" ON public.task_escalations
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT private.is_staff()) OR private.my_task(task_id));

COMMIT;
