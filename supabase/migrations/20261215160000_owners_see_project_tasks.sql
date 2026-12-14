-- Project owners see every task on the projects they own.
--
-- 20261215150000_staff_see_own_work limited staff to their own tasks. A member
-- of staff who owns a project runs it day to day, so they now also see all of
-- that project's tasks (and their subtasks, comments and assignees, which
-- follow the same check). Team members still see only their own tasks.

BEGIN;

CREATE OR REPLACE FUNCTION private.my_task(p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t
     WHERE t.id = p_task
       AND (t.assignee_id = auth.uid() OR t.created_by = auth.uid()
            OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = auth.uid())
            OR EXISTS (SELECT 1 FROM public.projects p WHERE p.id = t.project_id AND p.engineer_id = auth.uid())));
$$;

COMMIT;
