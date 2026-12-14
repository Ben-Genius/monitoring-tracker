-- Project teams, owner hand-overs, and who may edit a project.
--
-- 1. Teams. A project has one accountable owner (projects.engineer_id) and
--    any number of team members (project_members) for work that needs more
--    than one person. Members may record costs and ask for close-out; they
--    don't edit the project's details or its team.
--
-- 2. Who may change a project. Before, any member of the company could
--    update or delete any project, contract value included. Now:
--      create / delete        admin; project lead in their company
--      edit details           admin, PA; project lead in their company; the owner
--      change owner           admin, PA, project lead (checked by trigger)
--      complete or reopen     admin, project lead (others ask through close-out)
--      move company           admin only; an owner or members who don't belong
--                             to the new company are cleared, not left stranded
--
-- 3. Hand-over. change_project_owner() swaps the owner in one step, can move
--    the previous owner's open tasks to the new one, and can keep the
--    previous owner on the team. Both people are told.

BEGIN;

-- ── 1. Team members ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.project_members (
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  added_by   UUID DEFAULT auth.uid() REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON public.project_members (user_id);
CREATE INDEX IF NOT EXISTS idx_project_members_added_by ON public.project_members (added_by);
COMMENT ON TABLE public.project_members IS
  'People who work on a project alongside its owner (projects.engineer_id).';

-- Someone who can see the project: in its company, or a role that sees every company.
CREATE OR REPLACE FUNCTION private.fits_project_company(p_user UUID, p_company UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
     WHERE u.id = p_user
       AND u.deactivated_at IS NULL
       AND u.organization_id = private.company_org(p_company)
       AND (u.company_id = p_company OR u.role IN ('admin', 'executive', 'pa')));
$$;
REVOKE ALL ON FUNCTION private.fits_project_company(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.fits_project_company(UUID, UUID) TO authenticated;

-- Read past row-level security, so the rules on other tables can ask without looping.
CREATE OR REPLACE FUNCTION private.is_project_member(p_project UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.project_members m
                  WHERE m.project_id = p_project AND m.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION private.is_project_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_project_member(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION private.check_project_member()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_company UUID;
  v_owner   UUID;
BEGIN
  SELECT company_id, engineer_id INTO v_company, v_owner FROM public.projects WHERE id = NEW.project_id;
  IF NEW.user_id = v_owner THEN
    RAISE EXCEPTION 'That person already owns this project.' USING ERRCODE = '23514';
  END IF;
  IF NOT private.fits_project_company(NEW.user_id, v_company) THEN
    RAISE EXCEPTION 'Team members must be active members of the project''s company.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.check_project_member() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_project_member ON public.project_members;
CREATE TRIGGER check_project_member BEFORE INSERT ON public.project_members
  FOR EACH ROW EXECUTE FUNCTION private.check_project_member();

-- Notifications for joining a team and for owner changes.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'assigned', 'stage_changed', 'blocked', 'blocking_you', 'progress', 'accepted', 'comment', 'nudge',
  'mention', 'unblocked', 'escalation', 'project_owner', 'project_member'
]));

CREATE OR REPLACE FUNCTION private.notify_project_member()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_name  TEXT := (SELECT u.name FROM public.users u WHERE u.id = auth.uid());
  v_proj  TEXT;
  v_owner TEXT;
BEGIN
  IF v_actor IS NULL OR NEW.user_id = v_actor THEN RETURN NULL; END IF;
  SELECT p.name, o.name INTO v_proj, v_owner
    FROM public.projects p LEFT JOIN public.users o ON o.id = p.engineer_id WHERE p.id = NEW.project_id;
  INSERT INTO public.notifications (user_id, project_id, actor_id, type, title, body)
  VALUES (NEW.user_id, NEW.project_id, v_actor, 'project_member',
          format('You''re on the team for %s', v_proj),
          format('%s added you.%s You can record costs and ask for close-out.', coalesce(v_name, 'Someone'),
                 CASE WHEN v_owner IS NOT NULL THEN format(' %s owns the project.', v_owner) ELSE '' END));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.notify_project_member() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS notify_project_member ON public.project_members;
CREATE TRIGGER notify_project_member AFTER INSERT ON public.project_members
  FOR EACH ROW EXECUTE FUNCTION private.notify_project_member();

-- Joining and leaving appear in the project's history ("Member "Ama" added to …").
DROP TRIGGER IF EXISTS audit_trail ON public.project_members;
CREATE TRIGGER audit_trail AFTER INSERT OR UPDATE OR DELETE ON public.project_members
  FOR EACH ROW EXECUTE FUNCTION private.audit_row('project', 'project_id', 'member');

ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Same organisation only" ON public.project_members;
CREATE POLICY "Same organisation only" ON public.project_members
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.project_org(project_id) = (SELECT private.current_org_id()))
  WITH CHECK (private.project_org(project_id) = (SELECT private.current_org_id()));

DROP POLICY IF EXISTS "Read teams of visible projects" ON public.project_members;
CREATE POLICY "Read teams of visible projects" ON public.project_members
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_members.project_id));

-- Admins and PAs anywhere, a lead in the project's company, or the project's owner.
DROP POLICY IF EXISTS "Add team members" ON public.project_members;
CREATE POLICY "Add team members" ON public.project_members
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = project_members.project_id
                         AND ((SELECT private.current_user_role()) IN ('admin', 'pa')
                              OR ((SELECT private.current_user_role()) = 'lead' AND p.company_id = (SELECT private.current_company_id()))
                              OR p.engineer_id = (SELECT auth.uid()))));

DROP POLICY IF EXISTS "Remove team members" ON public.project_members;
CREATE POLICY "Remove team members" ON public.project_members
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = project_members.project_id
                    AND ((SELECT private.current_user_role()) IN ('admin', 'pa')
                         OR ((SELECT private.current_user_role()) = 'lead' AND p.company_id = (SELECT private.current_company_id()))
                         OR p.engineer_id = (SELECT auth.uid()))));

REVOKE ALL ON public.project_members FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_members TO authenticated;

-- Members record costs too.
DROP POLICY IF EXISTS "Record costs" ON public.project_costs;
CREATE POLICY "Record costs" ON public.project_costs
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.projects p
                 WHERE p.id = project_costs.project_id
                   AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                        OR p.engineer_id = (SELECT auth.uid())
                        OR private.is_project_member(p.id))));

DROP POLICY IF EXISTS "Change costs" ON public.project_costs;
CREATE POLICY "Change costs" ON public.project_costs
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = project_costs.project_id
                    AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                         OR p.engineer_id = (SELECT auth.uid())
                         OR private.is_project_member(p.id))));

DROP POLICY IF EXISTS "Delete costs" ON public.project_costs;
CREATE POLICY "Delete costs" ON public.project_costs
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = project_costs.project_id
                    AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                         OR p.engineer_id = (SELECT auth.uid())
                         OR private.is_project_member(p.id))));

-- ── 2. Who may change a project ─────────────────────────────────────────────

DROP POLICY IF EXISTS "Company members can insert projects" ON public.projects;
DROP POLICY IF EXISTS "Create projects" ON public.projects;
CREATE POLICY "Create projects" ON public.projects
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_user_role()) = 'admin'
              OR ((SELECT private.current_user_role()) = 'lead' AND company_id = (SELECT private.current_company_id())));

DROP POLICY IF EXISTS "Company members can update projects" ON public.projects;
DROP POLICY IF EXISTS "Edit projects" ON public.projects;
CREATE POLICY "Edit projects" ON public.projects
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_user_role()) IN ('admin', 'pa')
         OR (company_id = (SELECT private.current_company_id())
             AND ((SELECT private.current_user_role()) = 'lead' OR engineer_id = (SELECT auth.uid()))))
  WITH CHECK ((SELECT private.current_user_role()) IN ('admin', 'pa')
              OR (company_id = (SELECT private.current_company_id())
                  AND ((SELECT private.current_user_role()) = 'lead' OR engineer_id = (SELECT auth.uid()))));

DROP POLICY IF EXISTS "Company members can delete projects" ON public.projects;
DROP POLICY IF EXISTS "Delete projects" ON public.projects;
CREATE POLICY "Delete projects" ON public.projects
  FOR DELETE TO authenticated
  USING ((SELECT private.current_user_role()) = 'admin'
         OR ((SELECT private.current_user_role()) = 'lead' AND company_id = (SELECT private.current_company_id())));

-- One gate for the fields that need more than edit rights: owner, status and
-- company. Not applied to the Baserow sync (no signed-in user).
CREATE OR REPLACE FUNCTION private.check_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  v_role := coalesce(private.current_user_role(), '');

  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
      IF v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an admin can move a project to another company.' USING ERRCODE = '42501';
      END IF;
      -- An owner who can't see the project in its new company is cleared.
      IF NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id AND NEW.engineer_id IS NOT NULL
         AND NOT private.fits_project_company(NEW.engineer_id, NEW.company_id) THEN
        NEW.engineer_id := NULL;
      END IF;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status AND 'completed' IN (NEW.status, OLD.status)
       AND v_role NOT IN ('admin', 'lead') THEN
      RAISE EXCEPTION 'Only a project lead or admin can complete or reopen a project. Use "Close out project" to ask.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.engineer_id IS DISTINCT FROM OLD.engineer_id AND v_role NOT IN ('admin', 'lead', 'pa') THEN
      RAISE EXCEPTION 'Only admins, project leads and PAs can change who owns a project.' USING ERRCODE = '42501';
    END IF;

    IF NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id THEN RETURN NEW; END IF;
  END IF;

  IF NEW.engineer_id IS NOT NULL AND NOT private.fits_project_company(NEW.engineer_id, NEW.company_id) THEN
    RAISE EXCEPTION 'The project owner must be an active member of the project''s company.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.check_project_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS check_project_owner ON public.projects;
CREATE TRIGGER check_project_owner
  BEFORE INSERT OR UPDATE OF engineer_id, company_id, status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.check_project_owner();

-- After a company move, members who don't belong to the new company leave the team.
CREATE OR REPLACE FUNCTION private.prune_project_team()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.project_members m
   WHERE m.project_id = NEW.id AND NOT private.fits_project_company(m.user_id, NEW.company_id);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.prune_project_team() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS prune_project_team ON public.projects;
CREATE TRIGGER prune_project_team AFTER UPDATE OF company_id ON public.projects
  FOR EACH ROW WHEN (NEW.company_id IS DISTINCT FROM OLD.company_id)
  EXECUTE FUNCTION private.prune_project_team();

-- Tell the new owner, and the person who was the owner.
CREATE OR REPLACE FUNCTION private.notify_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_name  TEXT := (SELECT u.name FROM public.users u WHERE u.id = auth.uid());
  v_new   TEXT := (SELECT u.name FROM public.users u WHERE u.id = NEW.engineer_id);
BEGIN
  IF v_actor IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id THEN RETURN NULL; END IF;

  IF NEW.engineer_id IS NOT NULL AND NEW.engineer_id <> v_actor THEN
    INSERT INTO public.notifications (user_id, project_id, actor_id, type, title, body)
    VALUES (NEW.engineer_id, NEW.id, v_actor, 'project_owner',
            format('You now own %s', NEW.name),
            format('%s made you the owner of this project. You run it day to day; project leads still oversee it.',
                   coalesce(v_name, 'Someone')));
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.engineer_id IS NOT NULL AND OLD.engineer_id <> v_actor THEN
    INSERT INTO public.notifications (user_id, project_id, actor_id, type, title, body)
    VALUES (OLD.engineer_id, NEW.id, v_actor, 'project_owner',
            CASE WHEN v_new IS NULL THEN format('You no longer own %s', NEW.name)
                 ELSE format('%s now owns %s', v_new, NEW.name) END,
            format('%s changed the owner. Any tasks still assigned to you on it stay yours unless they were handed over.',
                   coalesce(v_name, 'Someone')));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.notify_project_owner() FROM PUBLIC, anon, authenticated;

-- A project completed directly (by a lead or admin) settles any close-out
-- request still waiting, so it doesn't sit in the approvals queue forever.
CREATE OR REPLACE FUNCTION private.settle_close_out()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_name  TEXT := (SELECT u.name FROM public.users u WHERE u.id = auth.uid());
BEGIN
  UPDATE public.approvals
     SET status = 'approved', approved_by = v_actor, updated_at = now(),
         comments = format('Closed directly by %s.', coalesce(v_name, 'the system'))
   WHERE project_id = NEW.id AND entity_type = 'project_completion' AND status = 'pending';
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.settle_close_out() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS settle_close_out ON public.projects;
CREATE TRIGGER settle_close_out AFTER UPDATE OF status ON public.projects
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed')
  EXECUTE FUNCTION private.settle_close_out();

-- ── 3. Hand-over ────────────────────────────────────────────────────────────

-- Runs with the caller's own rights, so every step is checked by the rules above.
-- Returns how many open tasks moved to the new owner.
CREATE OR REPLACE FUNCTION public.change_project_owner(
  p_project UUID, p_owner UUID, p_move_tasks BOOLEAN DEFAULT false, p_keep_previous BOOLEAN DEFAULT false)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_prev  UUID;
  v_moved INTEGER := 0;
  v_tasks UUID[];
BEGIN
  SELECT engineer_id INTO v_prev FROM public.projects WHERE id = p_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev IS NOT DISTINCT FROM p_owner THEN RETURN 0; END IF;

  -- Promoted from the team: they're the owner now, not also a member.
  IF p_owner IS NOT NULL THEN
    DELETE FROM public.project_members WHERE project_id = p_project AND user_id = p_owner;
  END IF;

  UPDATE public.projects SET engineer_id = p_owner WHERE id = p_project;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only admins, project leads and PAs can change who owns a project.' USING ERRCODE = '42501';
  END IF;

  IF p_keep_previous AND v_prev IS NOT NULL AND private.fits_project_company(v_prev, (SELECT company_id FROM public.projects WHERE id = p_project)) THEN
    INSERT INTO public.project_members (project_id, user_id) VALUES (p_project, v_prev) ON CONFLICT DO NOTHING;
  END IF;

  IF p_move_tasks AND v_prev IS NOT NULL AND p_owner IS NOT NULL THEN
    -- Open tasks they own or help on.
    v_tasks := ARRAY(
      SELECT t.id FROM public.tasks t
       WHERE t.project_id = p_project AND t.stage <> 'completed' AND t.archived_at IS NULL
         AND (t.assignee_id = v_prev OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = t.id AND a.user_id = v_prev)));
    v_moved := cardinality(v_tasks);

    INSERT INTO public.task_assignees (task_id, user_id)
    SELECT unnest(v_tasks), p_owner ON CONFLICT (task_id, user_id) DO NOTHING;
    DELETE FROM public.task_assignees a WHERE a.task_id = ANY (v_tasks) AND a.user_id = v_prev;
    UPDATE public.tasks t SET assignee_id = p_owner WHERE t.id = ANY (v_tasks) AND t.assignee_id = v_prev;
  END IF;

  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION public.change_project_owner(UUID, UUID, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_project_owner(UUID, UUID, BOOLEAN, BOOLEAN) TO authenticated;

COMMIT;
