-- Project owners and the cost ledger: who may name an owner, who may record
-- costs, and actual_cost following the ledger. Runs in one transaction and
-- rolls back.
--
-- People (last two hex digits of the id):
--   ad Admin   e0 The Exec   aa The PA
--   11 Lead One                     (Home Co)
--   51 Staff One   52 Staff Two     (Home Co)
--   b1 Sister Staff                 (Sister Co, same organisation)
--   f1 Out Lead                     (another organisation)

BEGIN;

CREATE SCHEMA tests;
GRANT USAGE ON SCHEMA tests TO authenticated;
CREATE FUNCTION tests.check(label TEXT, ok BOOLEAN) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION tests.refused(label TEXT, stmt TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'ok  % (refused: %)', label, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: % (was allowed)', label;
END $$;
-- Row-level security hides rows rather than refusing: count what changed.
CREATE FUNCTION tests.rows_changed(stmt TEXT) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE n INT;
BEGIN
  EXECUTE stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
CREATE FUNCTION tests.sign_in(p_user UUID) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'email', 'someone@test')::text, true);
$$;
-- Read past RLS so checks see the truth.
CREATE FUNCTION tests.actual(p_project UUID) RETURNS NUMERIC LANGUAGE sql SECURITY DEFINER AS $$
  SELECT actual_cost FROM public.projects WHERE id = p_project;
$$;
CREATE FUNCTION tests.owner(p_project UUID) RETURNS UUID LANGUAGE sql SECURITY DEFINER AS $$
  SELECT engineer_id FROM public.projects WHERE id = p_project;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO organizations (id, name, slug) VALUES ('e0000000-0000-4000-8000-00000000000e', 'Elsewhere', 'elsewhere');
INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co',   '00000000-0000-4000-8000-000000000001'),
  ('c2000000-0000-4000-8000-000000000002', 'Sister Co', '00000000-0000-4000-8000-000000000001'),
  ('ce000000-0000-4000-8000-00000000000e', 'Other Co',  'e0000000-0000-4000-8000-00000000000e');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@home.test',    'Admin',        'admin',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000e0', 'exec@home.test',     'The Exec',     'executive', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000aa', 'pa@home.test',       'The PA',       'pa',        'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',    'Lead One',     'lead',      'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test',   'Staff One',    'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test',   'Staff Two',    'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000b1', 'staff@sister.test',  'Sister Staff', 'employee',  'c2000000-0000-4000-8000-000000000002'),
  ('a0000000-0000-4000-8000-0000000000f1', 'lead@other.test',    'Out Lead',     'lead',      'ce000000-0000-4000-8000-00000000000e');

-- ── Naming an owner ────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
INSERT INTO projects (id, name, company_id, contract_value, budget, expected_handover, created_by, engineer_id)
VALUES ('d0000000-0000-4000-8000-000000000001', 'Tema Fit-out', 'c1000000-0000-4000-8000-000000000001',
        100000, 80000, '2027-06-30', 'a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000051');
SELECT tests.check('a lead can create a project and name a staff member as its owner',
  tests.owner('d0000000-0000-4000-8000-000000000001') = 'a0000000-0000-4000-8000-000000000051');
SELECT tests.refused('the owner must be in the project''s company',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000b1' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
SELECT tests.refused('the owner cannot come from another organisation',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000f1' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;

SELECT tests.check('the new owner is told',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000051'
             AND type = 'project_owner' AND project_id = 'd0000000-0000-4000-8000-000000000001'));

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff who are not on a project cannot reassign it',
  tests.rows_changed($$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000052' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0
  AND tests.owner('d0000000-0000-4000-8000-000000000001') = 'a0000000-0000-4000-8000-000000000051');
SELECT tests.check('staff who are not on a project cannot edit it',
  tests.rows_changed($$UPDATE projects SET description = 'Hijacked' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
UPDATE projects SET description = 'Warehouse fit-out' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('the owner can edit the project''s details',
  (SELECT description FROM projects WHERE id = 'd0000000-0000-4000-8000-000000000001') = 'Warehouse fit-out');
SELECT tests.refused('the owner cannot hand the project to someone else',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000052' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000aa');
SET LOCAL ROLE authenticated;
UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000052' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('a PA can reassign a project',
  tests.owner('d0000000-0000-4000-8000-000000000001') = 'a0000000-0000-4000-8000-000000000052');
UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000051' WHERE id = 'd0000000-0000-4000-8000-000000000001';
RESET ROLE;

-- A deactivated person cannot be named.
UPDATE users SET deactivated_at = now() WHERE id = 'a0000000-0000-4000-8000-000000000052';
SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a deactivated person cannot own a project',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000052' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;
UPDATE users SET deactivated_at = NULL WHERE id = 'a0000000-0000-4000-8000-000000000052';

-- ── Recording costs ────────────────────────────────────────────────────────
-- Sign-off for large costs has its own test (task_costs_test.sql).
UPDATE organizations SET cost_signoff_limit = NULL WHERE id = '00000000-0000-4000-8000-000000000001';

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, title, category, amount, status)
VALUES ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'Cement, 200 bags', 'materials', 12000, 'spent');
SELECT tests.check('the project owner can record a cost',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 12000);
INSERT INTO project_costs (id, project_id, title, category, amount, status)
VALUES ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'Scaffolding hire', 'equipment', 5000, 'committed');
SELECT tests.check('committed costs do not count as spent',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 12000);
SELECT tests.refused('a cost cannot be recorded under someone else''s name',
  $$INSERT INTO project_costs (project_id, title, amount, created_by)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'Spoofed', 10, 'a0000000-0000-4000-8000-000000000011')$$);
SELECT tests.refused('a cost must be more than zero',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Nothing', 0)$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff not on the project cannot see its costs',
  (SELECT count(*) FROM project_costs WHERE project_id = 'd0000000-0000-4000-8000-000000000001') = 0);
SELECT tests.refused('staff who do not own the project cannot record costs',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Fuel', 300)$$);
SELECT tests.check('staff who do not own the project cannot change costs',
  tests.rows_changed($$UPDATE project_costs SET amount = 1 WHERE id = 'f0000000-0000-4000-8000-000000000001'$$) = 0);
SELECT tests.check('staff who do not own the project cannot delete costs',
  tests.rows_changed($$DELETE FROM project_costs WHERE id = 'f0000000-0000-4000-8000-000000000001'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000e0');
SET LOCAL ROLE authenticated;
SELECT tests.check('the executive can read costs',
  (SELECT count(*) FROM project_costs WHERE project_id = 'd0000000-0000-4000-8000-000000000001') = 2);
SELECT tests.refused('the executive cannot record costs',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Lunch', 50)$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000b1');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff in a sister company cannot see the costs',
  NOT EXISTS (SELECT 1 FROM project_costs WHERE project_id = 'd0000000-0000-4000-8000-000000000001'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT tests.check('another organisation cannot see the costs',
  NOT EXISTS (SELECT 1 FROM project_costs));
SELECT tests.refused('another organisation cannot record costs',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Intruder', 1)$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
UPDATE project_costs SET status = 'spent' WHERE id = 'f0000000-0000-4000-8000-000000000002';
SELECT tests.check('marking a commitment as spent adds it to actual cost',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 17000);
UPDATE project_costs SET amount = 4000 WHERE id = 'f0000000-0000-4000-8000-000000000002';
SELECT tests.check('editing an amount updates actual cost',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 16000);
SELECT tests.refused('a cost cannot be moved to another project',
  $$UPDATE project_costs SET project_id = gen_random_uuid() WHERE id = 'f0000000-0000-4000-8000-000000000002'$$);
DELETE FROM project_costs WHERE id = 'f0000000-0000-4000-8000-000000000002';
SELECT tests.check('deleting a cost updates actual cost',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 12000);
UPDATE projects SET actual_cost = 1 WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('actual cost cannot be typed over: it is the ledger''s total',
  tests.actual('d0000000-0000-4000-8000-000000000001') = 12000);
RESET ROLE;

SELECT tests.check('cost entries appear in the project''s history',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_type = 'project' AND entity_id = 'd0000000-0000-4000-8000-000000000001'
             AND summary = 'Cost "Cement, 200 bags" added to "Tema Fit-out"'));
SELECT tests.check('the rolled-up total does not add its own history entries',
  NOT EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'd0000000-0000-4000-8000-000000000001' AND changes ? 'actual_cost'));

-- ── A project that arrives with a cost (import, sample data) ───────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
INSERT INTO projects (id, name, company_id, contract_value, actual_cost, expected_handover, created_by)
VALUES ('d0000000-0000-4000-8000-000000000002', 'Imported Job', 'c1000000-0000-4000-8000-000000000001',
        50000, 20000, '2027-01-31', 'a0000000-0000-4000-8000-000000000011');
SELECT tests.check('an imported cost becomes an opening balance entry',
  (SELECT count(*) FROM project_costs WHERE project_id = 'd0000000-0000-4000-8000-000000000002' AND amount = 20000) = 1
  AND tests.actual('d0000000-0000-4000-8000-000000000002') = 20000);
INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000002', 'Transport', 500);
SELECT tests.check('later entries add to the opening balance',
  tests.actual('d0000000-0000-4000-8000-000000000002') = 20500);
RESET ROLE;

ROLLBACK;
