-- The audit trail (20261210130000_audit_trail.sql): written by triggers, read
-- by the right people, can't be forged, changed or deleted, and never gets in
-- the way of sign-up or removing a person.
-- Runs inside one transaction and rolls back.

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
    json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_user::text || '@audit.test')::text, true);
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

-- ── Sign-up still works (the founder has no user row while the org is made) ──
SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000a1');
SET LOCAL ROLE authenticated;
SELECT create_organization('Audit Org', 'Audit Co', 'Ama Admin');
RESET ROLE;

SELECT tests.check('sign-up created the founder',
  EXISTS (SELECT 1 FROM users WHERE id = 'a0000000-0000-4000-8000-0000000000a1' AND role = 'admin'));
SELECT tests.check('sign-up was recorded, tagged with the new organisation',
  EXISTS (SELECT 1 FROM audit_log a JOIN organizations o ON o.id = a.organization_id
           WHERE o.name = 'Audit Org' AND a.entity_type = 'organization' AND a.action = 'created'));

-- A second organisation, to prove it can't read the first one's trail.
SELECT tests.sign_in('b0000000-0000-4000-8000-0000000000b1');
SET LOCAL ROLE authenticated;
SELECT create_organization('Other Org', 'Other Co', 'Bo Other');
RESET ROLE;

-- Staff in the first organisation.
INSERT INTO users (id, email, name, role, company_id)
SELECT 'a0000000-0000-4000-8000-0000000000a2', 'staff@audit.test', 'Kofi Staff', 'employee', c.id
  FROM companies c WHERE c.name = 'Audit Co';
INSERT INTO projects (id, name, company_id)
SELECT 'a1000000-0000-4000-8000-000000000001', 'Audit project', c.id FROM companies c WHERE c.name = 'Audit Co';
INSERT INTO tasks (id, title, project_id, company_id, stage, priority, assignee_id)
SELECT 'a2000000-0000-4000-8000-000000000001', 'Audit task', 'a1000000-0000-4000-8000-000000000001', c.id,
       'yet_to_start', 'medium', 'a0000000-0000-4000-8000-0000000000a2'
  FROM companies c WHERE c.name = 'Audit Co';

-- ── Changes are recorded, by the person who made them ──
SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000a1');
SET LOCAL ROLE authenticated;
UPDATE tasks SET priority = 'high', due_date = DATE '2027-01-15' WHERE id = 'a2000000-0000-4000-8000-000000000001';
RESET ROLE;

SELECT tests.check('an edit is one entry with each changed field, old and new',
  (SELECT count(*) = 1 AND bool_and(changes ? 'priority' AND changes ? 'due_date'
          AND changes -> 'priority' ->> 'old' = 'medium' AND changes -> 'priority' ->> 'new' = 'high'
          AND user_id = 'a0000000-0000-4000-8000-0000000000a1' AND source = 'app')
     FROM audit_log WHERE entity_id = 'a2000000-0000-4000-8000-000000000001' AND action = 'updated'));

-- ── Who can read ──
SET LOCAL ROLE authenticated;
SELECT tests.check('the admin reads their organisation''s trail',
  (SELECT count(*) > 0 FROM audit_log WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'));
SELECT tests.sign_in('b0000000-0000-4000-8000-0000000000b1');
SELECT tests.check('another organisation reads none of it',
  NOT EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'));

-- ── Nobody can forge, change or delete entries ──
SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000a1');
SELECT tests.refused('a user can''t write an entry',
  $$INSERT INTO audit_log (entity_type, entity_id, action, summary) VALUES ('task', gen_random_uuid(), 'updated', 'forged')$$);
SELECT tests.refused('a user can''t edit an entry',
  $$UPDATE audit_log SET summary = 'x' WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'$$);
SELECT tests.refused('a user can''t delete an entry',
  $$DELETE FROM audit_log WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'$$);
RESET ROLE;
SELECT tests.refused('not even the owner can edit an entry',
  $$UPDATE audit_log SET summary = 'x' WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'$$);

-- ── Removing a person still works; their entries stay ──
SET LOCAL ROLE authenticated;
SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000a2');
UPDATE tasks SET progress_percent = 25 WHERE id = 'a2000000-0000-4000-8000-000000000001';
RESET ROLE;
-- (They own the task, so it's handed over first, as the app would.)
UPDATE tasks SET assignee_id = NULL WHERE assignee_id = 'a0000000-0000-4000-8000-0000000000a2';
DELETE FROM users WHERE id = 'a0000000-0000-4000-8000-0000000000a2';
SELECT tests.check('a removed person''s entries are kept, without their id',
  EXISTS (SELECT 1 FROM audit_log WHERE entity_id = 'a2000000-0000-4000-8000-000000000001'
           AND changes ? 'progress_percent' AND user_id IS NULL));

ROLLBACK;
