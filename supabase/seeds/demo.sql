-- Demo organisation for showing Commit: "Tema Demo Holdings", two companies,
-- eleven people (five with logins, one per role), six projects with owners
-- and itemised costs (one running over budget), and work in
-- every state the app cares about: overdue, due today, blocked, not accepted,
-- waiting on another task, finished with proof and waiting for sign-off.
-- Dates are relative to today, so the demo always looks current.
--
-- The five logins must exist in Supabase Auth first (Admin API, email
-- confirmed). Pass their ids:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
--     -v admin_id=… -v exec_id=… -v pa_id=… -v lead_id=… -v staff_id=… \
--     -f supabase/seeds/demo.sql
--
-- Emails: admin@, executive@, pa@, lead@, staff@demo.commit.test
-- (.test never receives mail). Run it on an EMPTY database: it doesn't remove
-- anything first.

\set ON_ERROR_STOP on
BEGIN;

-- ── Organisation, first company and the admin, through sign-up itself ──────
SELECT set_config('request.jwt.claims',
  json_build_object('sub', :'admin_id', 'role', 'authenticated', 'email', 'admin@demo.commit.test')::text, true);
SELECT public.create_organization('Tema Demo Holdings', 'Tema Marine Services', 'Efua Mensah', false);
-- The rest is loaded as the system, so it isn't attributed to one person.
SELECT set_config('request.jwt.claims', '', true);

SELECT organization_id AS org, company_id AS marine FROM public.users WHERE id = :'admin_id' \gset
UPDATE public.organizations SET timezone = 'Africa/Accra', executive_title = 'Managing Director' WHERE id = :'org';
UPDATE public.companies SET brand_primary = '#0E7490', brand_secondary = '#0B5D73', brand_accent = '#CFE3EA',
       description = 'Offshore supply vessels, crew logistics and port services.' WHERE id = :'marine';

INSERT INTO public.companies (id, name, organization_id, description, brand_primary, brand_secondary, brand_accent)
VALUES ('d0000000-0000-4000-8000-0000000000c2', 'Tema Energy Logistics', :'org',
        'Fuel, LPG and heavy equipment logistics for power and industry.', '#B45309', '#904207', '#F0DFCE');
\set energy 'd0000000-0000-4000-8000-0000000000c2'

-- ── People ────────────────────────────────────────────────────────────────
-- Logins (ids from Auth) …
INSERT INTO public.users (id, email, name, role, company_id, phone) VALUES
  (:'exec_id',  'executive@demo.commit.test', 'Kwame Boateng', 'executive', :'marine', '+233 20 000 0101'),
  (:'pa_id',    'pa@demo.commit.test',        'Abena Owusu',   'pa',        :'marine', '+233 20 000 0102'),
  (:'lead_id',  'lead@demo.commit.test',      'Kojo Asante',   'lead',      :'marine', '+233 20 000 0103'),
  (:'staff_id', 'staff@demo.commit.test',     'Akosua Darko',  'employee',  :'marine', '+233 20 000 0104');
-- … and teammates without a login.
INSERT INTO public.users (id, email, name, role, company_id) VALUES
  ('d0000000-0000-4000-8000-0000000000a1', 'yaw.ofori@demo.commit.test',     'Yaw Ofori',      'lead',     :'energy'),
  ('d0000000-0000-4000-8000-0000000000a2', 'esi.quaye@demo.commit.test',     'Esi Quaye',      'employee', :'marine'),
  ('d0000000-0000-4000-8000-0000000000a3', 'nii.lamptey@demo.commit.test',   'Nii Lamptey',    'employee', :'marine'),
  ('d0000000-0000-4000-8000-0000000000a4', 'adwoa.sarpong@demo.commit.test', 'Adwoa Sarpong',  'employee', :'energy'),
  ('d0000000-0000-4000-8000-0000000000a5', 'kofi.agyeman@demo.commit.test',  'Kofi Agyeman',   'employee', :'energy'),
  ('d0000000-0000-4000-8000-0000000000a6', 'selorm.kpodo@demo.commit.test',  'Selorm Kpodo',   'employee', :'energy');
\set yaw    'd0000000-0000-4000-8000-0000000000a1'
\set esi    'd0000000-0000-4000-8000-0000000000a2'
\set nii    'd0000000-0000-4000-8000-0000000000a3'
\set adwoa  'd0000000-0000-4000-8000-0000000000a4'
\set kofi   'd0000000-0000-4000-8000-0000000000a5'
\set selorm 'd0000000-0000-4000-8000-0000000000a6'

-- Reporting lines.
UPDATE public.users SET manager_id = :'lead_id' WHERE id IN (:'staff_id', :'esi', :'nii');
UPDATE public.users SET manager_id = :'yaw'     WHERE id IN (:'adwoa', :'kofi', :'selorm');
UPDATE public.users SET manager_id = :'exec_id' WHERE id IN (:'lead_id', :'yaw', :'pa_id');

-- ── Projects ──────────────────────────────────────────────────────────────
INSERT INTO public.projects (id, name, description, company_id, status, service_type, client, contract_value, actual_cost, budget,
                             start_date, expected_handover, progress_percent, created_by, engineer_id, created_at) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'Jubilee Field Supply Vessel Charter',
   'Two platform supply vessels on 12-month charter: crewing, certification and monthly reporting to the operator.',
   :'marine', 'active', 'logistics', 'Offshore operator (demo)', 4200000, 0, 4000000,
   current_date - 120, current_date + 240, 45, :'lead_id', :'lead_id', now() - interval '120 days'),
  ('d1000000-0000-4000-8000-000000000002', 'OCTP Crew Change Logistics',
   'Fortnightly crew changes for the OCTP field: flights, helicopter slots, medicals and PPE.',
   :'marine', 'active', 'manpower', 'Offshore operator (demo)', 1350000, 0, 1300000,
   current_date - 75, current_date + 105, 55, :'lead_id', :'staff_id', now() - interval '75 days'),
  ('d1000000-0000-4000-8000-000000000003', 'Takoradi Port Warehouse Fit-out',
   'Racking, fire suppression and a bonded area for the Takoradi base.',
   :'marine', 'scheduled', 'construction', 'Internal', 780000, 0, 800000,
   current_date + 14, current_date + 120, 0, :'lead_id', :'lead_id', now() - interval '10 days'),
  ('d1000000-0000-4000-8000-000000000004', 'Tema LPG Depot Maintenance',
   'Quarterly shutdown maintenance: valves, pumps and safety certification.',
   :'energy', 'active', 'energy', 'LPG depot (demo)', 950000, 0, 900000,
   current_date - 40, current_date + 20, 60, :'yaw', :'yaw', now() - interval '40 days'),
  ('d1000000-0000-4000-8000-000000000005', 'Northern Grid Transformer Delivery',
   'Heavy-haul of six 40 MVA transformers from Tema to Tamale and Bolgatanga substations.',
   :'energy', 'active', 'logistics', 'Grid company (demo)', 2600000, 0, 2500000,
   current_date - 30, current_date + 60, 30, :'yaw', :'kofi', now() - interval '30 days'),
  ('d1000000-0000-4000-8000-000000000006', 'Western Region Fuel Supply Tender',
   'Bid for a 3-year diesel and HFO supply contract to two thermal plants.',
   :'energy', 'bidding', 'energy', 'Thermal plants (demo)', 18000000, 0, NULL,
   current_date - 12, current_date + 30, 20, :'yaw', :'yaw', now() - interval '12 days');

-- ── Costs ─────────────────────────────────────────────────────────────────
-- Spent entries add up to each project's actual cost. The transformer job's
-- second convoy is committed and takes it over budget.
INSERT INTO public.project_costs (project_id, title, category, amount, status, incurred_on, supplier, reference, created_by) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'PSV charter hire, months 1–4',  'subcontractor', 1200000, 'spent',     current_date - 30,  'Vessel owner (demo)',   'INV-2291', :'lead_id'),
  ('d1000000-0000-4000-8000-000000000001', 'Crew wages, months 1–4',        'labour',         300000, 'spent',     current_date - 28,  NULL,                    NULL,       :'lead_id'),
  ('d1000000-0000-4000-8000-000000000001', 'Marine gas oil',                'transport',      150000, 'spent',     current_date - 14,  'Fuel supplier (demo)',  'INV-8810', :'lead_id'),
  ('d1000000-0000-4000-8000-000000000001', 'Vessel 2 dry-dock certification','equipment',     180000, 'committed', current_date - 5,   'Shipyard (demo)',       'PO-1043',  :'lead_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Charter flights, rotations 1–5','transport',      280000, 'spent',     current_date - 20,  'Airline (demo)',        'INV-5512', :'staff_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Helicopter slots',              'subcontractor',  210000, 'spent',     current_date - 18,  'Heli operator (demo)',  'INV-0937', :'staff_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Offshore medicals',             'other',           70000, 'spent',     current_date - 40,  'Clinic (demo)',         NULL,       :'staff_id'),
  ('d1000000-0000-4000-8000-000000000002', 'PPE issue',                     'materials',       50000, 'spent',     current_date - 60,  NULL,                    NULL,       :'staff_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Flights, rotation 6',           'transport',       95000, 'committed', current_date - 2,   'Airline (demo)',        'PO-1051',  :'staff_id'),
  ('d1000000-0000-4000-8000-000000000004', 'Valve kits',                    'materials',      180000, 'spent',     current_date - 35,  'Valve supplier (demo)', 'INV-3320', :'yaw'),
  ('d1000000-0000-4000-8000-000000000004', 'Shutdown contractor crew',      'labour',         160000, 'spent',     current_date - 21,  NULL,                    NULL,       :'yaw'),
  ('d1000000-0000-4000-8000-000000000004', 'Crane hire, 4 days',            'equipment',       50000, 'spent',     current_date - 19,  'Crane hire (demo)',     'INV-7781', :'yaw'),
  ('d1000000-0000-4000-8000-000000000004', 'Safety certification',          'permits',         30000, 'spent',     current_date - 10,  NULL,                    NULL,       :'yaw'),
  ('d1000000-0000-4000-8000-000000000004', 'Replacement pumps',             'materials',      120000, 'committed', current_date - 3,   'Pump supplier (demo)',  'PO-1049',  :'yaw'),
  ('d1000000-0000-4000-8000-000000000005', 'Heavy-haul trucks, convoy 1',   'equipment',      600000, 'spent',     current_date - 25,  'Haulier (demo)',        'INV-6604', :'kofi'),
  ('d1000000-0000-4000-8000-000000000005', 'Police escort and road permits','permits',        120000, 'spent',     current_date - 27,  NULL,                    NULL,       :'kofi'),
  ('d1000000-0000-4000-8000-000000000005', 'Route and bridge survey',       'subcontractor',   80000, 'spent',     current_date - 29,  'Surveyor (demo)',       'INV-1180', :'kofi'),
  ('d1000000-0000-4000-8000-000000000005', 'Diesel, convoy 1',              'transport',      100000, 'spent',     current_date - 22,  NULL,                    NULL,       :'kofi'),
  ('d1000000-0000-4000-8000-000000000005', 'Heavy-haul trucks, convoy 2',   'equipment',     1750000, 'committed', current_date - 4,   'Haulier (demo)',        'PO-1052',  :'kofi');

INSERT INTO public.milestones (project_id, name, description, start_date, due_date, status, progress_percent, completed_date, created_by) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'Vessel 1 on hire',          'First PSV accepted by the operator.',   current_date - 120, current_date - 90, 'completed', 100, current_date - 92, :'lead_id'),
  ('d1000000-0000-4000-8000-000000000001', 'Vessel 2 on hire',          'Second PSV after dry-dock.',           current_date - 60,  current_date + 10, 'in_progress', 70, NULL, :'lead_id'),
  ('d1000000-0000-4000-8000-000000000001', 'Mid-charter review',        'Performance review with the operator.', current_date + 60, current_date + 75, 'pending', 0, NULL, :'lead_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Q1 rotation plan signed',   NULL, current_date - 75, current_date - 50, 'completed', 100, current_date - 52, :'lead_id'),
  ('d1000000-0000-4000-8000-000000000002', 'Medicals renewed for all crew', NULL, current_date - 20, current_date - 2, 'overdue', 80, NULL, :'lead_id'),
  ('d1000000-0000-4000-8000-000000000004', 'Shutdown complete',         NULL, current_date - 10, current_date + 5, 'in_progress', 60, NULL, :'yaw'),
  ('d1000000-0000-4000-8000-000000000005', 'First two units delivered', NULL, current_date - 30, current_date + 7, 'in_progress', 50, NULL, :'yaw'),
  ('d1000000-0000-4000-8000-000000000006', 'Bid submitted',             NULL, current_date - 12, current_date + 9, 'in_progress', 25, NULL, :'yaw');

-- ── Tasks ─────────────────────────────────────────────────────────────────
-- (id, title, description, project, company, owner, stage, priority, urgent, due, progress,
--  started, completed, accepted, next update, blocked by, blocker, created by, created)
CREATE TEMP TABLE demo_tasks (
  n INT, title TEXT, description TEXT, project UUID, company UUID, owner UUID, stage TEXT, priority TEXT,
  urgent BOOLEAN, due INT, progress INT, started INT, completed INT, accepted BOOLEAN, next_update INT,
  blocked_by UUID, blocker TEXT, creator UUID, created INT, repeat TEXT
);
INSERT INTO demo_tasks VALUES
  -- Jubilee charter (Marine, lead Kojo)
  (1,  'Renew PSV class certificate before expiry', 'Class society survey for Vessel 1; certificate expires end of month.', 'd1000000-0000-4000-8000-000000000001', :'marine', :'staff_id', 'in_progress', 'critical', true,  -2, 60, -12, NULL, true,  -1, NULL, NULL, :'lead_id', -20, NULL),
  (2,  'Submit monthly vessel performance report',   'Fuel, uptime and incidents for the operator.',                     'd1000000-0000-4000-8000-000000000001', :'marine', :'esi',      'completed',   'high',     false, -3, 100, -8, -4, true, NULL, NULL, NULL, :'lead_id', -12, 'monthly'),
  (3,  'Book dry-dock slot for Vessel 2',             'Confirm the slot and the tow plan.',                               'd1000000-0000-4000-8000-000000000001', :'marine', :'nii',      'blockers',    'high',     true,   3, 40, -9, NULL, true,  -2, :'lead_id', 'Waiting on the yard''s quote approval from finance.', :'lead_id', -15, NULL),
  (4,  'Crew Vessel 2 with certified ABs',            'Six able seamen with valid STCW certificates.',                    'd1000000-0000-4000-8000-000000000001', :'marine', :'staff_id', 'yet_to_start','medium',   false, 12, 0, NULL, NULL, false, NULL, NULL, NULL, :'lead_id', -1, NULL),
  (5,  'Bunkering schedule for next quarter',          NULL,                                                                'd1000000-0000-4000-8000-000000000001', :'marine', :'esi',      'in_progress', 'medium',   false,  9, 25, -3, NULL, true,   4, NULL, NULL, :'lead_id', -6, NULL),
  (6,  'Deliver signed hire certificate for Vessel 1', NULL,                                                               'd1000000-0000-4000-8000-000000000001', :'marine', :'nii',      'completed',   'high',     false, -1, 100, -6, 0, true, NULL, NULL, NULL, :'lead_id', -9, NULL),
  -- OCTP crew change (Marine)
  (7,  'Renew offshore medicals for rotation B',      '14 crew members; two clinics booked.',                             'd1000000-0000-4000-8000-000000000002', :'marine', :'esi',      'in_progress', 'critical', true,  -4, 70, -18, NULL, true, -3, NULL, NULL, :'lead_id', -25, NULL),
  (8,  'Confirm helicopter slots for 22nd',           NULL,                                                                'd1000000-0000-4000-8000-000000000002', :'marine', :'staff_id', 'in_progress', 'high',     false,  0, 50, -4, NULL, true,  0, NULL, NULL, :'lead_id', -7, NULL),
  (9,  'Issue PPE to new crew members',               'Coveralls, boots and lifejackets for 8 new hires.',               'd1000000-0000-4000-8000-000000000002', :'marine', :'nii',      'completed',   'medium',   false, -2, 100, -10, -1, true, NULL, NULL, NULL, :'lead_id', -14, NULL),
  (10, 'Update crew rotation spreadsheet',            NULL,                                                                'd1000000-0000-4000-8000-000000000002', :'marine', :'staff_id', 'completed',   'low',      false, -6, 100, -9, -6, true, NULL, NULL, NULL, :'lead_id', -12, 'weekly'),
  (11, 'Negotiate group fares with the airline',      NULL,                                                                'd1000000-0000-4000-8000-000000000002', :'marine', :'lead_id',  'talking_stage','low',     false, 20, 0, NULL, NULL, true, NULL, NULL, NULL, :'lead_id', -3, NULL),
  -- Takoradi fit-out (Marine)
  (12, 'Get three racking quotes',                    NULL,                                                                'd1000000-0000-4000-8000-000000000003', :'marine', :'nii',      'yet_to_start','medium',   false, 10, 0, NULL, NULL, true, NULL, NULL, NULL, :'lead_id', -4, NULL),
  (13, 'Fire suppression design sign-off',            'Needs the fire service''s approval before work starts.',           'd1000000-0000-4000-8000-000000000003', :'marine', :'lead_id',  'yet_to_start','high',     false, 18, 0, NULL, NULL, true, NULL, NULL, NULL, :'lead_id', -4, NULL),
  -- LPG depot (Energy, lead Yaw)
  (14, 'Replace relief valves on tank 3',             NULL,                                                                'd1000000-0000-4000-8000-000000000004', :'energy', :'kofi',     'in_progress', 'critical', true,   1, 75, -8, NULL, true,  1, NULL, NULL, :'yaw', -12, NULL),
  (15, 'Pump overhaul, bay 2',                         NULL,                                                               'd1000000-0000-4000-8000-000000000004', :'energy', :'selorm',   'blockers',    'high',     false, -1, 30, -10, NULL, true, -2, :'yaw', 'Seal kit stuck in customs at Tema port.', :'yaw', -14, NULL),
  (16, 'Safety certification walk-down',              NULL,                                                                'd1000000-0000-4000-8000-000000000004', :'energy', :'adwoa',    'completed',   'high',     false, -2, 100, -6, -1, true, NULL, NULL, NULL, :'yaw', -10, NULL),
  (17, 'Shutdown permit to work',                      NULL,                                                               'd1000000-0000-4000-8000-000000000004', :'energy', :'adwoa',    'completed',   'medium',   false, -15, 100, -20, -16, true, NULL, NULL, NULL, :'yaw', -22, NULL),
  -- Transformers (Energy)
  (18, 'Route survey Tema to Tamale',                  'Bridges, low cables and police escort points.',                   'd1000000-0000-4000-8000-000000000005', :'energy', :'kofi',     'completed',   'high',     false, -12, 100, -25, -13, true, NULL, NULL, NULL, :'yaw', -28, NULL),
  (19, 'Police escort permits for convoy 2',          NULL,                                                                'd1000000-0000-4000-8000-000000000005', :'energy', :'adwoa',    'in_progress', 'high',     false,  2, 40, -5, NULL, true, -1, NULL, NULL, :'yaw', -8, NULL),
  (20, 'Deliver units 1 and 2 to Tamale substation',   NULL,                                                               'd1000000-0000-4000-8000-000000000005', :'energy', :'kofi',     'yet_to_start','critical', false,  7, 0, NULL, NULL, false, NULL, NULL, NULL, :'yaw', -2, NULL),
  (21, 'Crane hire for offloading at Bolgatanga',      NULL,                                                               'd1000000-0000-4000-8000-000000000005', :'energy', :'selorm',   'in_progress', 'medium',   false,  5, 25, -3, NULL, true,  2, NULL, NULL, :'yaw', -6, NULL),
  -- Tender (Energy)
  (22, 'Prepare technical proposal',                   NULL,                                                               'd1000000-0000-4000-8000-000000000006', :'energy', :'yaw',      'in_progress', 'high',     false,  6, 35, -10, NULL, true,  3, NULL, NULL, :'yaw', -12, NULL),
  (23, 'Bank guarantee for bid bond',                  'Bid bond of 2% from the bank.',                                   'd1000000-0000-4000-8000-000000000006', :'energy', :'adwoa',    'blockers',    'critical', true,   4, 20, -7, NULL, true, -1, :'exec_id', 'Needs the Managing Director''s signature on the bank form.', :'yaw', -9, NULL),
  (24, 'Price schedule and fuel cost model',          NULL,                                                                'd1000000-0000-4000-8000-000000000006', :'energy', :'selorm',   'yet_to_start','high',     false,  8, 0, NULL, NULL, false, NULL, NULL, NULL, :'yaw', -1, NULL),
  -- No project: day-to-day work
  (25, 'Weekly HSE toolbox talk',                      'Monday morning safety briefing for the Tema yard.',               NULL, :'marine', :'staff_id', 'completed', 'medium', false, -3, 100, -3, -3, true, NULL, NULL, NULL, :'lead_id', -3, 'weekly'),
  (26, 'Prepare board pack for Thursday',              'Charter performance, cash position and the tender.',              NULL, :'marine', :'pa_id',    'in_progress', 'high', true, 1, 50, -2, NULL, true, 1, NULL, NULL, :'exec_id', -4, NULL),
  (27, 'Renew company vehicle insurance',               NULL,                                                              NULL, :'energy', :'adwoa',   'yet_to_start', 'low', false, 14, 0, NULL, NULL, true, NULL, NULL, NULL, :'yaw', -2, NULL);

INSERT INTO public.tasks (id, title, description, project_id, company_id, assignee_id, stage, priority, is_urgent, due_date,
                          progress_percent, started_at, completed_at, acknowledged_at, acknowledged_by, next_update_due,
                          last_movement_at, blocked_by, blocker_description, created_by, created_at, repeat)
SELECT ('d2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, title, description, project, company, owner, stage, priority, urgent,
       current_date + due, progress,
       CASE WHEN started IS NOT NULL THEN now() + started * interval '1 day' END,
       CASE WHEN completed IS NOT NULL THEN now() + completed * interval '1 day' END,
       CASE WHEN accepted THEN now() + (created + 1) * interval '1 day' END,
       CASE WHEN accepted THEN owner END,
       CASE WHEN next_update IS NOT NULL THEN (current_date + next_update) + time '17:00' END,
       now() + coalesce(completed, started, created) * interval '1 day',
       blocked_by, blocker, creator, now() + created * interval '1 day', repeat
  FROM demo_tasks;

INSERT INTO public.task_assignees (task_id, user_id)
SELECT ('d2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, owner FROM demo_tasks;

-- Waits on: the convoy can't leave before its permits; the bid needs its guarantee.
INSERT INTO public.task_dependencies (task_id, depends_on, created_by) VALUES
  ('d2000000-0000-4000-8000-000000000020', 'd2000000-0000-4000-8000-000000000019', :'yaw'),
  ('d2000000-0000-4000-8000-000000000022', 'd2000000-0000-4000-8000-000000000023', :'yaw');

-- Checklists.
INSERT INTO public.subtasks (task_id, title, is_completed, completed_date) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Book the class surveyor',          true,  current_date - 8),
  ('d2000000-0000-4000-8000-000000000001', 'Hull and machinery inspection',    true,  current_date - 4),
  ('d2000000-0000-4000-8000-000000000001', 'Close out surveyor findings',      false, NULL),
  ('d2000000-0000-4000-8000-000000000001', 'Receive the renewed certificate',  false, NULL),
  ('d2000000-0000-4000-8000-000000000007', 'Book clinic A (8 crew)',           true,  current_date - 12),
  ('d2000000-0000-4000-8000-000000000007', 'Book clinic B (6 crew)',           true,  current_date - 10),
  ('d2000000-0000-4000-8000-000000000007', 'Collect all 14 fitness certificates', false, NULL),
  ('d2000000-0000-4000-8000-000000000016', 'Walk-down with the safety officer', true, current_date - 2),
  ('d2000000-0000-4000-8000-000000000016', 'Close all punch-list items',        true, current_date - 1),
  ('d2000000-0000-4000-8000-000000000009', 'Collect sizes',                     true, current_date - 5),
  ('d2000000-0000-4000-8000-000000000009', 'Hand out and get signatures',       true, current_date - 1);

-- ── Updates, proof and comments ───────────────────────────────────────────
INSERT INTO public.task_comments (task_id, user_id, comment, kind, from_stage, to_stage, progress_percent, evidence, created_at) VALUES
  -- Finished work with proof (links, so the demo has no files to store)
  ('d2000000-0000-4000-8000-000000000002', :'esi',      'Report sent to the operator. Uptime 98.6%, no incidents. PDF attached.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/vessel-report.pdf","name":"Vessel performance report (demo)"}]', now() - interval '4 days'),
  ('d2000000-0000-4000-8000-000000000006', :'nii',      'Hire certificate signed by the operator''s marine rep this morning.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/hire-certificate.pdf","name":"Signed hire certificate (demo)"}]', now() - interval '3 hours'),
  ('d2000000-0000-4000-8000-000000000009', :'nii',      'All 8 new crew have their PPE. Signed issue sheet attached.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/ppe-issue-sheet.pdf","name":"PPE issue sheet (demo)"}]', now() - interval '1 day'),
  ('d2000000-0000-4000-8000-000000000010', :'staff_id', 'Rotation sheet updated for the next 6 weeks.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/rotation.xlsx","name":"Crew rotation (demo)"}]', now() - interval '6 days'),
  ('d2000000-0000-4000-8000-000000000016', :'adwoa',    'Walk-down done with the depot safety officer; punch list closed.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/walkdown-checklist.pdf","name":"Signed walk-down checklist (demo)"}]', now() - interval '1 day'),
  ('d2000000-0000-4000-8000-000000000017', :'adwoa',    'Permit issued and posted at the gate.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/permit.pdf","name":"Permit to work (demo)"}]', now() - interval '16 days'),
  ('d2000000-0000-4000-8000-000000000018', :'kofi',     'Route surveyed. Two low cables at Kintampo need ECG to lift them.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/route-survey.pdf","name":"Route survey (demo)"}]', now() - interval '13 days'),
  ('d2000000-0000-4000-8000-000000000025', :'staff_id', 'Toolbox talk done: working at height. 23 attended.', 'status_update', 'in_progress', 'completed', 100,
     '[{"kind":"link","url":"https://example.com/demo/attendance.jpg","name":"Attendance sheet photo (demo)"}]', now() - interval '3 days'),
  -- Progress and blockers
  ('d2000000-0000-4000-8000-000000000001', :'staff_id', 'Surveyor found two minor items on the hull. Fixing this week.', 'status_update', 'yet_to_start', 'in_progress', 60, '[]', now() - interval '3 days'),
  ('d2000000-0000-4000-8000-000000000003', :'nii',      'Yard quote is in, but finance hasn''t approved it. Slot is held until Friday.', 'status_update', 'in_progress', 'blockers', 40, '[]', now() - interval '2 days'),
  ('d2000000-0000-4000-8000-000000000007', :'esi',      '11 of 14 certificates in. Three crew are booked for Thursday.', 'status_update', 'in_progress', 'in_progress', 70, '[]', now() - interval '2 days'),
  ('d2000000-0000-4000-8000-000000000015', :'selorm',   'Seal kit held at customs. Clearing agent says 3 more days.', 'status_update', 'in_progress', 'blockers', 30, '[]', now() - interval '1 day'),
  ('d2000000-0000-4000-8000-000000000023', :'adwoa',    'Bank needs the MD''s signature on the guarantee form before they issue it.', 'status_update', 'in_progress', 'blockers', 20, '[]', now() - interval '1 day'),
  ('d2000000-0000-4000-8000-000000000014', :'kofi',     'Two of three valves replaced. Last one tomorrow.', 'status_update', 'in_progress', 'in_progress', 75, '[]', now() - interval '5 hours'),
  -- Conversation
  ('d2000000-0000-4000-8000-000000000001', :'lead_id',  'Certificate expired two days ago. We can''t sail Vessel 1 without it. Please give me an update by noon.', 'comment', NULL, NULL, NULL, '[]', now() - interval '6 hours'),
  ('d2000000-0000-4000-8000-000000000023', :'exec_id',  'I''ll sign it first thing tomorrow. Ask the bank to have it ready.', 'nudge', NULL, NULL, NULL, '[]', now() - interval '20 hours'),
  ('d2000000-0000-4000-8000-000000000026', :'exec_id',  'Please put the tender first in the pack.', 'comment', NULL, NULL, NULL, '[]', now() - interval '1 day');

-- ── Sign-off requests ─────────────────────────────────────────────────────
INSERT INTO public.approvals (project_id, requester_id, lead_id, type, title, content, entity_type, entity_id, status, comments, approved_by, created_at) VALUES
  ('d1000000-0000-4000-8000-000000000001', :'nii',   :'lead_id', 'task_completion', 'Deliver signed hire certificate for Vessel 1',
   'Done. The signed certificate is attached. Please accept.', 'task', 'd2000000-0000-4000-8000-000000000006', 'pending', NULL, NULL, now() - interval '3 hours'),
  ('d1000000-0000-4000-8000-000000000002', :'nii',   :'lead_id', 'task_completion', 'Issue PPE to new crew members',
   'All PPE issued; signed sheet attached.', 'task', 'd2000000-0000-4000-8000-000000000009', 'pending', NULL, NULL, now() - interval '1 day'),
  ('d1000000-0000-4000-8000-000000000004', :'adwoa', :'yaw',     'task_completion', 'Safety certification walk-down',
   'Walk-down finished with the safety officer.', 'task', 'd2000000-0000-4000-8000-000000000016', 'pending', NULL, NULL, now() - interval '1 day'),
  ('d1000000-0000-4000-8000-000000000001', :'esi',   :'lead_id', 'task_completion', 'Submit monthly vessel performance report',
   'Report submitted to the operator.', 'task', 'd2000000-0000-4000-8000-000000000002', 'approved', 'Approved. Good report.', :'lead_id', now() - interval '4 days'),
  ('d1000000-0000-4000-8000-000000000005', :'kofi',  :'yaw',     'task_completion', 'Route survey Tema to Tamale',
   'Survey complete.', 'task', 'd2000000-0000-4000-8000-000000000018', 'approved', 'Approved. Raise the Kintampo cables with ECG this week.', :'yaw', now() - interval '13 days');

COMMIT;

-- What was loaded.
SELECT (SELECT count(*) FROM public.companies WHERE organization_id = :'org') AS companies,
       (SELECT count(*) FROM public.users     WHERE organization_id = :'org') AS people,
       (SELECT count(*) FROM public.projects p JOIN public.companies c ON c.id = p.company_id WHERE c.organization_id = :'org') AS projects,
       (SELECT count(*) FROM public.tasks WHERE company_id IN (SELECT id FROM public.companies WHERE organization_id = :'org')) AS tasks,
       (SELECT count(*) FROM public.approvals WHERE status = 'pending') AS approvals_waiting;
