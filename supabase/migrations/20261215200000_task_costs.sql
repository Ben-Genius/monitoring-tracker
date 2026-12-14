-- Costs recorded against a task, by the people doing it, with sign-off for
-- large amounts.
--
--   * A cost can name the task it was spent on (same project only).
--   * Whoever is assigned to that task may record costs on it, and change or
--     remove the ones they recorded, without being able to see the project's
--     budget, contract value or other costs. This is the new "Task assignee"
--     grantee in Roles and permissions; on by default.
--   * Each organisation has a sign-off limit. A cost above it, recorded by
--     someone who may not approve large costs, waits in the Approvals queue
--     and doesn't count towards the project's actual cost until approved.
--     Sent back, it stays out until it is changed (which asks again) or
--     removed. "Approve large costs" is a new permission (project leads by
--     default; admins always).
--
-- Only the database sets a cost's approval status: the trigger on insert or
-- change, and the decision on its approval request.

BEGIN;

-- ── Settings and permissions ────────────────────────────────────────────────

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS cost_signoff_limit NUMERIC(14,2) DEFAULT 5000
    CHECK (cost_signoff_limit IS NULL OR cost_signoff_limit >= 0);
COMMENT ON COLUMN public.organizations.cost_signoff_limit IS
  'Costs above this amount need sign-off before they count, unless recorded by someone who may approve them. NULL: no sign-off.';
UPDATE public.organizations SET cost_signoff_limit = 5000 WHERE cost_signoff_limit IS NULL;

ALTER TABLE public.role_permissions DROP CONSTRAINT IF EXISTS role_permissions_role_check;
ALTER TABLE public.role_permissions ADD CONSTRAINT role_permissions_role_check
  CHECK (role IN ('executive', 'pa', 'lead', 'employee', 'owner', 'member', 'assignee'));

INSERT INTO public.permission_catalogue (key, area, label, description, sort, applies_to, default_roles) VALUES
  ('costs.record', 'Costs', 'Record and edit costs',
   'Add, change and delete the costs going into a project, and mark commitments as spent. Task assignees do this on their own tasks only, and change only what they recorded.', 70,
   '{executive,pa,lead,employee,owner,member,assignee}', '{lead,owner,member,assignee}'),
  ('costs.approve', 'Costs', 'Approve large costs',
   'Approve or send back costs above the sign-off limit, which don''t count towards the project until approved. Costs these people record themselves count straight away.', 75,
   '{executive,pa,lead,owner}', '{lead}')
ON CONFLICT (key) DO UPDATE SET
  area = EXCLUDED.area, label = EXCLUDED.label, description = EXCLUDED.description, sort = EXCLUDED.sort,
  applies_to = EXCLUDED.applies_to, default_roles = EXCLUDED.default_roles;

CREATE OR REPLACE FUNCTION private.role_word(p_role TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_role
    WHEN 'executive' THEN 'Executives' WHEN 'pa' THEN 'Executive PAs' WHEN 'lead' THEN 'Project leads'
    WHEN 'employee' THEN 'Staff' WHEN 'owner' THEN 'Project owners' WHEN 'member' THEN 'Team members'
    WHEN 'assignee' THEN 'Task assignees'
    ELSE p_role END;
$$;

-- Is the signed-in person assigned to the task (lead assignee or helper)?
CREATE OR REPLACE FUNCTION private.assigned_to(p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = p_task AND t.assignee_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id = p_task AND a.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION private.assigned_to(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.assigned_to(UUID) TO authenticated;

-- May the signed-in person do p_perm on this task because they're assigned to it?
CREATE OR REPLACE FUNCTION private.assignee_can(p_perm TEXT, p_task UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT private.role_allows(u.organization_id, 'assignee', p_perm)
                     FROM public.users u WHERE u.id = auth.uid() AND u.deactivated_at IS NULL), false)
     AND private.assigned_to(p_task);
$$;
REVOKE ALL ON FUNCTION private.assignee_can(TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.assignee_can(TEXT, UUID) TO authenticated;

-- Admins set the limit; NULL turns sign-off off.
CREATE OR REPLACE FUNCTION public.set_cost_signoff_limit(p_limit NUMERIC)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org UUID;
  v_old NUMERIC;
BEGIN
  SELECT organization_id INTO v_org FROM public.users
   WHERE id = v_uid AND role = 'admin' AND deactivated_at IS NULL;
  IF v_org IS NULL THEN RAISE EXCEPTION 'Only an admin can change the sign-off limit.' USING ERRCODE = '42501'; END IF;
  IF p_limit IS NOT NULL AND p_limit < 0 THEN RAISE EXCEPTION 'The limit can''t be negative.' USING ERRCODE = '22023'; END IF;

  SELECT cost_signoff_limit INTO v_old FROM public.organizations WHERE id = v_org;
  IF v_old IS NOT DISTINCT FROM p_limit THEN RETURN; END IF;
  UPDATE public.organizations SET cost_signoff_limit = p_limit, updated_at = now() WHERE id = v_org;

  INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, summary, changes, user_id, organization_id, source, auto)
  VALUES ('organization', v_org, (SELECT name FROM public.organizations WHERE id = v_org), 'updated',
          CASE WHEN p_limit IS NULL THEN 'Sign-off for large costs turned off'
               ELSE 'Costs above GHS ' || to_char(p_limit, 'FM999,999,999,990.00') || ' now need sign-off' END,
          jsonb_build_object('cost_signoff_limit', jsonb_build_object('from', v_old, 'to', p_limit)),
          v_uid, v_org, 'app', false);
END;
$$;
REVOKE ALL ON FUNCTION public.set_cost_signoff_limit(NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_cost_signoff_limit(NUMERIC) TO authenticated;

-- ── Costs: task and approval status ─────────────────────────────────────────

ALTER TABLE public.project_costs
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved'
    CHECK (approval_status IN ('pending', 'approved', 'rejected'));
CREATE INDEX IF NOT EXISTS idx_project_costs_task ON public.project_costs (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_project_costs_pending ON public.project_costs (project_id) WHERE approval_status = 'pending';

GRANT UPDATE (task_id) ON public.project_costs TO authenticated;

-- Only approved costs count towards actual cost.
CREATE OR REPLACE FUNCTION private.roll_up_project_cost(p_project UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM set_config('commit.cost_rollup', 'on', true);
  UPDATE public.projects p
     SET actual_cost = coalesce((SELECT sum(c.amount) FROM public.project_costs c
                                  WHERE c.project_id = p_project AND c.status = 'spent'
                                    AND c.approval_status = 'approved'), 0)
   WHERE p.id = p_project;
  PERFORM set_config('commit.cost_rollup', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION private.roll_up_project_cost(UUID) FROM PUBLIC, anon, authenticated;

-- Works out whether a cost needs sign-off. Runs before every insert and change.
CREATE OR REPLACE FUNCTION private.cost_signoff()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit NUMERIC;
  v_needs BOOLEAN;
BEGIN
  IF NEW.task_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.task_id IS DISTINCT FROM OLD.task_id
                                  OR NEW.project_id IS DISTINCT FROM OLD.project_id)
     AND NOT EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = NEW.task_id AND t.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'That task isn''t on this project.' USING ERRCODE = '23514';
  END IF;

  -- A decision on the approval request sets the status (apply_cost_decision).
  IF coalesce(current_setting('commit.cost_decision', true), 'off') = 'on' THEN RETURN NEW; END IF;

  -- System writes (imports, the opening balance written when a project is
  -- created) count straight away.
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 THEN
    NEW.approval_status := CASE WHEN TG_OP = 'INSERT' THEN 'approved' ELSE OLD.approval_status END;
    RETURN NEW;
  END IF;

  SELECT o.cost_signoff_limit INTO v_limit
    FROM public.projects p JOIN public.companies c ON c.id = p.company_id
    JOIN public.organizations o ON o.id = c.organization_id
   WHERE p.id = NEW.project_id;
  v_needs := v_limit IS NOT NULL AND NEW.amount > v_limit AND NOT private.can('costs.approve', NEW.project_id);

  IF TG_OP = 'INSERT' THEN
    NEW.approval_status := CASE WHEN v_needs THEN 'pending' ELSE 'approved' END;
  ELSIF NOT v_needs THEN
    -- Within the limit now, or changed by someone who could approve it.
    NEW.approval_status := 'approved';
  ELSIF OLD.approval_status = 'approved' AND NEW.amount <= OLD.amount THEN
    -- Already approved, and not going up: a correction, no new sign-off.
    NEW.approval_status := 'approved';
  ELSIF OLD.approval_status = 'pending' THEN
    NEW.approval_status := 'pending';
  ELSIF OLD.approval_status = 'rejected'
        AND to_jsonb(NEW) - ARRAY['updated_at', 'approval_status'] = to_jsonb(OLD) - ARRAY['updated_at', 'approval_status'] THEN
    NEW.approval_status := 'rejected';
  ELSE
    -- Raised above what was approved, or changed after being sent back: ask again.
    NEW.approval_status := 'pending';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.cost_signoff() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cost_signoff ON public.project_costs;
CREATE TRIGGER cost_signoff BEFORE INSERT OR UPDATE ON public.project_costs
  FOR EACH ROW EXECUTE FUNCTION private.cost_signoff();

-- Keeps the cost's approval request in step: one waiting request while the
-- cost is pending, none once it isn't (or is gone).
CREATE OR REPLACE FUNCTION private.cost_signoff_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_task TEXT;
BEGIN
  IF coalesce(current_setting('commit.cost_decision', true), 'off') = 'on' THEN RETURN NULL; END IF;

  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.approvals WHERE entity_type = 'cost' AND entity_id = OLD.id AND status = 'pending';
    RETURN NULL;
  END IF;

  IF NEW.approval_status <> 'pending' THEN
    IF TG_OP = 'UPDATE' AND OLD.approval_status = 'pending' THEN
      DELETE FROM public.approvals WHERE entity_type = 'cost' AND entity_id = NEW.id AND status = 'pending';
    END IF;
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'pending'
     AND NEW.amount = OLD.amount AND NEW.title = OLD.title AND NEW.task_id IS NOT DISTINCT FROM OLD.task_id
     AND NEW.category = OLD.category AND NEW.supplier IS NOT DISTINCT FROM OLD.supplier THEN
    RETURN NULL;
  END IF;

  SELECT t.title INTO v_task FROM public.tasks t WHERE t.id = NEW.task_id;
  DELETE FROM public.approvals WHERE entity_type = 'cost' AND entity_id = NEW.id AND status = 'pending';
  INSERT INTO public.approvals (project_id, requester_id, type, title, content, entity_type, entity_id, status)
  VALUES (NEW.project_id, coalesce(auth.uid(), NEW.created_by), 'cost_approval',
          left(format('GHS %s: %s', to_char(NEW.amount, 'FM999,999,999,990.00'), NEW.title), 200),
          concat_ws(E'\n',
            initcap(NEW.category) || CASE WHEN NEW.status = 'committed' THEN ', committed (not yet paid)' ELSE ', spent' END
              || ' on ' || to_char(NEW.incurred_on, 'FMDD Mon YYYY'),
            CASE WHEN v_task IS NOT NULL THEN 'Task: ' || v_task END,
            CASE WHEN NEW.supplier IS NOT NULL THEN 'Supplier: ' || NEW.supplier END,
            CASE WHEN NEW.reference IS NOT NULL THEN 'Reference: ' || NEW.reference END),
          'cost', NEW.id, 'pending');
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.cost_signoff_request() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS cost_signoff_request ON public.project_costs;
CREATE TRIGGER cost_signoff_request AFTER INSERT OR UPDATE OR DELETE ON public.project_costs
  FOR EACH ROW EXECUTE FUNCTION private.cost_signoff_request();

-- ── Deciding ────────────────────────────────────────────────────────────────

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'assigned', 'stage_changed', 'blocked', 'blocking_you', 'progress', 'accepted', 'comment', 'nudge',
  'mention', 'unblocked', 'escalation', 'project_owner', 'project_member', 'cost_decision'
]));

CREATE OR REPLACE FUNCTION private.check_approval()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.entity_type = 'project_completion'
     AND NOT private.can('project.request_close_out', NEW.project_id) THEN
    PERFORM private.deny('ask to close out this project');
  END IF;
  -- Cost requests come only from recording a cost.
  IF TG_OP = 'INSERT' AND NEW.entity_type = 'cost' AND pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'Cost sign-off is asked for by recording the cost.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.entity_type IS DISTINCT FROM OLD.entity_type OR NEW.entity_id IS DISTINCT FROM OLD.entity_id)
     AND 'cost' IN (OLD.entity_type, NEW.entity_type) THEN
    RAISE EXCEPTION 'A cost request can''t be pointed at something else.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status IS DISTINCT FROM 'pending' THEN
    IF NEW.entity_type = 'project_completion' AND NOT private.can('project.complete', NEW.project_id) THEN
      PERFORM private.deny('close out this project');
    ELSIF NEW.entity_type = 'cost' AND NOT private.can('costs.approve', NEW.project_id) THEN
      PERFORM private.deny('approve large costs on this project');
    ELSIF NEW.entity_type NOT IN ('project_completion', 'cost') AND NOT private.can('approvals.decide', NEW.project_id) THEN
      PERFORM private.deny('sign off this request');
    END IF;
  END IF;
  -- A decided cost stays decided: change the cost to ask again.
  IF TG_OP = 'UPDATE' AND NEW.entity_type = 'cost' AND OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'This cost has already been decided. Change the cost to ask again.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.check_approval() FROM PUBLIC, anon, authenticated;

-- The decision on a cost request applies to the cost, and its recorder hears.
CREATE OR REPLACE FUNCTION private.apply_cost_decision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_cost  public.project_costs%ROWTYPE;
BEGIN
  PERFORM set_config('commit.cost_decision', 'on', true);
  UPDATE public.project_costs SET approval_status = NEW.status
   WHERE id = NEW.entity_id AND approval_status = 'pending'
  RETURNING * INTO v_cost;
  PERFORM set_config('commit.cost_decision', 'off', true);

  IF v_cost.id IS NOT NULL AND NEW.requester_id IS DISTINCT FROM v_actor THEN
    INSERT INTO public.notifications (user_id, task_id, project_id, actor_id, type, title, body)
    VALUES (NEW.requester_id, v_cost.task_id, v_cost.project_id, v_actor, 'cost_decision',
            CASE WHEN NEW.status = 'approved'
                 THEN format('Cost approved: %s', v_cost.title)
                 ELSE format('Cost sent back: %s', v_cost.title) END,
            coalesce(nullif(btrim(NEW.comments), ''),
                     CASE WHEN NEW.status = 'approved' THEN 'It now counts towards the project''s costs.'
                          ELSE 'It doesn''t count towards the project''s costs. Change it to ask again, or remove it.' END));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.apply_cost_decision() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS apply_cost_decision ON public.approvals;
CREATE TRIGGER apply_cost_decision AFTER UPDATE OF status ON public.approvals
  FOR EACH ROW WHEN (NEW.entity_type = 'cost' AND OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected'))
  EXECUTE FUNCTION private.apply_cost_decision();

-- ── Access ──────────────────────────────────────────────────────────────────

-- Assignees read the costs on their own tasks, and anything they recorded.
DROP POLICY IF EXISTS "Read costs on visible projects" ON public.project_costs;
CREATE POLICY "Read costs on visible projects" ON public.project_costs
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND (private.can('money.view', project_id)
              OR created_by = (SELECT auth.uid())
              OR (task_id IS NOT NULL AND private.assigned_to(task_id))));

DROP POLICY IF EXISTS "Record costs" ON public.project_costs;
CREATE POLICY "Record costs" ON public.project_costs
  FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid())
              AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
              AND (private.can('costs.record', project_id)
                   OR (task_id IS NOT NULL AND private.assignee_can('costs.record', task_id))));

DROP POLICY IF EXISTS "Change costs" ON public.project_costs;
CREATE POLICY "Change costs" ON public.project_costs
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND (private.can('costs.record', project_id)
              OR (task_id IS NOT NULL AND created_by = (SELECT auth.uid())
                  AND private.assignee_can('costs.record', task_id))));

DROP POLICY IF EXISTS "Delete costs" ON public.project_costs;
CREATE POLICY "Delete costs" ON public.project_costs
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND (private.can('costs.record', project_id)
              OR (task_id IS NOT NULL AND created_by = (SELECT auth.uid())
                  AND private.assignee_can('costs.record', task_id))));

-- Cost requests carry amounts: only the person who asked and people who see
-- the money or decide them.
DROP POLICY IF EXISTS "Cost requests for people who see the money" ON public.approvals;
CREATE POLICY "Cost requests for people who see the money" ON public.approvals
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (entity_type <> 'cost' OR requester_id = (SELECT auth.uid())
         OR private.can('money.view', project_id) OR private.can('costs.approve', project_id));

COMMIT;
