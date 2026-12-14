-- Costs recorded against tasks by the people assigned, and sign-off for
-- large ones. Runs in one transaction and rolls back.
--
-- People: ad Admin, 11 Lead One, 51 Staff One (owns Solar Farm), 52 Staff Two
-- (team member, helps on Shared task), 53 Staff Three (assigned Three task and
-- Shared task, not on the team), 54 Staff Four (nothing). All Home Co.
-- The organisation's sign-off limit starts at the default, GHS 5,000.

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
-- Read past RLS so checks see the truth.
CREATE FUNCTION tests.actual() RETURNS NUMERIC LANGUAGE sql SECURITY DEFINER AS $$
  SELECT actual_cost FROM public.projects WHERE id = 'd0000000-0000-4000-8000-000000000001';
$$;
CREATE FUNCTION tests.cost_status(p_cost UUID) RETURNS TEXT LANGUAGE sql SECURITY DEFINER AS $$
  SELECT approval_status FROM public.project_costs WHERE id = p_cost;
$$;
CREATE FUNCTION tests.pending_request(p_cost UUID) RETURNS UUID LANGUAGE sql SECURITY DEFINER AS $$
  SELECT id FROM public.approvals WHERE entity_type = 'cost' AND entity_id = p_cost AND status = 'pending';
$$;
CREATE FUNCTION tests.requests(p_cost UUID) RETURNS INT LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*)::int FROM public.approvals WHERE entity_type = 'cost' AND entity_id = p_cost;
$$;
CREATE FUNCTION tests.told(p_user UUID, p_type TEXT, p_like TEXT) RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.notifications
                  WHERE user_id = p_user AND type = p_type AND title || ' | ' || coalesce(body, '') LIKE p_like);
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

SELECT set_config('request.jwt.claims', '', true);
INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co', '00000000-0000-4000-8000-000000000001');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@home.test',  'Admin',       'admin',    'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',  'Lead One',    'lead',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test', 'Staff One',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test', 'Staff Two',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000053', 'staff3@home.test', 'Staff Three', 'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000054', 'staff4@home.test', 'Staff Four',  'employee', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO projects (id, name, company_id, contract_value, budget, expected_handover, created_by, engineer_id, status) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'Solar Farm', 'c1000000-0000-4000-8000-000000000001', 100000, 80000, '2027-06-30',
   'a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000051', 'active'),
  ('d0000000-0000-4000-8000-000000000002', 'Other Job', 'c1000000-0000-4000-8000-000000000001', 1000, NULL, '2027-06-30',
   'a0000000-0000-4000-8000-000000000011', NULL, 'active');
INSERT INTO project_members (project_id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052');
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'Owner task',  'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000002', 'Three task',  'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000003', 'Shared task', 'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000004', 'Other task',  'd0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000053', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011');
INSERT INTO task_assignees (task_id, user_id) VALUES
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000052');

SELECT tests.check('the sign-off limit starts at GHS 5,000',
  (SELECT cost_signoff_limit FROM organizations WHERE id = '00000000-0000-4000-8000-000000000001') = 5000);
SELECT tests.check('task assignees may record costs by default, but not approve large ones',
  private.role_allows('00000000-0000-4000-8000-000000000001', 'assignee', 'costs.record')
  AND NOT private.role_allows('00000000-0000-4000-8000-000000000001', 'owner', 'costs.approve')
  AND private.role_allows('00000000-0000-4000-8000-000000000001', 'lead', 'costs.approve'));

-- ── The assignee records costs on their task ───────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, task_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002', 'Cable ties', 'materials', 300);
SELECT tests.check('an assignee who isn''t on the team can record a cost on their task, and it counts',
  tests.cost_status('f0000000-0000-4000-8000-000000000001') = 'approved' AND tests.actual() = 300);
SELECT tests.refused('…but not a cost on the project with no task',
  $$INSERT INTO project_costs (project_id, title, amount) VALUES ('d0000000-0000-4000-8000-000000000001', 'Loose', 10)$$);
SELECT tests.refused('…nor on a task that isn''t theirs',
  $$INSERT INTO project_costs (project_id, task_id, title, amount)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'Not mine', 10)$$);
SELECT tests.refused('…nor against a different project from the task''s',
  $$INSERT INTO project_costs (project_id, task_id, title, amount)
    VALUES ('d0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000002', 'Wrong project', 10)$$);
SELECT tests.refused('…nor set its approval status themselves',
  $$UPDATE project_costs SET approval_status = 'approved' WHERE id = 'f0000000-0000-4000-8000-000000000001'$$);
SELECT tests.check('they can correct their own cost',
  tests.rows_changed($$UPDATE project_costs SET amount = 350 WHERE id = 'f0000000-0000-4000-8000-000000000001'$$) = 1
  AND tests.actual() = 350);
RESET ROLE;

-- Others' costs: the owner's, and a helper's on the shared task.
SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'Site office', 'overheads', 1000);
SELECT tests.check('the owner sees every cost on the project, with the task it was for',
  (SELECT count(*) FROM project_costs) = 2
  AND (SELECT task_id FROM project_costs WHERE id = 'f0000000-0000-4000-8000-000000000001') = 'e0000000-0000-4000-8000-000000000002');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, task_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000003', 'Fuel', 'transport', 200);
SELECT tests.check('a team member helping on a task records a cost on it',
  tests.cost_status('f0000000-0000-4000-8000-000000000003') = 'approved');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
SELECT tests.check('the assignee sees the costs on their own tasks only, not the rest of the project',
  (SELECT array_agg(title ORDER BY title) FROM project_costs) = ARRAY['Cable ties', 'Fuel']);
SELECT tests.check('…and none of its money: no contract value, budget or actual cost',
  NOT EXISTS (SELECT 1 FROM project_money));
SELECT tests.check('…and can''t change the helper''s cost on the shared task',
  tests.rows_changed($$DELETE FROM project_costs WHERE id = 'f0000000-0000-4000-8000-000000000003'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000054');
SET LOCAL ROLE authenticated;
SELECT tests.check('someone with no part in it sees no costs', NOT EXISTS (SELECT 1 FROM project_costs));
RESET ROLE;

-- ── Large costs wait for sign-off ──────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, task_id, title, category, amount, supplier)
VALUES ('f0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002', 'Inverter', 'equipment', 8000, 'SunCo');
SELECT tests.check('a cost above the limit waits for sign-off and doesn''t count yet',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'pending' AND tests.actual() = 1550);
SELECT tests.check('…with a request in the Approvals queue, which the recorder can see',
  EXISTS (SELECT 1 FROM approvals WHERE entity_type = 'cost' AND entity_id = 'f0000000-0000-4000-8000-000000000004'
             AND status = 'pending' AND type = 'cost_approval' AND title = 'GHS 8,000.00: Inverter'
             AND requester_id = 'a0000000-0000-4000-8000-000000000053' AND content LIKE '%Task: Three task%'));
SELECT tests.refused('…but can''t approve it themselves',
  format($$UPDATE approvals SET status = 'approved' WHERE id = %L$$, tests.pending_request('f0000000-0000-4000-8000-000000000004')));
SELECT tests.refused('cost requests can only be made by recording a cost',
  $$INSERT INTO approvals (project_id, requester_id, type, title, content, entity_type, entity_id)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'cost_approval', 'x', 'x',
            'cost', 'f0000000-0000-4000-8000-000000000001')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.refused('by default the project owner can''t approve large costs',
  format($$UPDATE approvals SET status = 'approved' WHERE id = %L$$, tests.pending_request('f0000000-0000-4000-8000-000000000004')));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
UPDATE approvals SET status = 'approved', approved_by = 'a0000000-0000-4000-8000-000000000011'
 WHERE id = tests.pending_request('f0000000-0000-4000-8000-000000000004');
SELECT tests.check('the lead approves it and it counts',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'approved' AND tests.actual() = 9550);
SELECT tests.check('…and the recorder hears',
  tests.told('a0000000-0000-4000-8000-000000000053', 'cost_decision', 'Cost approved: Inverter |%'));
SELECT tests.refused('a decided cost request stays decided',
  $$UPDATE approvals SET status = 'rejected' WHERE entity_id = 'f0000000-0000-4000-8000-000000000004'$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
UPDATE project_costs SET title = 'Inverter, 5kW' WHERE id = 'f0000000-0000-4000-8000-000000000004';
SELECT tests.check('renaming an approved cost doesn''t ask again',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'approved');
UPDATE project_costs SET amount = 9000 WHERE id = 'f0000000-0000-4000-8000-000000000004';
SELECT tests.check('raising it above what was approved asks again, and it stops counting meanwhile',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'pending' AND tests.actual() = 1550
  AND tests.requests('f0000000-0000-4000-8000-000000000004') = 2);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
UPDATE approvals SET status = 'rejected', comments = 'Get a second quote'
 WHERE id = tests.pending_request('f0000000-0000-4000-8000-000000000004');
SELECT tests.check('sent back, it stays out of the total',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'rejected' AND tests.actual() = 1550);
SELECT tests.check('…and the recorder hears why',
  tests.told('a0000000-0000-4000-8000-000000000053', 'cost_decision', 'Cost sent back: Inverter, 5kW | Get a second quote'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
UPDATE project_costs SET amount = 6000, supplier = 'SunCo (2nd quote)' WHERE id = 'f0000000-0000-4000-8000-000000000004';
SELECT tests.check('changing a sent-back cost asks again',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'pending'
  AND tests.pending_request('f0000000-0000-4000-8000-000000000004') IS NOT NULL);
UPDATE project_costs SET amount = 4800 WHERE id = 'f0000000-0000-4000-8000-000000000004';
SELECT tests.check('brought within the limit, it counts straight away and the request goes',
  tests.cost_status('f0000000-0000-4000-8000-000000000004') = 'approved' AND tests.actual() = 6350
  AND tests.pending_request('f0000000-0000-4000-8000-000000000004') IS NULL);

INSERT INTO project_costs (id, project_id, task_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002', 'Crane', 'equipment', 7000);
DELETE FROM project_costs WHERE id = 'f0000000-0000-4000-8000-000000000005';
SELECT tests.check('removing a waiting cost takes its request out of the queue',
  tests.requests('f0000000-0000-4000-8000-000000000005') = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000054');
SET LOCAL ROLE authenticated;
SELECT tests.check('cost requests stay hidden from people who don''t see the money',
  NOT EXISTS (SELECT 1 FROM approvals WHERE entity_type = 'cost'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000001', 'Transformer', 'equipment', 20000);
SELECT tests.check('a large cost recorded by someone who may approve it counts straight away',
  tests.cost_status('f0000000-0000-4000-8000-000000000006') = 'approved' AND tests.actual() = 26350);
SELECT tests.refused('only an admin changes the sign-off limit', $$SELECT set_cost_signoff_limit(100)$$);
RESET ROLE;

-- ── Admin settings ─────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT set_cost_signoff_limit(NULL);
SELECT tests.check('turning sign-off off is recorded in the change history',
  EXISTS (SELECT 1 FROM audit_log WHERE summary = 'Sign-off for large costs turned off'));
SELECT set_role_permissions('[{"role": "assignee", "permission": "costs.record", "allowed": false}]');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
SELECT tests.refused('with "Task assignee" turned off, assignees can''t record costs',
  $$INSERT INTO project_costs (project_id, task_id, title, amount)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 'Blocked', 10)$$);
SELECT tests.check('…but still see what they recorded', EXISTS (SELECT 1 FROM project_costs));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT set_role_permissions('[{"role": "assignee", "permission": "costs.record", "allowed": true}]');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
INSERT INTO project_costs (id, project_id, task_id, title, category, amount)
VALUES ('f0000000-0000-4000-8000-000000000007', 'd0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002', 'Panels', 'materials', 50000);
SELECT tests.check('with sign-off off, any cost counts straight away',
  tests.cost_status('f0000000-0000-4000-8000-000000000007') = 'approved');
RESET ROLE;

ROLLBACK;
