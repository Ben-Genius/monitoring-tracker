-- Reporting lines: who may set a manager, invites carrying one, and the
-- escalation ladder following them. Runs inside one transaction and rolls back.
--
-- People (last two hex digits of the id):
--   ad Admin   e0 The Exec   aa The PA
--   11 Lead One   12 Lead Two   13 Lead Three      (Home Co)
--   51 Staff One  52 Staff Two  53 Staff Three     (Home Co)
--   b1 Sister Lead (Sister Co, same organisation)
--   f1 Out Lead    (another organisation)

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
CREATE FUNCTION tests.sign_in(p_user UUID, p_email TEXT DEFAULT 'someone@test') RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated', 'email', p_email)::text, true);
$$;
-- Read past RLS so checks see the truth, not the caller's view of it.
CREATE FUNCTION tests.manager_of(p_user UUID) RETURNS UUID LANGUAGE sql SECURITY DEFINER AS $$
  SELECT manager_id FROM public.users WHERE id = p_user;
$$;
-- Escalation notification for a person about a task, if any.
CREATE FUNCTION tests.told(p_user UUID, p_task TEXT) RETURNS BOOLEAN LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.notifications
                  WHERE user_id = p_user AND type = 'escalation' AND title LIKE '%: ' || p_task);
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO organizations (id, name, slug) VALUES ('e0000000-0000-4000-8000-00000000000e', 'Elsewhere', 'elsewhere');
INSERT INTO companies (id, name, organization_id) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'Home Co',   '00000000-0000-4000-8000-000000000001'),
  ('c2000000-0000-4000-8000-000000000002', 'Sister Co', '00000000-0000-4000-8000-000000000001'),
  ('ce000000-0000-4000-8000-00000000000e', 'Other Co',  'e0000000-0000-4000-8000-00000000000e');
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-0000000000ad', 'admin@home.test',   'Admin',       'admin',     'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000e0', 'exec@home.test',    'The Exec',    'executive', 'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000aa', 'pa@home.test',      'The PA',      'pa',        'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000011', 'lead1@home.test',   'Lead One',    'lead',      'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000012', 'lead2@home.test',   'Lead Two',    'lead',      'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000013', 'lead3@home.test',   'Lead Three',  'lead',      'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000051', 'staff1@home.test',  'Staff One',   'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000052', 'staff2@home.test',  'Staff Two',   'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000053', 'staff3@home.test',  'Staff Three', 'employee',  'c1000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-0000000000b1', 'leadb@sister.test', 'Sister Lead', 'lead',      'c2000000-0000-4000-8000-000000000002'),
  ('a0000000-0000-4000-8000-0000000000f1', 'lead@other.test',   'Out Lead',    'lead',      'ce000000-0000-4000-8000-00000000000e');

-- ── Who may set a manager ──────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000051');
SET LOCAL ROLE authenticated;
SELECT tests.refused('staff cannot pick their own manager by editing their row',
  $$UPDATE users SET manager_id = 'a0000000-0000-4000-8000-000000000012' WHERE id = 'a0000000-0000-4000-8000-000000000051'$$);
SELECT tests.refused('staff cannot call set_manager',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000051', 'a0000000-0000-4000-8000-000000000012')$$);
UPDATE users SET name = 'Staff One' WHERE id = 'a0000000-0000-4000-8000-000000000051';
SELECT tests.check('editing other fields of your own row still works', true);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT set_manager('a0000000-0000-4000-8000-000000000051', 'a0000000-0000-4000-8000-000000000011');
SELECT tests.check('a lead can make themselves the manager of staff in their company',
  tests.manager_of('a0000000-0000-4000-8000-000000000051') = 'a0000000-0000-4000-8000-000000000011');
SELECT tests.refused('a lead cannot pick a manager from another company',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000052', 'a0000000-0000-4000-8000-0000000000b1')$$);
SELECT tests.refused('a lead cannot set the manager of another lead',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000011')$$);
SELECT tests.refused('a manager must be a lead, admin or executive',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000052', 'a0000000-0000-4000-8000-000000000051')$$);
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT set_manager('a0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-0000000000ad');
SELECT set_manager('a0000000-0000-4000-8000-000000000052', 'a0000000-0000-4000-8000-0000000000e0');
SELECT set_manager('a0000000-0000-4000-8000-000000000053', 'a0000000-0000-4000-8000-000000000013');
SELECT tests.check('an admin can set anyone''s manager, including to the executive',
  tests.manager_of('a0000000-0000-4000-8000-000000000011') = 'a0000000-0000-4000-8000-0000000000ad'
  AND tests.manager_of('a0000000-0000-4000-8000-000000000052') = 'a0000000-0000-4000-8000-0000000000e0');
SELECT tests.refused('no reporting loops (admin → staff one''s manager → admin)',
  $$SELECT set_manager('a0000000-0000-4000-8000-0000000000ad', 'a0000000-0000-4000-8000-000000000011')$$);
SELECT tests.refused('nobody manages themselves',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000012')$$);
SELECT tests.refused('a manager in another organisation is not found',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-0000000000f1')$$);
SELECT tests.refused('an admin cannot reach into another organisation',
  $$SELECT set_manager('a0000000-0000-4000-8000-0000000000f1', NULL)$$);
SELECT set_manager('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-0000000000b1');
SELECT tests.check('an admin may cross companies within the organisation',
  tests.manager_of('a0000000-0000-4000-8000-000000000012') = 'a0000000-0000-4000-8000-0000000000b1');
SELECT set_manager('a0000000-0000-4000-8000-000000000012', NULL);
SELECT tests.check('a manager can be cleared',
  tests.manager_of('a0000000-0000-4000-8000-000000000012') IS NULL);
RESET ROLE;

-- A deactivated manager cannot be chosen.
UPDATE users SET deactivated_at = now() WHERE id = 'a0000000-0000-4000-8000-000000000013';
SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000ad');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a deactivated manager cannot be chosen',
  $$SELECT set_manager('a0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000013')$$);
RESET ROLE;

-- ── Invites carry a manager ────────────────────────────────────────────────

SELECT tests.sign_in('a0000000-0000-4000-8000-000000000011');
SET LOCAL ROLE authenticated;
SELECT tests.refused('a lead cannot invite with a manager from another company',
  $$INSERT INTO pending_invites (email, name, role, company_id, manager_id)
    VALUES ('new@home.test', 'New Hire', 'employee', 'c1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-0000000000b1')$$);
SELECT tests.refused('a lead cannot set a manager when inviting another lead',
  $$INSERT INTO pending_invites (email, name, role, company_id, manager_id)
    VALUES ('newlead@home.test', 'New Lead', 'lead', 'c1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000011')$$);
INSERT INTO pending_invites (email, name, role, company_id, manager_id, token)
VALUES ('new@home.test', 'New Hire', 'employee', 'c1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000011', 'tok-new-hire');
RESET ROLE;

SELECT tests.sign_in('a0000000-0000-4000-8000-0000000000c1', 'new@home.test');
SET LOCAL ROLE authenticated;
SELECT accept_invite('tok-new-hire', 'New Hire');
RESET ROLE;
SELECT tests.check('accepting an invite sets the manager it carried',
  tests.manager_of('a0000000-0000-4000-8000-0000000000c1') = 'a0000000-0000-4000-8000-000000000011');

-- An imported profile that already manages someone keeps those reports when
-- its id is repointed onto the new login.
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO users (id, email, name, role, company_id) VALUES
  ('a0000000-0000-4000-8000-000000000099', 'imported@home.test', 'Imported Lead', 'lead', 'c1000000-0000-4000-8000-000000000001');
UPDATE users SET manager_id = 'a0000000-0000-4000-8000-000000000099' WHERE id = 'a0000000-0000-4000-8000-000000000012';
INSERT INTO pending_invites (email, name, role, company_id, token)
VALUES ('imported@home.test', 'Imported Lead', 'lead', 'c1000000-0000-4000-8000-000000000001', 'tok-imported');
SELECT tests.sign_in('a0000000-0000-4000-8000-00000000009a', 'imported@home.test');
SET LOCAL ROLE authenticated;
SELECT accept_invite('tok-imported');
RESET ROLE;
SELECT tests.check('reports follow their manager onto the new login',
  tests.manager_of('a0000000-0000-4000-8000-000000000012') = 'a0000000-0000-4000-8000-00000000009a');
SELECT set_config('request.jwt.claims', '', true);
UPDATE users SET manager_id = NULL WHERE id = 'a0000000-0000-4000-8000-000000000012';

-- ── Escalation follows the reporting line ──────────────────────────────────
-- Staff One   → Lead One (active lead)     → Admin (skip-level)
-- Staff Two   → The Exec (never escalated to)
-- Staff Three → Lead Three (deactivated above)
-- Everything below runs as the daily job does: no signed-in user.

SELECT set_config('request.jwt.claims', '', true);
INSERT INTO projects (id, name, company_id) VALUES ('d1000000-0000-4000-8000-000000000001', 'Home project', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO tasks (id, title, project_id, assignee_id, created_by, stage, progress_percent, acknowledged_at, last_movement_at, created_at) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Managed task',  'd1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000051', NULL, 'in_progress', 25, '2026-05-20', '2026-06-01 09:00+00', '2026-05-20'),
  ('d2000000-0000-4000-8000-000000000002', 'Exec-led task', 'd1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000052', NULL, 'in_progress', 25, '2026-05-20', '2026-06-01 09:00+00', '2026-05-20'),
  ('d2000000-0000-4000-8000-000000000003', 'Orphaned task', 'd1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000053', NULL, 'in_progress', 25, '2026-05-20', '2026-06-01 09:00+00', '2026-05-20');

SELECT public.run_escalations('2026-06-03 10:00+00');
SELECT tests.check('day 2: the owner is told to update their manager by name',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000051'
            AND title = 'No update for 2 days: Managed task'
            AND body = 'Post a quick update so Lead One knows where it stands.'));
SELECT tests.check('day 2: with no usable manager, the owner hears "your lead"',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000053'
            AND body = 'Post a quick update so your lead knows where it stands.'));

SELECT public.run_escalations('2026-06-05 10:00+00');
SELECT tests.check('day 4: the owner''s manager is told, as their manager',
  EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000011'
            AND title = 'Gone quiet (4 days): Managed task' AND body = 'Staff One reports to you. Worth a check-in.'));
SELECT tests.check('day 4: other leads are not told about a managed task',
  NOT tests.told('a0000000-0000-4000-8000-000000000012', 'Managed task')
  AND NOT tests.told('a0000000-0000-4000-8000-0000000000c1', 'Managed task'));
SELECT tests.check('day 4: an executive manager is never escalated to; the leads are told instead',
  NOT tests.told('a0000000-0000-4000-8000-0000000000e0', 'Exec-led task')
  AND tests.told('a0000000-0000-4000-8000-000000000011', 'Exec-led task')
  AND tests.told('a0000000-0000-4000-8000-000000000012', 'Exec-led task'));
SELECT tests.check('day 4: a deactivated manager falls back to the active leads',
  NOT tests.told('a0000000-0000-4000-8000-000000000013', 'Orphaned task')
  AND tests.told('a0000000-0000-4000-8000-000000000011', 'Orphaned task')
  AND tests.told('a0000000-0000-4000-8000-000000000012', 'Orphaned task'));
SELECT tests.check('day 4: the skip-level manager is not told yet',
  NOT tests.told('a0000000-0000-4000-8000-0000000000ad', 'Managed task'));

SELECT public.run_escalations('2026-06-08 10:00+00');
SELECT tests.check('day 7: the PA and the manager''s manager are told',
  tests.told('a0000000-0000-4000-8000-0000000000aa', 'Managed task')
  AND tests.told('a0000000-0000-4000-8000-0000000000ad', 'Managed task'));
SELECT tests.check('the executive hears nothing through escalation at any level',
  NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-0000000000e0' AND type = 'escalation'));
SELECT tests.check('a lead in another organisation never hears about it',
  NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = 'a0000000-0000-4000-8000-0000000000f1'));

ROLLBACK;
