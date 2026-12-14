-- Step 2 of locking down project money (step 1: 20261215180000_project_money_view.sql).
--
-- Signed-in users can no longer read contract value, budget or actual cost
-- from projects; they read them from project_money, which applies the "See
-- contract values, budgets and costs" permission. Every other column of
-- projects stays readable under the usual row rules, and writing is unchanged.
--
-- Apply only once the app that reads project_money is deployed: older builds
-- read projects with select=*, which this refuses.
--
-- Note for later migrations: a new column on projects is not readable by the
-- app until it is granted, e.g. GRANT SELECT (new_column) ON public.projects TO authenticated.

BEGIN;

REVOKE SELECT ON public.projects FROM anon, authenticated;
REVOKE SELECT (contract_value, budget, actual_cost) ON public.projects FROM anon, authenticated;
DO $$
DECLARE v_cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'projects'
     AND column_name NOT IN ('contract_value', 'budget', 'actual_cost');
  EXECUTE format('GRANT SELECT (%s) ON public.projects TO authenticated', v_cols);
END $$;

COMMIT;
