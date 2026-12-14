-- Roles and permissions an admin can change. Runs in one transaction and
-- rolls back.
--
-- People (last two hex digits of the id):
--   ad Admin   aa The PA   11 Lead One   51 Staff One   52 Staff Two   (Home Co)
--   b1 Sister Lead                                                     (Sister Co)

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
CREATE FUNCTION tests.project(p_id UUID) RETURNS public.projects LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.projects WHERE id = p_id;
$$;
CREATE FUNCTION tests.overrides() RETURNS BIGINT LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.role_permissions;
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co',   '00000000-0000-4000-8000-000000000001'),
  ('c2000000-0000-4000-8000-000000000002', 'Sister Co', '00000000-0000-4000-8000-000000000001');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@home.test',   'Admin',       'admin',    'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000aa', 'pa@home.test',      'The PA',      'pa',       'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',   'Lead One',    'lead',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test',  'Staff One',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test',  'Staff Two',   'employee', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000b1', 'lead@sister.test',  'Sister Lead', 'lead',     'c2000000-0000-4000-8000-000000000002');

INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, engineer_id, status)
VALUES ('d0000000-0000-4000-8000-000000000001', 'Solar Farm', 'c1000000-0000-4000-8000-000000000001',
        500000, '2027-06-30', 'a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000051', 'active');
INSERT INTO project_members (project_id, user_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052');

-- ── Defaults: same as before ───────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('everyone can read the catalogue', (SELECT count(*) FROM permission_catalogue) = 11);
SELECT tests.check('by default staff cannot create projects', NOT private.can('project.create'));
SELECT tests.check('by default the owner can edit their project', private.can('project.edit', 'd0000000-0000-4000-8000-000000000001'));
SELECT tests.check('by default the owner cannot close it out directly', NOT private.can('project.complete', 'd0000000-0000-4000-8000-000000000001'));
SELECT tests.refused('staff cannot change permissions',
  $$SELECT set_role_permissions('[{"role":"employee","permission":"project.create","allowed":true}]')$$);
SELECT tests.refused('staff cannot write the settings table directly',
  $$INSERT INTO role_permissions (organization_id, role, permission, allowed)
    VALUES ('00000000-0000-4000-8000-000000000001', 'employee', 'project.create', true)$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('by default a team member cannot edit project details',
  tests.rows_changed($$UPDATE projects SET description = 'Changed' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$) = 0);
RESET ROLE;

-- ── Admin changes them ─────────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT tests.refused('admin rights cannot be taken away',
  $$SELECT set_role_permissions('[{"role":"admin","permission":"project.delete","allowed":false}]')$$);
SELECT tests.refused('a permission only goes to roles it applies to',
  $$SELECT set_role_permissions('[{"role":"member","permission":"project.delete","allowed":true}]')$$);
SELECT tests.refused('unknown permissions are refused',
  $$SELECT set_role_permissions('[{"role":"lead","permission":"project.fly","allowed":true}]')$$);
SELECT tests.check('admin changes four permissions (one is already the default and is skipped)',
  set_role_permissions('[
    {"role":"employee","permission":"project.create","allowed":true},
    {"role":"member","permission":"project.edit","allowed":true},
    {"role":"lead","permission":"project.delete","allowed":false},
    {"role":"pa","permission":"project.assign_owner","allowed":false},
    {"role":"lead","permission":"project.create","allowed":true}
  ]') = 4);
SELECT tests.check('only differences from the defaults are stored', tests.overrides() = 4);
RESET ROLE;

SELECT tests.check('the change is in the organisation''s history',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_type = 'organization'
           AND summary LIKE 'Permissions changed: Staff can now create projects; Team members can now edit project details;%'));

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('everyone in the organisation can read the settings', (SELECT count(*) FROM role_permissions) = 4);
INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by)
VALUES ('d0000000-0000-4000-8000-000000000002', 'Staff Built', 'c1000000-0000-4000-8000-000000000001',
        1000, '2027-01-01', 'a0000000-0000-4000-8000-000000000051');
SELECT tests.check('staff can now create projects', (tests.project('d0000000-0000-4000-8000-000000000002')).name = 'Staff Built');
SELECT tests.refused('…but still only in their own company',
  $$INSERT INTO projects (name, company_id, contract_value, expected_handover, created_by)
    VALUES ('Elsewhere', 'c2000000-0000-4000-8000-000000000002', 1, '2027-01-01', 'a0000000-0000-4000-8000-000000000051')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
UPDATE projects SET description = 'Changed by the team' WHERE id = 'd0000000-0000-4000-8000-000000000001';
SELECT tests.check('team members can now edit project details',
  (tests.project('d0000000-0000-4000-8000-000000000001')).description = 'Changed by the team');
SELECT tests.refused('…but not complete it',
  $$UPDATE projects SET status = 'completed' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
SELECT tests.refused('…or change its owner',
  $$UPDATE projects SET engineer_id = 'a0000000-0000-4000-8000-000000000052' WHERE id = 'd0000000-0000-4000-8000-000000000001'$$);
SELECT tests.check('team members cannot edit projects they are not on',
  tests.rows_changed($$UPDATE projects SET description = 'x' WHERE id = 'd0000000-0000-4000-8000-000000000002'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.check('leads can no longer delete projects',
  tests.rows_changed($$DELETE FROM projects WHERE id = 'd0000000-0000-4000-8000-000000000002'$$) = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000aa');
SET LOCAL ROLE authenticated;
SELECT tests.refused('PAs can no longer hand projects over',
  $$SELECT change_project_owner('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052')$$);
RESET ROLE;

-- ── Sign-off follows the settings ──────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
INSERT INTO approvals (id, project_id, requester_id, type, title, content, entity_type, entity_id)
VALUES ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051',
        'stage_transition', 'Close out Solar Farm', 'Done', 'project_completion', 'd0000000-0000-4000-8000-000000000001');
SELECT tests.check('the owner can ask to close out', EXISTS (SELECT 1 FROM approvals WHERE id = 'f0000000-0000-4000-8000-000000000001'));
SELECT tests.refused('…but not approve their own request',
  $$UPDATE approvals SET status = 'approved' WHERE id = 'f0000000-0000-4000-8000-000000000001'$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT set_role_permissions('[{"role":"owner","permission":"project.request_close_out","allowed":false},
                              {"role":"member","permission":"project.request_close_out","allowed":false}]');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.refused('owners can be stopped from asking to close out',
  $$INSERT INTO approvals (project_id, requester_id, type, title, content, entity_type, entity_id)
    VALUES ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051',
            'stage_transition', 'Again', 'Done', 'project_completion', 'd0000000-0000-4000-8000-000000000001')$$);
RESET ROLE;

-- ── Back to the defaults ───────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.refused('only admins can reset', $$SELECT reset_role_permissions()$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT tests.check('reset removes every change', reset_role_permissions() = 6 AND tests.overrides() = 0);
SELECT tests.check('setting a permission back to its default stores nothing',
  set_role_permissions('[{"role":"lead","permission":"costs.record","allowed":false}]') = 1
  AND set_role_permissions('[{"role":"lead","permission":"costs.record","allowed":true}]') = 1
  AND tests.overrides() = 0);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('after the reset staff cannot create projects again', NOT private.can('project.create'));
RESET ROLE;

-- ── Who sees the money ─────────────────────────────────────────────────────

INSERT INTO projects (id, name, company_id, contract_value, expected_handover, created_by, status)
VALUES ('d0000000-0000-4000-8000-000000000003', 'Not Mine', 'c1000000-0000-4000-8000-000000000001',
        9000, '2027-06-30', 'a0000000-0000-4000-8000-000000000011', 'active');
INSERT INTO project_costs (project_id, title, amount, created_by) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'Panels', 100, 'a0000000-0000-4000-8000-000000000011'),
  ('d0000000-0000-4000-8000-000000000003', 'Cable', 200, 'a0000000-0000-4000-8000-000000000011');

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('staff see costs on a project they are on, not on others',
  (SELECT array_agg(title ORDER BY title) FROM project_costs WHERE title IN ('Panels', 'Cable')) = ARRAY['Panels']);
SELECT tests.check('staff do not see projects they are not on',
  NOT EXISTS (SELECT 1 FROM projects WHERE id = 'd0000000-0000-4000-8000-000000000003'));
SELECT tests.check('staff have no money permission of their own', NOT private.can('money.view'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.check('leads see every cost in their company',
  (SELECT count(*) FROM project_costs WHERE title IN ('Panels', 'Cable')) = 2);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT set_role_permissions('[{"role":"member","permission":"money.view","allowed":false}]');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.check('an admin can hide the money from team members',
  NOT EXISTS (SELECT 1 FROM project_costs WHERE title = 'Panels'));
RESET ROLE;

-- ── The money columns are locked down ──────────────────────────────────────
-- (Team members were just stopped from seeing money above.)

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000052');
SET LOCAL ROLE authenticated;
SELECT tests.refused('nobody reads contract value straight from projects',
  $$SELECT contract_value FROM projects LIMIT 1$$);
SELECT tests.refused('…nor budget', $$SELECT budget FROM projects LIMIT 1$$);
SELECT tests.check('the rest of the project is still readable',
  (SELECT name FROM projects WHERE id = 'd0000000-0000-4000-8000-000000000001') = 'Solar Farm');
SELECT tests.check('a team member without the money permission gets no money row',
  NOT EXISTS (SELECT 1 FROM project_money));
SELECT tests.check('…and no history entries with amounts',
  NOT EXISTS (SELECT 1 FROM audit_log WHERE summary LIKE 'Cost "%' OR changes ? 'contract_value'));
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.check('the owner sees their own project''s money only',
  (SELECT array_agg(project_id) FROM project_money) = ARRAY['d0000000-0000-4000-8000-000000000001']::uuid[]);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.check('a lead sees the money of every project in their company',
  (SELECT count(*) FROM project_money WHERE company_id = 'c1000000-0000-4000-8000-000000000001') = 3
  AND (SELECT contract_value FROM project_money WHERE project_id = 'd0000000-0000-4000-8000-000000000003') = 9000);
SELECT tests.check('…but not another company''s', NOT EXISTS (SELECT 1 FROM project_money WHERE company_id <> 'c1000000-0000-4000-8000-000000000001'));
SELECT tests.check('…and sees history entries with amounts', EXISTS (SELECT 1 FROM audit_log WHERE summary LIKE 'Cost "%'));
UPDATE projects SET contract_value = 9500 WHERE id = 'd0000000-0000-4000-8000-000000000003';
SELECT tests.check('whoever may edit a project can still set its contract value',
  (SELECT contract_value FROM project_money WHERE project_id = 'd0000000-0000-4000-8000-000000000003') = 9500);
RESET ROLE;

ROLLBACK;
