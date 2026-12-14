-- Contract value, budget and actual cost are readable only by people allowed
-- to see the money (Roles and permissions → "See contract values, budgets and
-- costs"), not by everyone who can see the project.
--
-- Row-level security can hide rows but not columns, so this is done in two steps:
--   1. (this file) the money gets its own way in, the view project_money, which
--      returns a row only for projects the person may see the money of; and
--      history entries carrying amounts are hidden from people without the
--      permission. The app reads money from the view from now on.
--   2. (20261215190000_close_project_money_columns.sql) signed-in users can no
--      longer read those three columns from projects. Apply it only once the
--      app that reads the view is deployed: the older app reads projects with
--      select=*, which step 2 refuses.
-- Writing is unchanged: whoever may edit a project may still set its contract
-- value and budget (the edit rules in private.check_project_owner decide).

BEGIN;

-- ── Where the money is read ─────────────────────────────────────────────────
-- Runs as its owner, so it applies the rules itself: same organisation, the
-- person may see this project (staff: only their own), and may see its money.

CREATE OR REPLACE VIEW public.project_money WITH (security_barrier = true) AS
SELECT p.id AS project_id, p.company_id, p.archived_at, p.contract_value, p.budget, p.actual_cost
  FROM public.projects p
 WHERE private.company_org(p.company_id) = (SELECT private.current_org_id())
   AND (NOT (SELECT private.is_staff()) OR private.my_project(p.id))
   AND private.can('money.view', p.id);

COMMENT ON VIEW public.project_money IS
  'Contract value, budget and actual cost of the projects the signed-in person may see the money of. projects itself does not expose these columns.';
REVOKE ALL ON public.project_money FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.project_money TO authenticated;

-- ── History entries with amounts ────────────────────────────────────────────

DROP POLICY IF EXISTS "Amounts only for people who may see the money" ON public.audit_log;
CREATE POLICY "Amounts only for people who may see the money" ON public.audit_log
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    entity_type <> 'project'
    OR NOT (coalesce(field IN ('contract_value', 'budget', 'actual_cost'), false)
            OR coalesce(changes ?| ARRAY['contract_value', 'budget', 'actual_cost', 'amount'], false)
            OR summary LIKE 'Cost "%')
    OR private.can('money.view', entity_id)
  );

COMMIT;
