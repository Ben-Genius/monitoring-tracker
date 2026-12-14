-- Staff see their own tasks and projects, not everyone's. Runs in one
-- transaction and rolls back.
--
-- People: 11 Lead One, 51 Staff One (owns Solar Farm, so sees all its tasks), 52 Staff Two (on its
-- team), 53 Staff Three (one task on it), 54 Staff Four (nothing). All Home Co.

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
CREATE FUNCTION tests.visible_tasks() RETURNS TEXT[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(title ORDER BY title), '{}') FROM public.tasks;
$$;
CREATE FUNCTION tests.visible_projects() RETURNS TEXT[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(name ORDER BY name), '{}') FROM public.projects;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co', '00000000-0000-4000-8000-000000000001');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',  'Lead One',    'lead',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test', 'Staff One',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test', 'Staff Two',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000053', 'staff3@home.test', 'Staff Three', 'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000054', 'staff4@home.test', 'Staff Four',  'employee', 'c1000000-0000-4000-8000-000000000001');

INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, engineer_id, status) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'Solar Farm', 'c1000000-0000-4000-8000-000000000001', 1000, '2027-06-30',
   'a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000051', 'active'),
  ('d0000000-0000-4000-8000-000000000002', 'Other Job', 'c1000000-0000-4000-8000-000000000001', 1000, '2027-06-30',
   'a0000000-0000-4000-8000-000000000011', NULL, 'active');
INSERT INTO project_members (project_id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052');
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'Owner task',  'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000002', 'Three task',  'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000003', 'Shared task', 'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011'),
  ('e0000000-0000-4000-8000-000000000004', 'Other task',  'd0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000011', 'in_progress', 'medium', 'a0000000-0000-4000-8000-000000000011');
INSERT INTO task_assignees (task_id, user_id) VALUES
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000052');
INSERT INTO task_comments (task_id, user_id, comment) VALUES
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000053', 'Three''s note');
INSERT INTO milestones (project_id, name, due_date) VALUES
  ('d0000000-0000-4000-8000-000000000002', 'Other milestone', '2027-01-01');

-- ── Tasks ──────────────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('the owner sees every task on their project, not tasks elsewhere',
  tests.visible_tasks() = ARRAY['Owner task', 'Shared task', 'Three task']);
SELECT tests.check('…with their comments', EXISTS (SELECT 1 FROM task_comments));
SELECT tests.check('…but not tasks on projects they don''t own',
  tests.rows_changed($$UPDATE tasks SET title = 'x' WHERE id = 'e0000000-0000-4000-8000-000000000004'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('a team member sees only the task they help on, not the rest of the project',
  tests.visible_tasks() = ARRAY['Shared task']);
SELECT tests.check('…and not comments on others'' tasks', NOT EXISTS (SELECT 1 FROM task_comments));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff see the tasks assigned to them', tests.visible_tasks() = ARRAY['Shared task', 'Three task']);
SELECT tests.check('…with their comments', EXISTS (SELECT 1 FROM task_comments));
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by)
VALUES ('e0000000-0000-4000-8000-000000000005', 'My own', 'd0000000-0000-4000-8000-000000000001',
        'a0000000-0000-4000-8000-000000000053', 'yet_to_start', 'medium', 'a0000000-0000-4000-8000-000000000053');
SELECT tests.check('staff can add a task for themselves and see it', 'My own' = ANY (tests.visible_tasks()));
RESET ROLE;

-- ── Projects ───────────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('the owner sees their project only', tests.visible_projects() = ARRAY['Solar Farm']);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('a team member sees the project', tests.visible_projects() = ARRAY['Solar Farm']);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000053');
SET LOCAL ROLE authenticated;
SELECT tests.check('someone with a task on a project sees that project', tests.visible_projects() = ARRAY['Solar Farm']);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000054');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff with nothing assigned see no projects', tests.visible_projects() = '{}'::text[]);
SELECT tests.check('…and no tasks', tests.visible_tasks() = '{}'::text[]);
SELECT tests.check('…and no milestones', NOT EXISTS (SELECT 1 FROM milestones));
RESET ROLE;

-- ── Others unchanged ───────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.check('leads still see every project in their company', tests.visible_projects() = ARRAY['Other Job', 'Solar Farm']);
SELECT tests.check('…and every task', cardinality(tests.visible_tasks()) = 5);
RESET ROLE;

-- ── Admins, executives and PAs see every company's details ────────────────

SELECT set_config('request.jwt.claims', '', true);  -- set up as the system, not the last person signed in
INSERT INTO companies (id, name, organization_id) VALUES
  ('c2000000-0000-4000-8000-000000000002', 'Sister Co', '00000000-0000-4000-8000-000000000001');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000e0', 'exec@home.test', 'The Exec', 'executive', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, status) VALUES
  ('d0000000-0000-4000-8000-000000000009', 'Sister Job', 'c2000000-0000-4000-8000-000000000002', 1000, '2027-06-30',
   'a0000000-0000-4000-8000-000000000011', 'active');
INSERT INTO milestones (project_id, name, due_date) VALUES ('d0000000-0000-4000-8000-000000000009', 'Sister milestone', '2027-01-01');
INSERT INTO project_comments (project_id, user_id, content) VALUES
  ('d0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000011', 'Sister note');
INSERT INTO approvals (project_id, requester_id, type, title, content, entity_type, entity_id) VALUES
  ('d0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000011', 'stage_transition', 'Close out Sister Job',
   'Done', 'project_completion', 'd0000000-0000-4000-8000-000000000009');

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000e0');
SET LOCAL ROLE authenticated;
SELECT tests.check('the executive sees another company''s milestones', EXISTS (SELECT 1 FROM milestones WHERE name = 'Sister milestone'));
SELECT tests.check('…its project comments', EXISTS (SELECT 1 FROM project_comments WHERE content = 'Sister note'));
SELECT tests.check('…and its approvals', EXISTS (SELECT 1 FROM approvals WHERE title = 'Close out Sister Job'));
SELECT tests.refused('…but cannot decide them by default',
  $$UPDATE approvals SET status = 'approved' WHERE title = 'Close out Sister Job'$$);
RESET ROLE;

ROLLBACK;
