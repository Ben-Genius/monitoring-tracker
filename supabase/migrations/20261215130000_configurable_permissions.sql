-- Roles and permissions an admin can change, without a code change.
--
-- permission_catalogue lists what can be granted, with plain wording and the
-- defaults (which match how the app worked before). role_permissions holds an
-- organisation's changes from those defaults. private.can() is the one check
-- every rule below asks, and the app reads the same tables to decide which
-- buttons to show, so screen and database always agree.
--
-- Besides the roles, two relationships can be granted permissions on the
-- projects they apply to: the project's owner, and its team members. A person
-- may do something if their role allows it, or if they own or are on the team
-- of that project and that relationship allows it.
--
-- Fixed, and deliberately not configurable:
--   * Admins can always do everything (nobody can lock the organisation out).
--   * What each role can see: admins, executives and PAs see every company,
--     project leads and staff see their own. A role's permissions apply to
--     what it can see.
--   * Only admins change permissions.

BEGIN;

-- ── Catalogue and settings ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.permission_catalogue (
  key           TEXT PRIMARY KEY,
  area          TEXT NOT NULL,
  label         TEXT NOT NULL,
  description   TEXT NOT NULL,
  sort          SMALLINT NOT NULL,
  -- Which roles and relationships the permission can be given to.
  applies_to    TEXT[] NOT NULL,
  default_roles TEXT[] NOT NULL
);

INSERT INTO public.permission_catalogue (key, area, label, description, sort, applies_to, default_roles) VALUES
  ('project.create', 'Projects', 'Create projects',
   'Start new projects, from scratch, a template or a spreadsheet import. Delete is separate.', 10,
   '{executive,pa,lead,employee}', '{lead}'),
  ('project.edit', 'Projects', 'Edit project details',
   'Change name, description, client, service, dates, status (except completing), contract value and budget.', 20,
   '{executive,pa,lead,employee,owner,member}', '{pa,lead,owner}'),
  ('project.delete', 'Projects', 'Delete projects',
   'Remove a project with its tasks, costs and files. This cannot be undone.', 30,
   '{executive,pa,lead,employee}', '{lead}'),
  ('project.move_company', 'Projects', 'Move projects between companies',
   'Change which company a project belongs to. Its owner and team are cleared if they don''t work there.', 40,
   '{executive,pa,lead}', '{}'),
  ('project.assign_owner', 'People on projects', 'Choose the project owner',
   'Assign or change who runs a project day to day, and hand over their open tasks.', 50,
   '{executive,pa,lead,employee,owner}', '{pa,lead}'),
  ('project.manage_team', 'People on projects', 'Add and remove team members',
   'Choose who works on a project alongside its owner.', 60,
   '{executive,pa,lead,employee,owner}', '{pa,lead,owner}'),
  ('costs.record', 'Costs', 'Record and edit costs',
   'Add, change and delete the costs going into a project, and mark commitments as spent.', 70,
   '{executive,pa,lead,employee,owner,member}', '{lead,owner,member}'),
  ('project.request_close_out', 'Sign-off', 'Ask to close out a project',
   'Send a project for sign-off as finished, with a handover note.', 80,
   '{executive,pa,lead,employee,owner,member}', '{lead,owner,member}'),
  ('project.complete', 'Sign-off', 'Close out and reopen projects',
   'Approve close-out requests, mark a project completed directly, or reopen a completed one.', 90,
   '{executive,pa,lead,owner}', '{lead}'),
  ('approvals.decide', 'Sign-off', 'Sign off finished tasks',
   'Approve finished tasks or send them back with a note, on the Approvals page.', 100,
   '{executive,pa,lead,employee,owner}', '{lead}')
ON CONFLICT (key) DO UPDATE SET
  area = EXCLUDED.area, label = EXCLUDED.label, description = EXCLUDED.description, sort = EXCLUDED.sort,
  applies_to = EXCLUDED.applies_to, default_roles = EXCLUDED.default_roles;

ALTER TABLE public.permission_catalogue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone signed in reads the catalogue" ON public.permission_catalogue;
CREATE POLICY "Anyone signed in reads the catalogue" ON public.permission_catalogue
  FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.permission_catalogue FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.permission_catalogue TO authenticated;

CREATE TABLE IF NOT EXISTS public.role_permissions (
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('executive', 'pa', 'lead', 'employee', 'owner', 'member')),
  permission      TEXT NOT NULL REFERENCES public.permission_catalogue(key) ON DELETE CASCADE,
  allowed         BOOLEAN NOT NULL,
  updated_by      UUID REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, role, permission)
);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission ON public.role_permissions (permission);
CREATE INDEX IF NOT EXISTS idx_role_permissions_updated_by ON public.role_permissions (updated_by);
COMMENT ON TABLE public.role_permissions IS
  'An organisation''s changes from permission_catalogue.default_roles. Written only by set_role_permissions().';

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read your organisation's permissions" ON public.role_permissions;
CREATE POLICY "Read your organisation's permissions" ON public.role_permissions
  FOR SELECT TO authenticated USING (organization_id = (SELECT private.current_org_id()));
REVOKE ALL ON public.role_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.role_permissions TO authenticated;

-- ── The check ───────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION private.role_allows(p_org UUID, p_role TEXT, p_perm TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_role = 'admin' THEN true ELSE coalesce(
    (SELECT r.allowed FROM public.role_permissions r
      WHERE r.organization_id = p_org AND r.role = p_role AND r.permission = p_perm),
    (SELECT p_role = ANY (c.default_roles) AND p_role = ANY (c.applies_to)
       FROM public.permission_catalogue c WHERE c.key = p_perm),
    false) END;
$$;
REVOKE ALL ON FUNCTION private.role_allows(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.role_allows(UUID, TEXT, TEXT) TO authenticated;

-- May the signed-in person do p_perm, on p_project if given? Their role's
-- permission counts on projects they can see (any company for admins,
-- executives and PAs; their own for leads and staff); owner and team member
-- permissions count on that project only.
CREATE OR REPLACE FUNCTION private.can(p_perm TEXT, p_project UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_role     TEXT;
  v_org      UUID;
  v_company  UUID;
  v_owner    UUID;
  v_pcompany UUID;
BEGIN
  IF v_uid IS NULL THEN RETURN false; END IF;
  SELECT u.role, u.organization_id, u.company_id INTO v_role, v_org, v_company
    FROM public.users u WHERE u.id = v_uid AND u.deactivated_at IS NULL;
  IF v_role IS NULL THEN RETURN false; END IF;

  IF p_project IS NOT NULL THEN
    SELECT p.engineer_id, p.company_id INTO v_owner, v_pcompany FROM public.projects p WHERE p.id = p_project;
  END IF;

  IF private.role_allows(v_org, v_role, p_perm)
     AND (p_project IS NULL OR v_role IN ('admin', 'executive', 'pa') OR v_pcompany = v_company) THEN
    RETURN true;
  END IF;
  IF p_project IS NULL THEN RETURN false; END IF;
  IF v_owner = v_uid AND private.role_allows(v_org, 'owner', p_perm) THEN RETURN true; END IF;
  IF private.role_allows(v_org, 'member', p_perm)
     AND EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project AND m.user_id = v_uid) THEN
    RETURN true;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.can(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can(TEXT, UUID) TO authenticated;

-- Said when the check says no.
CREATE OR REPLACE FUNCTION private.deny(p_what TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'You don''t have permission to %. An admin can change this in Settings, under Roles and permissions.', p_what
    USING ERRCODE = '42501';
END;
$$;

-- ── Projects ────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Create projects" ON public.projects;
CREATE POLICY "Create projects" ON public.projects
  FOR INSERT TO authenticated
  WITH CHECK (((SELECT private.has_global_access()) OR company_id = (SELECT private.current_company_id()))
              AND (SELECT private.can('project.create')));

-- Row access for anyone who may change something about the project; the
-- trigger below decides which fields.
DROP POLICY IF EXISTS "Edit projects" ON public.projects;
CREATE POLICY "Edit projects" ON public.projects
  FOR UPDATE TO authenticated
  USING (((SELECT private.has_global_access()) OR company_id = (SELECT private.current_company_id()))
         AND (private.can('project.edit', id) OR private.can('project.assign_owner', id)
              OR private.can('project.complete', id) OR private.can('project.move_company', id)))
  WITH CHECK ((SELECT private.has_global_access()) OR company_id = (SELECT private.current_company_id()));

DROP POLICY IF EXISTS "Delete projects" ON public.projects;
CREATE POLICY "Delete projects" ON public.projects
  FOR DELETE TO authenticated
  USING (((SELECT private.has_global_access()) OR company_id = (SELECT private.current_company_id()))
         AND private.can('project.delete', id));

CREATE OR REPLACE FUNCTION private.check_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old JSONB;
  v_new JSONB;
  v_completing BOOLEAN;
BEGIN
  -- The Baserow sync and system jobs have no signed-in user.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
      IF NOT private.can('project.move_company', OLD.id) THEN PERFORM private.deny('move projects between companies'); END IF;
      IF NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id AND NEW.engineer_id IS NOT NULL
         AND NOT private.fits_project_company(NEW.engineer_id, NEW.company_id) THEN
        NEW.engineer_id := NULL;
      END IF;
    END IF;

    v_completing := NEW.status IS DISTINCT FROM OLD.status AND 'completed' IN (NEW.status, OLD.status);
    IF v_completing AND NOT private.can('project.complete', OLD.id) THEN
      PERFORM private.deny('complete or reopen this project. Use "Close out project" to ask for sign-off');
    END IF;

    IF NEW.engineer_id IS DISTINCT FROM OLD.engineer_id AND OLD.company_id IS NOT DISTINCT FROM NEW.company_id
       AND NOT private.can('project.assign_owner', OLD.id) THEN
      PERFORM private.deny('change who owns this project');
    END IF;

    -- Anything else that changed is "editing the project".
    v_old := to_jsonb(OLD) - ARRAY['engineer_id', 'company_id', 'updated_at', 'actual_cost'];
    v_new := to_jsonb(NEW) - ARRAY['engineer_id', 'company_id', 'updated_at', 'actual_cost'];
    IF v_completing THEN v_old := v_old - 'status'; v_new := v_new - 'status'; END IF;
    IF v_old IS DISTINCT FROM v_new AND NOT private.can('project.edit', OLD.id) THEN
      PERFORM private.deny('edit this project');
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

-- Every column now matters (not only owner, company and status).
DROP TRIGGER IF EXISTS check_project_owner ON public.projects;
CREATE TRIGGER check_project_owner
  BEFORE INSERT OR UPDATE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.check_project_owner();

-- ── Team, costs and sign-off ────────────────────────────────────────────────

DROP POLICY IF EXISTS "Add team members" ON public.project_members;
CREATE POLICY "Add team members" ON public.project_members
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_members.project_id)
              AND private.can('project.manage_team', project_id));

DROP POLICY IF EXISTS "Remove team members" ON public.project_members;
CREATE POLICY "Remove team members" ON public.project_members
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_members.project_id)
         AND private.can('project.manage_team', project_id));

DROP POLICY IF EXISTS "Record costs" ON public.project_costs;
CREATE POLICY "Record costs" ON public.project_costs
  FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
              AND private.can('costs.record', project_id));

DROP POLICY IF EXISTS "Change costs" ON public.project_costs;
CREATE POLICY "Change costs" ON public.project_costs
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND private.can('costs.record', project_id));

DROP POLICY IF EXISTS "Delete costs" ON public.project_costs;
CREATE POLICY "Delete costs" ON public.project_costs
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND private.can('costs.record', project_id));

-- change_project_owner() asks the same question before touching anything.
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
  IF NOT private.can('project.assign_owner', p_project) THEN PERFORM private.deny('change who owns this project'); END IF;
  IF v_prev IS NOT DISTINCT FROM p_owner THEN RETURN 0; END IF;

  -- Promoted from the team: they're the owner now, not also a member. The
  -- caller may not manage the team, so this step runs past the team rules.
  IF p_owner IS NOT NULL THEN PERFORM private.drop_from_team(p_project, p_owner); END IF;

  UPDATE public.projects SET engineer_id = p_owner WHERE id = p_project;
  IF NOT FOUND THEN PERFORM private.deny('change who owns this project'); END IF;

  IF p_keep_previous AND v_prev IS NOT NULL
     AND private.fits_project_company(v_prev, (SELECT company_id FROM public.projects WHERE id = p_project)) THEN
    PERFORM private.add_to_team(p_project, v_prev);
  END IF;

  IF p_move_tasks AND v_prev IS NOT NULL AND p_owner IS NOT NULL THEN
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

-- Team changes that are part of a hand-over (already permitted above).
CREATE OR REPLACE FUNCTION private.drop_from_team(p_project UUID, p_user UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.project_members WHERE project_id = p_project AND user_id = p_user;
$$;
CREATE OR REPLACE FUNCTION private.add_to_team(p_project UUID, p_user UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.project_members (project_id, user_id, added_by) VALUES (p_project, p_user, auth.uid())
  ON CONFLICT DO NOTHING;
$$;
REVOKE ALL ON FUNCTION private.drop_from_team(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.add_to_team(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.drop_from_team(UUID, UUID), private.add_to_team(UUID, UUID) TO authenticated;

-- Asking for close-out, and deciding requests, follow the permissions too.
CREATE OR REPLACE FUNCTION private.check_approval()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.entity_type = 'project_completion'
     AND NOT private.can('project.request_close_out', NEW.project_id) THEN
    PERFORM private.deny('ask to close out this project');
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status IS DISTINCT FROM 'pending' THEN
    IF NEW.entity_type = 'project_completion' AND NOT private.can('project.complete', NEW.project_id) THEN
      PERFORM private.deny('close out this project');
    ELSIF NEW.entity_type <> 'project_completion' AND NOT private.can('approvals.decide', NEW.project_id) THEN
      PERFORM private.deny('sign off this request');
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.check_approval() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_approval ON public.approvals;
CREATE TRIGGER check_approval BEFORE INSERT OR UPDATE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION private.check_approval();

-- ── Changing permissions (admins only) ──────────────────────────────────────

-- p_changes: [{ "role": "employee", "permission": "costs.record", "allowed": true }, …]
CREATE OR REPLACE FUNCTION public.set_role_permissions(p_changes JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   UUID := auth.uid();
  v_org   UUID;
  v_item  JSONB;
  v_role  TEXT;
  v_perm  TEXT;
  v_allow BOOLEAN;
  v_cat   public.permission_catalogue%ROWTYPE;
  v_lines TEXT[] := '{}';
  v_n     INTEGER := 0;
BEGIN
  SELECT organization_id INTO v_org FROM public.users
   WHERE id = v_uid AND role = 'admin' AND deactivated_at IS NULL;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Only an admin can change permissions.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_changes) <> 'array' THEN RAISE EXCEPTION 'Expected a list of changes.'; END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    v_role := v_item ->> 'role';
    v_perm := v_item ->> 'permission';
    v_allow := (v_item ->> 'allowed')::boolean;
    SELECT * INTO v_cat FROM public.permission_catalogue WHERE key = v_perm;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unknown permission: %', v_perm; END IF;
    IF v_role = 'admin' THEN RAISE EXCEPTION 'Admins can always do everything; that can''t be changed.'; END IF;
    IF v_allow IS NULL OR NOT (v_role = ANY (v_cat.applies_to)) THEN
      RAISE EXCEPTION '"%" can''t be given to %.', v_cat.label, lower(private.role_word(v_role));
    END IF;
    CONTINUE WHEN private.role_allows(v_org, v_role, v_perm) = v_allow;

    -- Back to the default: no need to keep a row.
    IF v_allow = (v_role = ANY (v_cat.default_roles)) THEN
      DELETE FROM public.role_permissions WHERE organization_id = v_org AND role = v_role AND permission = v_perm;
    ELSE
      INSERT INTO public.role_permissions (organization_id, role, permission, allowed, updated_by, updated_at)
      VALUES (v_org, v_role, v_perm, v_allow, v_uid, now())
      ON CONFLICT (organization_id, role, permission)
      DO UPDATE SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    END IF;
    v_n := v_n + 1;
    v_lines := v_lines || format('%s %s %s', private.role_word(v_role),
                                 CASE WHEN v_allow THEN 'can now' ELSE 'can no longer' END, lower(v_cat.label));
  END LOOP;

  IF v_n > 0 THEN
    INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, summary, changes, user_id, organization_id, source, auto)
    VALUES ('organization', v_org, (SELECT name FROM public.organizations WHERE id = v_org), 'updated',
            left('Permissions changed: ' || array_to_string(v_lines, '; '), 1000), p_changes, v_uid, v_org, 'app', false);
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.set_role_permissions(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_role_permissions(JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_role_permissions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org UUID;
  v_n   INTEGER;
BEGIN
  SELECT organization_id INTO v_org FROM public.users
   WHERE id = v_uid AND role = 'admin' AND deactivated_at IS NULL;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Only an admin can change permissions.' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.role_permissions WHERE organization_id = v_org;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN
    INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, summary, user_id, organization_id, source, auto)
    VALUES ('organization', v_org, (SELECT name FROM public.organizations WHERE id = v_org), 'updated',
            format('Permissions reset to the defaults (%s %s undone)', v_n, CASE WHEN v_n = 1 THEN 'change' ELSE 'changes' END),
            v_uid, v_org, 'app', false);
  END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.reset_role_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_role_permissions() TO authenticated;

CREATE OR REPLACE FUNCTION private.role_word(p_role TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_role
    WHEN 'executive' THEN 'Executives' WHEN 'pa' THEN 'Executive PAs' WHEN 'lead' THEN 'Project leads'
    WHEN 'employee' THEN 'Staff' WHEN 'owner' THEN 'Project owners' WHEN 'member' THEN 'Team members'
    ELSE p_role END;
$$;

COMMIT;
