-- People who work for more than one company: shared services such as finance,
-- cost control or supply chain.
--
-- Everyone keeps one home company (users.company_id). An admin can add other
-- companies in the same organisation (user_companies), and from then on the
-- person works in all of them exactly as in their home company: they see its
-- projects and tasks, can be made owner or team member of its projects and
-- be assigned its tasks, and their role's permissions apply there. What their
-- role lets them do and see (staff see only their own work, and so on) is
-- unchanged.
--
-- Admins, executives and PAs already see every company, so extra companies
-- are for project leads and staff only.
--
-- Every rule that asked "is this my company?" now asks "is this one of my
-- companies?" (private.my_companies()).

BEGIN;

-- ── Who works where ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.user_companies (
  user_id    UUID NOT NULL REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  added_by   UUID REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, company_id)
);
CREATE INDEX IF NOT EXISTS idx_user_companies_company ON public.user_companies (company_id);
CREATE INDEX IF NOT EXISTS idx_user_companies_added_by ON public.user_companies (added_by);
COMMENT ON TABLE public.user_companies IS
  'Companies a person works for besides their home company (users.company_id). Written only by set_user_companies().';

-- The person's home company plus the others they work for.
CREATE OR REPLACE FUNCTION private.my_companies()
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.company_id FROM public.users u WHERE u.id = auth.uid() AND u.company_id IS NOT NULL
  UNION
  SELECT uc.company_id FROM public.user_companies uc
    JOIN public.users u ON u.id = uc.user_id
   WHERE uc.user_id = auth.uid() AND u.deactivated_at IS NULL AND u.role IN ('lead', 'employee');
$$;
REVOKE ALL ON FUNCTION private.my_companies() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_companies() TO authenticated;

-- Does this person work for that company (home or added)?
CREATE OR REPLACE FUNCTION private.works_for(p_user UUID, p_company UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.user_companies uc JOIN public.users u ON u.id = uc.user_id
                  WHERE uc.user_id = p_user AND uc.company_id = p_company AND u.role IN ('lead', 'employee'));
$$;
REVOKE ALL ON FUNCTION private.works_for(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.works_for(UUID, UUID) TO authenticated;

ALTER TABLE public.user_companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read who works where in your organisation" ON public.user_companies;
CREATE POLICY "Read who works where in your organisation" ON public.user_companies
  FOR SELECT TO authenticated
  USING (private.company_org(company_id) = (SELECT private.current_org_id()));
REVOKE ALL ON public.user_companies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_companies TO authenticated;

-- Moving someone's home company to one they already worked for: it is no
-- longer an extra.
CREATE OR REPLACE FUNCTION private.drop_home_from_extras()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.user_companies WHERE user_id = NEW.id AND company_id = NEW.company_id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.drop_home_from_extras() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS drop_home_from_extras ON public.users;
CREATE TRIGGER drop_home_from_extras AFTER UPDATE OF company_id ON public.users
  FOR EACH ROW WHEN (NEW.company_id IS DISTINCT FROM OLD.company_id)
  EXECUTE FUNCTION private.drop_home_from_extras();

-- Admins choose the other companies someone works for (the whole list; empty
-- for none). Returns how many changed.
CREATE OR REPLACE FUNCTION public.set_user_companies(p_user UUID, p_companies UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    UUID := auth.uid();
  v_org    UUID;
  v_target public.users%ROWTYPE;
  v_want   UUID[];
  v_added  TEXT[];
  v_gone   TEXT[];
BEGIN
  SELECT organization_id INTO v_org FROM public.users
   WHERE id = v_uid AND role = 'admin' AND deactivated_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Only an admin can choose which companies someone works for.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_target FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_target.organization_id IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Person not found.' USING ERRCODE = 'P0002';
  END IF;

  v_want := ARRAY(SELECT DISTINCT c FROM unnest(coalesce(p_companies, '{}')) c
                   WHERE c IS DISTINCT FROM v_target.company_id);
  IF cardinality(v_want) > 0 AND v_target.role NOT IN ('lead', 'employee') THEN
    RAISE EXCEPTION '% already sees every company, so there is nothing to add.', v_target.name USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_want) c WHERE private.company_org(c) IS DISTINCT FROM v_org) THEN
    RAISE EXCEPTION 'Those companies aren''t all in your organisation.' USING ERRCODE = '22023';
  END IF;

  v_gone := ARRAY(SELECT c.name FROM public.user_companies uc JOIN public.companies c ON c.id = uc.company_id
                   WHERE uc.user_id = p_user AND NOT (uc.company_id = ANY (v_want)) ORDER BY c.name);
  v_added := ARRAY(SELECT c.name FROM public.companies c
                    WHERE c.id = ANY (v_want)
                      AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = p_user AND uc.company_id = c.id)
                    ORDER BY c.name);

  DELETE FROM public.user_companies WHERE user_id = p_user AND NOT (company_id = ANY (v_want));
  INSERT INTO public.user_companies (user_id, company_id, added_by)
  SELECT p_user, c, v_uid FROM unnest(v_want) c
  ON CONFLICT (user_id, company_id) DO NOTHING;

  IF cardinality(v_added) + cardinality(v_gone) > 0 THEN
    INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, summary, changes, user_id, organization_id, source, auto)
    VALUES ('user', p_user, v_target.name, 'updated',
            left(concat_ws('; ',
              CASE WHEN cardinality(v_added) > 0 THEN 'Now also works for ' || array_to_string(v_added, ', ') END,
              CASE WHEN cardinality(v_gone) > 0 THEN 'No longer works for ' || array_to_string(v_gone, ', ') END), 1000),
            jsonb_build_object('companies', jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_gone))),
            v_uid, v_org, 'app', false);
  END IF;
  RETURN cardinality(v_added) + cardinality(v_gone);
END;
$$;
REVOKE ALL ON FUNCTION public.set_user_companies(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_companies(UUID, UUID[]) TO authenticated;

-- ── The shared checks ───────────────────────────────────────────────────────

-- A role's permission counts on projects in any of the person's companies.
CREATE OR REPLACE FUNCTION private.can(p_perm TEXT, p_project UUID DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_role     TEXT;
  v_org      UUID;
  v_owner    UUID;
  v_pcompany UUID;
BEGIN
  IF v_uid IS NULL THEN RETURN false; END IF;
  SELECT u.role, u.organization_id INTO v_role, v_org
    FROM public.users u WHERE u.id = v_uid AND u.deactivated_at IS NULL;
  IF v_role IS NULL THEN RETURN false; END IF;

  IF p_project IS NOT NULL THEN
    SELECT p.engineer_id, p.company_id INTO v_owner, v_pcompany FROM public.projects p WHERE p.id = p_project;
  END IF;

  IF private.role_allows(v_org, v_role, p_perm)
     AND (p_project IS NULL OR v_role IN ('admin', 'executive', 'pa') OR private.works_for(v_uid, v_pcompany)) THEN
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

-- Owners and team members can come from any company they work for.
CREATE OR REPLACE FUNCTION private.fits_project_company(p_user UUID, p_company UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
     WHERE u.id = p_user
       AND u.deactivated_at IS NULL
       AND u.organization_id = private.company_org(p_company)
       AND (u.role IN ('admin', 'executive', 'pa') OR private.works_for(p_user, p_company)));
$$;

CREATE OR REPLACE FUNCTION private.task_in_my_company(p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id
     WHERE t.id = p_task
       AND coalesce(p.company_id, t.company_id) IN (SELECT private.my_companies()));
$$;

-- Leads see the access details of people in their companies, including
-- people from elsewhere who also work there.
CREATE OR REPLACE FUNCTION public.people_access()
RETURNS TABLE(user_id UUID, has_login BOOLEAN, last_sign_in_at TIMESTAMPTZ, deactivated_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public', 'auth' AS $$
    SELECT u.id, au.id IS NOT NULL, au.last_sign_in_at, u.deactivated_at
    FROM public.users u
    LEFT JOIN auth.users au ON au.id = u.id
    WHERE EXISTS (
        SELECT 1 FROM public.users me
        WHERE me.id = auth.uid()
          AND me.deactivated_at IS NULL
          AND me.organization_id = u.organization_id
          AND (
              me.role IN ('admin', 'executive', 'pa')
              OR (me.role = 'lead' AND (u.company_id IN (SELECT private.my_companies())
                                        OR EXISTS (SELECT 1 FROM public.user_companies uc
                                                    WHERE uc.user_id = u.id AND uc.company_id IN (SELECT private.my_companies()))))
          )
    );
$$;

-- ── Rules that asked "is this my company?" ──────────────────────────────────

-- Companies and people
ALTER POLICY "Read companies" ON public.companies
  USING (private.has_global_access() OR id IN (SELECT private.my_companies()));

ALTER POLICY "Read people" ON public.users
  USING (private.has_global_access()
         OR company_id IN (SELECT private.my_companies())
         OR EXISTS (SELECT 1 FROM public.user_companies uc
                     WHERE uc.user_id = users.id AND uc.company_id IN (SELECT private.my_companies())));

-- Projects
ALTER POLICY "Read projects" ON public.projects
  USING (company_id IN (SELECT private.my_companies()) OR private.has_global_access());
ALTER POLICY "Create projects" ON public.projects
  WITH CHECK (((SELECT private.has_global_access()) OR company_id IN (SELECT private.my_companies()))
              AND (SELECT private.can('project.create')));
ALTER POLICY "Edit projects" ON public.projects
  USING (((SELECT private.has_global_access()) OR company_id IN (SELECT private.my_companies()))
         AND (private.can('project.edit', id) OR private.can('project.assign_owner', id)
              OR private.can('project.complete', id) OR private.can('project.move_company', id)))
  WITH CHECK ((SELECT private.has_global_access()) OR company_id IN (SELECT private.my_companies()));
ALTER POLICY "Delete projects" ON public.projects
  USING (((SELECT private.has_global_access()) OR company_id IN (SELECT private.my_companies()))
         AND private.can('project.delete', id));

-- Tasks
ALTER POLICY "Read tasks" ON public.tasks
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = tasks.project_id AND p.company_id IN (SELECT private.my_companies()))
         OR (project_id IS NULL AND company_id IN (SELECT private.my_companies()))
         OR private.has_global_access());
ALTER POLICY "Create tasks" ON public.tasks
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = tasks.project_id AND p.company_id IN (SELECT private.my_companies()))
              OR (project_id IS NULL AND company_id IN (SELECT private.my_companies()))
              OR coalesce((SELECT users.role IN ('admin', 'pa') FROM public.users WHERE users.id = (SELECT auth.uid())), false));
ALTER POLICY "Update tasks" ON public.tasks
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = tasks.project_id AND p.company_id IN (SELECT private.my_companies()))
         OR (project_id IS NULL AND company_id IN (SELECT private.my_companies()))
         OR coalesce((SELECT u.role IN ('admin', 'pa') FROM public.users u WHERE u.id = (SELECT auth.uid())), false))
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = tasks.project_id AND p.company_id IN (SELECT private.my_companies()))
              OR (project_id IS NULL AND company_id IN (SELECT private.my_companies()))
              OR coalesce((SELECT u.role IN ('admin', 'pa') FROM public.users u WHERE u.id = (SELECT auth.uid())), false));
ALTER POLICY "Company members can delete tasks" ON public.tasks
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = tasks.project_id AND p.company_id IN (SELECT private.my_companies()))
         OR (project_id IS NULL AND company_id IN (SELECT private.my_companies())));

-- Milestones
ALTER POLICY "Company members can add milestones" ON public.milestones
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = milestones.project_id AND p.company_id IN (SELECT private.my_companies())));
ALTER POLICY "Company members can change milestones" ON public.milestones
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = milestones.project_id AND p.company_id IN (SELECT private.my_companies())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.projects p
                       WHERE p.id = milestones.project_id AND p.company_id IN (SELECT private.my_companies())));
ALTER POLICY "Company members can delete milestones" ON public.milestones
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = milestones.project_id AND p.company_id IN (SELECT private.my_companies())));

-- Who's on a task
ALTER POLICY "Users can add assignees to tasks in their company" ON public.task_assignees
  WITH CHECK (EXISTS (SELECT 1 FROM public.tasks t
                        LEFT JOIN public.projects p ON p.id = t.project_id
                        LEFT JOIN public.users creator ON creator.id = t.created_by
                       WHERE t.id = task_assignees.task_id
                         AND coalesce(p.company_id, creator.company_id) IN (SELECT private.my_companies())));
ALTER POLICY "Users can remove assignees from tasks in their company" ON public.task_assignees
  USING (EXISTS (SELECT 1 FROM public.tasks t
                   LEFT JOIN public.projects p ON p.id = t.project_id
                   LEFT JOIN public.users creator ON creator.id = t.created_by
                  WHERE t.id = task_assignees.task_id
                    AND coalesce(p.company_id, creator.company_id) IN (SELECT private.my_companies())));

-- Comments and files
ALTER POLICY "Read task comments" ON public.task_comments
  USING (private.has_global_access()
         OR EXISTS (SELECT 1 FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id
                     WHERE t.id = task_comments.task_id
                       AND coalesce(p.company_id, t.company_id) IN (SELECT private.my_companies())));
ALTER POLICY "Users can create comments on accessible tasks" ON public.task_comments
  WITH CHECK (user_id = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id
                           WHERE t.id = task_comments.task_id
                             AND (coalesce(p.company_id, t.company_id) IN (SELECT private.my_companies())
                                  OR (SELECT private.has_global_access()))));
ALTER POLICY "Users can insert their own comments" ON public.project_comments
  WITH CHECK ((SELECT auth.uid()) = user_id
              AND EXISTS (SELECT 1 FROM public.projects p
                           WHERE p.id = project_comments.project_id AND p.company_id IN (SELECT private.my_companies())));
ALTER POLICY "Users can insert attachments in their company" ON public.project_attachments
  WITH CHECK (uploaded_by = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.projects p
                           WHERE p.id = project_attachments.project_id AND p.company_id IN (SELECT private.my_companies())));

-- Pipeline
ALTER POLICY "Read pipeline projects" ON public.pipeline_projects
  USING (company_id IN (SELECT private.my_companies()) OR private.has_global_access());
ALTER POLICY "Company members can write pipeline projects (insert)" ON public.pipeline_projects
  WITH CHECK (company_id IN (SELECT private.my_companies()));
ALTER POLICY "Company members can write pipeline projects (update)" ON public.pipeline_projects
  USING (company_id IN (SELECT private.my_companies()))
  WITH CHECK (company_id IN (SELECT private.my_companies()));
ALTER POLICY "Company members can write pipeline projects (delete)" ON public.pipeline_projects
  USING (company_id IN (SELECT private.my_companies()));

-- Requests without a project fall back to the requester's company.
ALTER POLICY "Approvals on visible projects" ON public.approvals
  USING ((project_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = approvals.project_id))
         OR (project_id IS NULL AND EXISTS (SELECT 1 FROM public.users u
                                             WHERE u.id = approvals.requester_id
                                               AND (u.company_id IN (SELECT private.my_companies()) OR (SELECT private.has_global_access())))))
  WITH CHECK ((project_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = approvals.project_id))
              OR (project_id IS NULL AND EXISTS (SELECT 1 FROM public.users u
                                                  WHERE u.id = approvals.requester_id
                                                    AND u.company_id IN (SELECT private.my_companies()))));

COMMIT;
