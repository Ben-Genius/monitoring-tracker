-- Project teams, owner hand-overs, and who may change a project. Runs in one
-- transaction and rolls back.
--
-- People (last two hex digits of the id):
--   ad Admin   e0 The Exec   aa The PA
--   11 Lead One                                   (Home Co)
--   51 Staff One   52 Staff Two   53 Staff Three  (Home Co)
--   b1 Sister Lead  b2 Sister Staff               (Sister Co, same organisation)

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
-- The truth, past row-level security.
CREATE FUNCTION tests.project(p_id UUID) RETURNS public.projects LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.projects WHERE id = p_id;
$$;
CREATE FUNCTION tests.members(p_id UUID) RETURNS UUID[] LANGUAGE sql SECURITY DEFINER AS $$
  SELECT coalesce(array_agg(user_id ORDER BY user_id), '{}') FROM public.project_members WHERE project_id = p_id;
$$;
CREATE FUNCTION tests.task_owner(p_id UUID) RETURNS UUID LANGUAGE sql SECURITY DEFINER AS $$
  SELECT assignee_id FROM public.tasks WHERE id = p_id;
$$;
CREATE FUNCTION tests.helpers(p_id UUID) RETURNS UUID[] LANGUAGE sql SECURITY DEFINER AS $$
  SELECT coalesce(array_agg(user_id ORDER BY user_id), '{}') FROM public.task_assignees WHERE task_id = p_id;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co',   '00000000-0000-4000-8000-000000000001'),
  ('c2000000-0000-4000-8000-000000000002', 'Sister Co', '00000000-0000-4000-8000-000000000001');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@home.test',   'Admin',        'admin',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000e0', 'exec@home.test',    'The Exec',     'executive', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000aa', 'pa@home.test',      'The PA',       'pa',        'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',   'Lead One',     'lead',      'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test',  'Staff One',    'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test',  'Staff Two',    'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000053', 'staff3@home.test',  'Staff Three',  'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000b1', 'lead@sister.test',  'Sister Lead',  'lead',      'c2000000-0000-4000-8000-000000000002'),
  ('a0000000-0000-4000-8000-0000000000b2', 'staff@sister.test', 'Sister Staff', 'employee',  'c2000000-0000-4000-8000-000000000002');

-- ── Creating and deleting ──────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.refused('staff cannot create projects',
  $$INSERT INTO projects (name, company_id, contract_value, expected_handover, created_by)
    VALUES ('Rogue', 'c1000000-0000-4000-8000-000000000001', 1, '2027-01-01', 'a0000000-0000-4000-8000-000000000051')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, engineer_id)
VALUES ('d0000000-0000-4000-8000-000000000001', 'Solar Farm', 'c1000000-0000-4000-8000-000000000001',
        500000, '2027-06-30', 'a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000051');
SELECT tests.refused('a lead cannot create a project in another company',
  $$INSERT INTO projects (name, company_id, contract_value, expected_handover, created_by)
    VALUES ('Elsewhere', 'c2000000-0000-4000-8000-000000000002', 1, '2027-01-01', 'a0000000-0000-4000-8000-000000000011')$$);
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'Pour footings',   'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000002', 'Order panels',    'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'yet_to_start', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000003', 'Site survey',     'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051', 'completed', 'medium', 'a0000000-0000-4000-8000-000000000011');
INSERT INTO task_assignees (task_id, user_id) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000053'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000051'),
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000051');
RESET ROLE;

-- ── Team members ───────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052');
SELECT tests.check('the owner can add a team member',
  tests.members('d0000000-0000-4000-8000-000000000001') = ARRAY['a0000000-0000-4000-8000-000000000052']::uuid[]);
SELECT tests.refused('the owner cannot also be a team member',
  $$INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051')$$);
SELECT tests.refused('team members must be in the project''s company',
  $$INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-0000000000b2')$$);
SELECT tests.refused('nobody is added twice',
  $$INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052')$$);
RESET ROLE;

SELECT tests.check('a new team member is told',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000052' AND type = 'project_member'));
SELECT tests.check('joining the team is in the project''s history',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'd0000000-0000-4000-8000-000000000001' AND summary = 'Member "Staff Two" added to "Solar Farm"'));

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Cable drums', 900);
SELECT tests.check('a team member can record costs', (tests.project('d0000000-0000-4000-8000-000000000001')).actual_cost = 900);
SELECT tests.check('a team member cannot edit the project''s details',
  tests.rows_changed($$UPDATE projects SET contract_value = 1 WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
SELECT tests.refused('a team member cannot add others to the team',
  $$INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
SELECT tests.refused('staff off the project cannot record costs',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Snacks', 10)$$);
SELECT tests.check('staff off the project cannot remove team members',
  tests.rows_changed($$DELETE FROM project_members WHERE project_id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
SELECT tests.check('staff off the project can still see the team',
  (SELECT count(*) FROM project_members WHERE project_id = 'd0000000-0000-4000-8000-000000000001') = 1);
SELECT tests.check('staff cannot delete a project',
  tests.rows_changed($$DELETE FROM projects WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
RESET ROLE;

-- ── Status ─────────────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
UPDATE projects SET status = 'on_hold' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('the owner can put the project on hold', (tests.project('d0000000-0000-4000-8000-000000000001')).status = 'on_hold');
SELECT tests.refused('the owner cannot mark the project completed',
  $$UPDATE projects SET status = 'completed' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
UPDATE projects SET status = 'completed' WHERE id = 'd0000000-0000-4000-8000-000000000001';
UPDATE projects SET status = 'active' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('a lead can complete and reopen a project', (tests.project('d0000000-0000-4000-8000-000000000001')).status = 'active');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000e0');
SET LOCAL ROLE authenticated;
SELECT tests.check('the executive cannot edit projects',
  tests.rows_changed($$UPDATE projects SET name = 'Renamed' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
RESET ROLE;

-- ── Handing over ───────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a team member cannot hand the project to themselves',
  $$SELECT change_project_owner('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.check('handing over moves the previous owner''s open tasks, not finished ones',
  change_project_owner('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052', true, true) = 2);
RESET ROLE;

SELECT tests.check('the team member is now the owner, and no longer listed as a member',
  (tests.project('d0000000-0000-4000-8000-000000000001')).engineer_id = 'a0000000-0000-4000-8000-000000000052'
  AND NOT ('a0000000-0000-4000-8000-000000000052' = ANY (tests.members('d0000000-0000-4000-8000-000000000001'))));
SELECT tests.check('the previous owner stays on the team when asked',
  'a0000000-0000-4000-8000-000000000051' = ANY (tests.members('d0000000-0000-4000-8000-000000000001')));
SELECT tests.check('an open task they owned now belongs to the new owner',
  tests.task_owner('e0000000-0000-4000-8000-000000000001') = 'a0000000-0000-4000-8000-000000000052'
  AND tests.helpers('e0000000-0000-4000-8000-000000000001') = ARRAY['a0000000-0000-4000-8000-000000000052']::uuid[]);
SELECT tests.check('on a task they only helped with, the new owner helps instead and the task owner is unchanged',
  tests.task_owner('e0000000-0000-4000-8000-000000000002') = 'a0000000-0000-4000-8000-000000000053'
  AND tests.helpers('e0000000-0000-4000-8000-000000000002') = ARRAY['a0000000-0000-4000-8000-000000000052', 'a0000000-0000-4000-8000-000000000053']::uuid[]);
SELECT tests.check('finished tasks keep who did them',
  tests.task_owner('e0000000-0000-4000-8000-000000000003') = 'a0000000-0000-4000-8000-000000000051');
SELECT tests.check('the previous owner is told',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000051'
             AND type = 'project_owner' AND title = 'Staff Two now owns Solar Farm'));

-- ── Moving company ─────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a lead cannot move a project to another company',
  $$UPDATE projects SET company_id = 'c2000000-0000-4000-8000-000000000002' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
UPDATE projects SET company_id = 'c2000000-0000-4000-8000-000000000002' WHERE id = 'd0000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT tests.check('moving company clears an owner who doesn''t belong to the new one',
  (tests.project('d0000000-0000-4000-8000-000000000001')).engineer_id IS NULL);
SELECT tests.check('moving company removes team members who don''t belong to the new one',
  tests.members('d0000000-0000-4000-8000-000000000001') = '{}'::uuid[]);

ROLLBACK;
