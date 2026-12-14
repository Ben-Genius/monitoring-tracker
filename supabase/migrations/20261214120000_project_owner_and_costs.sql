-- Project owners and cost tracking.
--
-- 1. Project owner. Project leads oversee every project, but each project is
--    run day to day by one person. That is projects.engineer_id, which the
--    Baserow sync already fills from its "Project Engineer" link; tracker
--    projects can now set it too. Whoever creates a project may name its
--    owner; after that only admins, project leads and PAs may change it. The
--    new owner is told.
--
-- 2. Costs. project_costs is a ledger of what goes into a project: each entry
--    is either spent (paid or invoiced) or committed (ordered, not yet spent).
--    projects.actual_cost becomes the total of spent entries, kept by the
--    database, so every screen that already reads it (list margin, dashboard,
--    analytics) agrees with the ledger. projects.budget (from the Baserow
--    sync) is the planned cost; tracker projects can now set it.
--
-- Who may record costs: admins, project leads, and the project's owner, on
-- projects they can see. Everyone who can see a project can read its costs.

BEGIN;

-- ── 1. Project owner ────────────────────────────────────────────────────────

COMMENT ON COLUMN public.projects.engineer_id IS
  'Project owner: the person who runs the project day to day (project leads '
  'oversee all projects). Filled from Baserow''s "Project Engineer" for '
  'mirrored projects; set in the tracker for the rest. Also the default '
  'assignee for new tasks on the project.';
COMMENT ON COLUMN public.projects.budget IS
  'Planned cost of the project (GHS). Compare with actual_cost.';

-- The owner must be able to see the project: someone in its company, or a
-- role that sees every company. Changes by the Baserow sync (no signed-in
-- user) are not checked: Baserow is the source of truth for its projects.
CREATE OR REPLACE FUNCTION private.check_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id
     AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.engineer_id IS DISTINCT FROM OLD.engineer_id
     AND coalesce(private.current_user_role(), '') NOT IN ('admin', 'lead', 'pa') THEN
    RAISE EXCEPTION 'Only admins, project leads and PAs can change who owns a project.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.engineer_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.users u
        WHERE u.id = NEW.engineer_id
          AND u.deactivated_at IS NULL
          AND u.organization_id = private.company_org(NEW.company_id)
          AND (u.company_id = NEW.company_id OR u.role IN ('admin', 'executive', 'pa'))) THEN
    RAISE EXCEPTION 'The project owner must be an active member of the project''s company.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.check_project_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS check_project_owner ON public.projects;
CREATE TRIGGER check_project_owner
  BEFORE INSERT OR UPDATE OF engineer_id, company_id ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.check_project_owner();

-- Tell the new owner. Notifications can now point at a project.
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_notifications_project_id ON public.notifications(project_id);

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type = ANY (ARRAY[
  'assigned', 'stage_changed', 'blocked', 'blocking_you', 'progress', 'accepted', 'comment', 'nudge',
  'mention', 'unblocked', 'escalation', 'project_owner'
]));

CREATE OR REPLACE FUNCTION private.notify_project_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_name  TEXT := (SELECT u.name FROM public.users u WHERE u.id = auth.uid());
BEGIN
  -- Not for the sync, not for naming yourself, not when nothing changed.
  IF NEW.engineer_id IS NULL OR v_actor IS NULL OR NEW.engineer_id = v_actor THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NEW.engineer_id IS NOT DISTINCT FROM OLD.engineer_id THEN RETURN NULL; END IF;

  INSERT INTO public.notifications (user_id, project_id, actor_id, type, title, body)
  VALUES (NEW.engineer_id, NEW.id, v_actor, 'project_owner',
          format('You now own %s', NEW.name),
          format('%s made you the owner of this project. You run it day to day; project leads still oversee it.',
                 coalesce(v_name, 'Someone')));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.notify_project_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS notify_project_owner ON public.projects;
CREATE TRIGGER notify_project_owner
  AFTER INSERT OR UPDATE OF engineer_id ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.notify_project_owner();

-- ── 2. Cost ledger ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.project_costs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  -- Named "title" so the audit trail names the entry ("Cost "Cement" added to …").
  title       TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  category    TEXT NOT NULL DEFAULT 'other' CHECK (category IN (
                'materials', 'labour', 'equipment', 'subcontractor', 'transport', 'permits', 'overheads', 'other')),
  amount      NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  -- spent: paid or invoiced. committed: ordered or agreed, not yet spent.
  status      TEXT NOT NULL DEFAULT 'spent' CHECK (status IN ('spent', 'committed')),
  incurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
  supplier    TEXT CHECK (supplier IS NULL OR length(supplier) <= 200),
  reference   TEXT CHECK (reference IS NULL OR length(reference) <= 100),
  created_by  UUID DEFAULT auth.uid() REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_project_costs_project ON public.project_costs (project_id, incurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_project_costs_created_by ON public.project_costs (created_by);

COMMENT ON TABLE public.project_costs IS
  'Costs going into a project. Spent entries add up to projects.actual_cost.';

CREATE OR REPLACE FUNCTION private.touch_project_cost()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.touch_project_cost() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS touch_project_cost ON public.project_costs;
CREATE TRIGGER touch_project_cost BEFORE UPDATE ON public.project_costs
  FOR EACH ROW EXECUTE FUNCTION private.touch_project_cost();

-- actual_cost is the ledger's total. Only this function writes it; other
-- writes to it are ignored (see guard_actual_cost), so the two never disagree.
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
                                  WHERE c.project_id = p_project AND c.status = 'spent'), 0)
   WHERE p.id = p_project;
  PERFORM set_config('commit.cost_rollup', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION private.roll_up_project_cost(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.project_cost_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM private.roll_up_project_cost(OLD.project_id); END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    PERFORM private.roll_up_project_cost(NEW.project_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.project_cost_changed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS project_cost_changed ON public.project_costs;
CREATE TRIGGER project_cost_changed AFTER INSERT OR UPDATE OR DELETE ON public.project_costs
  FOR EACH ROW EXECUTE FUNCTION private.project_cost_changed();

CREATE OR REPLACE FUNCTION private.guard_actual_cost()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF coalesce(current_setting('commit.cost_rollup', true), 'off') <> 'on' THEN
    NEW.actual_cost := OLD.actual_cost;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_actual_cost() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_actual_cost ON public.projects;
CREATE TRIGGER guard_actual_cost BEFORE UPDATE OF actual_cost ON public.projects
  FOR EACH ROW EXECUTE FUNCTION private.guard_actual_cost();

-- The ledger's own history is audited, so the total's changes would only repeat it.
CREATE OR REPLACE FUNCTION private.audit_skip_field(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_key IN ('updated_at', 'created_at', 'last_movement_at', 'next_update_due', 'baserow_id',
                   'baserow_engineer_id', 'txid', 'actual_cost')
      OR p_key ~* '(token|secret|password|hash|api_key)';
$$;

-- Costs recorded before the ledger existed become one opening entry, so no
-- project's total changes.
INSERT INTO public.project_costs (project_id, title, category, amount, status, incurred_on, created_by)
SELECT p.id, 'Opening balance (recorded before itemised costs)', 'other', p.actual_cost, 'spent',
       coalesce(p.start_date, p.created_at::date, CURRENT_DATE), NULL
  FROM public.projects p
 WHERE coalesce(p.actual_cost, 0) > 0
   AND NOT EXISTS (SELECT 1 FROM public.project_costs c WHERE c.project_id = p.id);

-- Same for a project created with a cost already on it (spreadsheet import,
-- sample data): the figure becomes its first entry.
CREATE OR REPLACE FUNCTION private.opening_cost_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.project_costs (project_id, title, category, amount, status, incurred_on, created_by)
  VALUES (NEW.id, 'Opening balance (recorded before itemised costs)', 'other', NEW.actual_cost, 'spent',
          coalesce(NEW.start_date, CURRENT_DATE), (SELECT u.id FROM public.users u WHERE u.id = auth.uid()));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.opening_cost_entry() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS opening_cost_entry ON public.projects;
CREATE TRIGGER opening_cost_entry AFTER INSERT ON public.projects
  FOR EACH ROW WHEN (coalesce(NEW.actual_cost, 0) > 0)
  EXECUTE FUNCTION private.opening_cost_entry();

-- Cost entries appear in their project's change history.
DROP TRIGGER IF EXISTS audit_trail ON public.project_costs;
CREATE TRIGGER audit_trail AFTER INSERT OR UPDATE OR DELETE ON public.project_costs
  FOR EACH ROW EXECUTE FUNCTION private.audit_row('project', 'project_id', 'cost');

-- ── Access ──────────────────────────────────────────────────────────────────

ALTER TABLE public.project_costs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Same organisation only" ON public.project_costs;
CREATE POLICY "Same organisation only" ON public.project_costs
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.project_org(project_id) = (SELECT private.current_org_id()))
  WITH CHECK (private.project_org(project_id) = (SELECT private.current_org_id()));

-- The projects rules decide visibility: a cost is readable when its project is.
DROP POLICY IF EXISTS "Read costs on visible projects" ON public.project_costs;
CREATE POLICY "Read costs on visible projects" ON public.project_costs
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id));

DROP POLICY IF EXISTS "Record costs" ON public.project_costs;
CREATE POLICY "Record costs" ON public.project_costs
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.projects p
                 WHERE p.id = project_costs.project_id
                   AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                        OR p.engineer_id = (SELECT auth.uid()))));

DROP POLICY IF EXISTS "Change costs" ON public.project_costs;
CREATE POLICY "Change costs" ON public.project_costs
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = project_costs.project_id
                    AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                         OR p.engineer_id = (SELECT auth.uid()))));

DROP POLICY IF EXISTS "Delete costs" ON public.project_costs;
CREATE POLICY "Delete costs" ON public.project_costs
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p
                  WHERE p.id = project_costs.project_id
                    AND ((SELECT private.current_user_role()) IN ('admin', 'lead')
                         OR p.engineer_id = (SELECT auth.uid()))));

-- An entry stays on its project and keeps its author; everything else is editable.
REVOKE ALL ON public.project_costs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.project_costs TO authenticated;
GRANT UPDATE (title, category, amount, status, incurred_on, supplier, reference) ON public.project_costs TO authenticated;

COMMIT;
