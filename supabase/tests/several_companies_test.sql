-- People who work for more than one company (shared services). Runs in one
-- transaction and rolls back.
--
-- Companies: Alpha (A), Bravo (B), Charlie (C) in one organisation; Other Co
-- in another. People: ad Admin (A), e0 The Exec (A), f1 Fiona Finance (lead,
-- home A), 51 Sam Supply (staff, home A), a2 Alpha Staff (A), b1 Bravo Lead (B),
-- b2 Bravo Staff (B).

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
CREATE FUNCTION tests.sign_in(p_user UUID) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'email', 'someone@test')::text, true);
$$;
CREATE FUNCTION tests.projects() RETURNS TEXT[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(name ORDER BY name), '{}') FROM public.projects;
$$;
CREATE FUNCTION tests.tasks() RETURNS TEXT[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(title ORDER BY title), '{}') FROM public.tasks;
$$;
CREATE FUNCTION tests.extras(p_user UUID) RETURNS TEXT[] LANGUAGE sql SECURITY DEFINER AS $$
  SELECT coalesce(array_agg(c.name ORDER BY c.name), '{}')
    FROM public.user_companies uc JOIN public.companies c ON c.id = uc.company_id WHERE uc.user_id = p_user;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

SELECT set_config('request.jwt.claims', '', true);
INSERT INTO organizations (id, name, slug) VALUES ('e0000000-0000-4000-8000-00000000000e', 'Elsewhere', 'elsewhere');
INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-00000000000a', 'Alpha',    '00000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-00000000000b', 'Bravo',    '00000000-0000-4000-8000-000000000001'),
  ('c1000000-0000-4000-8000-00000000000c', 'Charlie',  '00000000-0000-4000-8000-000000000001'),
  ('ce000000-0000-4000-8000-00000000000e', 'Other Co', 'e0000000-0000-4000-8000-00000000000e');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@x.test',  'Admin',        'admin',     'c1000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-0000000000e0', 'exec@x.test',   'The Exec',     'executive', 'c1000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-0000000000f1', 'fiona@x.test',  'Fiona Finance','lead',      'c1000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-000000000051', 'sam@x.test',    'Sam Supply',   'employee',  'c1000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-0000000000a2', 'astaff@x.test', 'Alpha Staff',  'employee',  'c1000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-0000000000b1', 'blead@x.test',  'Bravo Lead',   'lead',      'c1000000-0000-4000-8000-00000000000b'),
  ('a0000000-0000-4000-8000-0000000000b2', 'bstaff@x.test', 'Bravo Staff',  'employee',  'c1000000-0000-4000-8000-00000000000b');
INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, status) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'Alpha Job',   'c1000000-0000-4000-8000-00000000000a', 1000, '2027-06-30', 'a0000000-0000-4000-8000-0000000000ad', 'active'),
  ('d0000000-0000-4000-8000-00000000000b', 'Bravo Job',   'c1000000-0000-4000-8000-00000000000b', 1000, '2027-06-30', 'a0000000-0000-4000-8000-0000000000b1', 'active'),
  ('d0000000-0000-4000-8000-00000000000c', 'Charlie Job', 'c1000000-0000-4000-8000-00000000000c', 1000, '2027-06-30', 'a0000000-0000-4000-8000-0000000000ad', 'active');
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by) VALUES
  ('e0000000-0000-4000-8000-0000000000b1', 'Bravo survey', 'd0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-0000000000b2', 'in_progress', 'medium', 'a0000000-0000-4000-8000-0000000000b1');

-- ── Before ────────────────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT tests.check('a lead starts with her own company only', tests.projects() = ARRAY['Alpha Job']);
RESET ROLE;

-- ── Choosing the companies ────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000b1');
SET LOCAL ROLE authenticated;
SELECT tests.refused('only an admin chooses which companies someone works for',
  $$SELECT set_user_companies('a0000000-0000-4000-8000-0000000000f1', ARRAY['c1000000-0000-4000-8000-00000000000b']::uuid[])$$);
SELECT tests.refused('nobody writes the list directly',
  $$INSERT INTO user_companies (user_id, company_id) VALUES ('a0000000-0000-4000-8000-0000000000b1', 'c1000000-0000-4000-8000-00000000000c')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT tests.check('an admin adds Bravo to Fiona (her home company in the list is ignored)',
  set_user_companies('a0000000-0000-4000-8000-0000000000f1',
    ARRAY['c1000000-0000-4000-8000-00000000000b', 'c1000000-0000-4000-8000-00000000000a']::uuid[]) = 1
  AND tests.extras('a0000000-0000-4000-8000-0000000000f1') = ARRAY['Bravo']);
SELECT tests.check('…and it is in the change history',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'a0000000-0000-4000-8000-0000000000f1' AND summary = 'Now also works for Bravo'));
SELECT tests.check('saving the same list again changes nothing',
  set_user_companies('a0000000-0000-4000-8000-0000000000f1', ARRAY['c1000000-0000-4000-8000-00000000000b']::uuid[]) = 0);
SELECT set_user_companies('a0000000-0000-4000-8000-000000000051', ARRAY['c1000000-0000-4000-8000-00000000000b']::uuid[]);
SELECT tests.refused('executives already see every company',
  $$SELECT set_user_companies('a0000000-0000-4000-8000-0000000000e0', ARRAY['c1000000-0000-4000-8000-00000000000b']::uuid[])$$);
SELECT tests.refused('companies must be in the organisation',
  $$SELECT set_user_companies('a0000000-0000-4000-8000-0000000000f1', ARRAY['ce000000-0000-4000-8000-00000000000e']::uuid[])$$);
RESET ROLE;

-- ── A lead working for two companies ──────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT tests.check('Fiona now sees both companies'' projects, not the third''s',
  tests.projects() = ARRAY['Alpha Job', 'Bravo Job']);
SELECT tests.check('…both companies', (SELECT array_agg(name ORDER BY name) FROM companies) = ARRAY['Alpha', 'Bravo']);
SELECT tests.check('…Bravo''s tasks and people', tests.tasks() = ARRAY['Bravo survey']
  AND EXISTS (SELECT 1 FROM users WHERE name = 'Bravo Lead'));
SELECT tests.check('her lead permissions apply in Bravo', private.can('project.edit', 'd0000000-0000-4000-8000-00000000000b'));
INSERT INTO projects (id, name, company_id, expected_handover, created_by)
VALUES ('d0000000-0000-4000-8000-0000000000b9', 'Bravo Audit', 'c1000000-0000-4000-8000-00000000000b', '2027-06-30', 'a0000000-0000-4000-8000-0000000000f1');
SELECT tests.check('she can start a project in Bravo', 'Bravo Audit' = ANY (tests.projects()));
SELECT tests.refused('…but not in Charlie',
  $$INSERT INTO projects (name, company_id, expected_handover, created_by)
    VALUES ('Charlie Audit', 'c1000000-0000-4000-8000-00000000000c', '2027-06-30', 'a0000000-0000-4000-8000-0000000000f1')$$);
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by)
VALUES ('e0000000-0000-4000-8000-0000000000b2', 'Bravo cost review', 'd0000000-0000-4000-8000-00000000000b',
        'a0000000-0000-4000-8000-0000000000f1', 'yet_to_start', 'medium', 'a0000000-0000-4000-8000-0000000000f1');
INSERT INTO task_comments (task_id, user_id, comment) VALUES ('e0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-0000000000f1', 'Started');
INSERT INTO milestones (project_id, name, due_date) VALUES ('d0000000-0000-4000-8000-00000000000b', 'Q1 review', '2027-03-31');
SELECT tests.check('she can add tasks, comments and milestones in Bravo',
  EXISTS (SELECT 1 FROM task_comments WHERE comment = 'Started') AND EXISTS (SELECT 1 FROM milestones WHERE name = 'Q1 review'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000b1');
SET LOCAL ROLE authenticated;
SELECT tests.check('Bravo''s lead sees Fiona among Bravo''s people',
  EXISTS (SELECT 1 FROM users WHERE name = 'Fiona Finance'));
SELECT tests.check('…with her access details', EXISTS (SELECT 1 FROM people_access() WHERE user_id = 'a0000000-0000-4000-8000-0000000000f1'));
SELECT tests.check('…but not Alpha''s project', NOT ('Alpha Job' = ANY (tests.projects())));
UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000f1' WHERE id = 'd0000000-0000-4000-8000-00000000000b';
SELECT tests.check('Fiona can own a Bravo project', (SELECT engineer_id FROM projects WHERE id = 'd0000000-0000-4000-8000-00000000000b') = 'a0000000-0000-4000-8000-0000000000f1');
INSERT INTO project_members (project_id, user_id) VALUES ('d0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000051');
SELECT tests.check('Sam (staff, also Bravo) can join a Bravo team', EXISTS (SELECT 1 FROM project_members WHERE user_id = 'a0000000-0000-4000-8000-000000000051'));
SELECT tests.refused('someone who doesn''t work for Bravo can''t own its project',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000a2' WHERE id = 'd0000000-0000-4000-8000-0000000000b9'$$);
RESET ROLE;

-- ── Staff working for two companies still see only their own work ─────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('Sam sees the Bravo project he is on', 'Bravo Job' = ANY (tests.projects()));
SELECT tests.check('…but not tasks that aren''t his', NOT ('Bravo survey' = ANY (tests.tasks())));
RESET ROLE;

-- ── Stalled work reaches every lead of a shared person ────────────────────
-- Sam has no manager and works for Alpha (home) and Bravo (added). A quiet
-- task in Bravo must reach both companies' leads, not just the one where the
-- task sits.
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO users (id, email, name, role, company_id)
VALUES ('a0000000-0000-4000-8000-0000000000c1', 'clead@x.test', 'Charlie Lead', 'lead', 'c1000000-0000-4000-8000-00000000000c');
INSERT INTO tasks (id, title, project_id, assignee_id, stage, priority, created_by, acknowledged_at, last_movement_at, created_at)
VALUES ('e0000000-0000-4000-8000-0000000000c1', 'Shared quiet task', 'd0000000-0000-4000-8000-00000000000b',
        'a0000000-0000-4000-8000-000000000051', 'in_progress', 'medium', 'a0000000-0000-4000-8000-0000000000ad',
        '2026-06-01', '2026-06-01 09:00+00', '2026-06-01');
SELECT public.run_escalations('2026-06-05 10:00+00');
SELECT tests.check('a managerless shared person''s stalled work reaches Alpha''s lead',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-0000000000f1'
            AND title = 'Gone quiet (4 days): Shared quiet task'));
SELECT tests.check('…and Bravo''s lead',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-0000000000b1'
            AND title = 'Gone quiet (4 days): Shared quiet task'));
SELECT tests.check('…but not a lead in a company they do not work for',
  NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-0000000000c1'));

-- ── Taking a company away; moving home ────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a company with projects they own cannot be removed yet',
  $$SELECT set_user_companies('a0000000-0000-4000-8000-0000000000f1', '{}'::uuid[])$$);
SELECT tests.check('…and they still work for Bravo',
  tests.extras('a0000000-0000-4000-8000-0000000000f1') = ARRAY['Bravo']);
UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000b1' WHERE id = 'd0000000-0000-4000-8000-00000000000b';
UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-0000000000f1', status = 'completed' WHERE id = 'd0000000-0000-4000-8000-0000000000b9';
SELECT tests.check('handing the live project over allows the company to be removed',
  set_user_companies('a0000000-0000-4000-8000-0000000000f1', '{}') = 1);
SELECT tests.check('removing Bravo is recorded',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'a0000000-0000-4000-8000-0000000000f1' AND summary = 'No longer works for Bravo'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT tests.check('…and Fiona no longer sees Bravo''s projects', tests.projects() = ARRAY['Alpha Job']);
RESET ROLE;

SELECT set_config('request.jwt.claims', '', true);
UPDATE users SET company_id = 'c1000000-0000-4000-8000-00000000000b' WHERE id = 'a0000000-0000-4000-8000-000000000051';
SELECT tests.check('moving Sam''s home to Bravo drops it from his extra companies',
  tests.extras('a0000000-0000-4000-8000-000000000051') = '{}');
UPDATE users SET role = 'executive' WHERE id = 'a0000000-0000-4000-8000-0000000000b2';
INSERT INTO user_companies (user_id, company_id) VALUES ('a0000000-0000-4000-8000-0000000000b2', 'c1000000-0000-4000-8000-00000000000c');
SELECT tests.check('extra companies only count for leads and staff',
  NOT private.works_for('a0000000-0000-4000-8000-0000000000b2', 'c1000000-0000-4000-8000-00000000000c'));

ROLLBACK;
