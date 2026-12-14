-- Who sees the money: contract values, budgets, costs and margins.
--
-- A new permission in Roles and permissions, "See contract values, budgets and
-- costs". By default everyone except staff sees them, and staff see them on
-- the projects they own or are on the team of. Admins can change it.
--
-- The cost ledger is protected here: cost entries are only readable by people
-- with the permission. Contract value and budget are columns on projects,
-- which everyone who can see the project can read, so the app hides them
-- following the same permission.

BEGIN;

INSERT INTO public.permission_catalogue (key, area, label, description, sort, applies_to, default_roles) VALUES
  ('money.view', 'Costs', 'See contract values, budgets and costs',
   'See what projects are worth, their budgets, costs and margins, and the Analytics page. Without it, people still see the project and its work.', 65,
   '{executive,pa,lead,employee,owner,member}', '{executive,pa,lead,owner,member}')
ON CONFLICT (key) DO UPDATE SET
  area = EXCLUDED.area, label = EXCLUDED.label, description = EXCLUDED.description, sort = EXCLUDED.sort,
  applies_to = EXCLUDED.applies_to, default_roles = EXCLUDED.default_roles;

DROP POLICY IF EXISTS "Read costs on visible projects" ON public.project_costs;
CREATE POLICY "Read costs on visible projects" ON public.project_costs
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_costs.project_id)
         AND private.can('money.view', project_id));

COMMIT;
