-- Two gaps left by "people in several companies":
--
--  * With no manager set, stalled, late and unaccepted work went to the leads
--    of the work's company only. It now goes to the leads of every company the
--    person works for (their home company plus the ones an admin added).
--  * Taking an extra company away left the person owning projects in it: they
--    kept the work but lost the standing to run it. Removal is now refused
--    until those projects have been handed to someone else.
--
-- Both functions are copied in full from their earlier migrations so that
-- applying this file is enough, whatever order it is replayed in.

BEGIN;

-- ── Escalation: fallback covers all the owner's companies ──────────────────
-- Same ladder as 20261209120000_reporting_lines.sql; only the level-2
-- no-manager branch changes.
CREATE OR REPLACE FUNCTION public.run_escalations(p_now TIMESTAMPTZ DEFAULT now(), p_record_only BOOLEAN DEFAULT false)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_sent JSONB;
BEGIN
  WITH open_tasks AS (
    SELECT t.id, t.title, t.assignee_id, t.created_by, t.stage, t.due_date, t.acknowledged_at,
           t.last_movement_at, t.created_at,
           COALESCE(p.company_id, t.company_id) AS company_id,
           COALESCE(private.project_org(t.project_id), private.company_org(t.company_id)) AS org_id,
           mgr.id  AS manager_id,
           mgr.name AS manager_name,
           skip.id AS skip_manager_id
      FROM public.tasks t
      LEFT JOIN public.projects p ON p.id = t.project_id
      JOIN public.users o ON o.id = t.assignee_id AND o.deactivated_at IS NULL AND NOT o.is_sample
      -- The executive is reached through the brief, so never counts here.
      LEFT JOIN public.users mgr ON mgr.id = o.manager_id
            AND mgr.deactivated_at IS NULL AND NOT mgr.is_sample AND mgr.role <> 'executive'
      LEFT JOIN public.users skip ON skip.id = mgr.manager_id
            AND skip.deactivated_at IS NULL AND NOT skip.is_sample AND skip.role <> 'executive'
     WHERE t.archived_at IS NULL AND t.stage <> 'completed'
  ),
  -- Which step each task has reached on each ladder today.
  due_steps AS (
    SELECT id, 'silent'::text AS rule,
           CASE WHEN p_now - last_movement_at >= interval '7 days' THEN 3
                WHEN p_now - last_movement_at >= interval '4 days' THEN 2
                WHEN p_now - last_movement_at >= interval '2 days' THEN 1 END AS level,
           floor(extract(epoch FROM p_now - last_movement_at) / 86400)::int AS days
      FROM open_tasks WHERE stage = 'in_progress' AND last_movement_at IS NOT NULL
    UNION ALL
    SELECT id, 'overdue',
           CASE WHEN p_now::date - due_date >= 3 THEN 2 WHEN p_now::date - due_date >= 1 THEN 1 END,
           p_now::date - due_date
      FROM open_tasks WHERE due_date IS NOT NULL
    UNION ALL
    SELECT id, 'unaccepted',
           CASE WHEN p_now - created_at >= interval '4 days' THEN 2 WHEN p_now - created_at >= interval '2 days' THEN 1 END,
           floor(extract(epoch FROM p_now - created_at) / 86400)::int
      FROM open_tasks WHERE acknowledged_at IS NULL
  ),
  -- Record each new step once; only the newly recorded ones are sent.
  fresh AS (
    INSERT INTO public.task_escalations (task_id, rule, level)
    SELECT id, rule, level FROM due_steps WHERE level IS NOT NULL
    ON CONFLICT DO NOTHING
    RETURNING task_id, rule, level
  ),
  recipients AS (
    -- Level 1: the owner.
    SELECT f.task_id, f.rule, f.level, o.assignee_id AS user_id FROM fresh f JOIN open_tasks o ON o.id = f.task_id WHERE f.level = 1
    UNION
    -- Level 2: the owner's manager...
    SELECT f.task_id, f.rule, f.level, o.manager_id FROM fresh f JOIN open_tasks o ON o.id = f.task_id
     WHERE f.level = 2 AND o.manager_id IS NOT NULL
    UNION
    -- ...or, with no active manager, the leads of every company the owner
    -- works for, not just the company the stalled task happens to sit in.
    SELECT f.task_id, f.rule, f.level, u.id FROM fresh f JOIN open_tasks o ON o.id = f.task_id
      JOIN public.users u ON u.role = 'lead' AND u.deactivated_at IS NULL AND NOT u.is_sample
                         AND private.works_for(o.assignee_id, u.company_id)
     WHERE f.level = 2 AND o.manager_id IS NULL
    UNION
    -- Level 2 also: whoever assigned it.
    SELECT f.task_id, f.rule, f.level, o.created_by FROM fresh f JOIN open_tasks o ON o.id = f.task_id
     WHERE f.level = 2 AND o.created_by IS NOT NULL
    UNION
    -- Level 3: the organisation's PAs (the brief shows it to the executive too)...
    SELECT f.task_id, f.rule, f.level, u.id FROM fresh f JOIN open_tasks o ON o.id = f.task_id
      JOIN public.users u ON u.organization_id = o.org_id AND u.role = 'pa' AND u.deactivated_at IS NULL AND NOT u.is_sample
     WHERE f.level = 3
    UNION
    -- ...and the manager's own manager.
    SELECT f.task_id, f.rule, f.level, o.skip_manager_id FROM fresh f JOIN open_tasks o ON o.id = f.task_id
     WHERE f.level = 3 AND o.skip_manager_id IS NOT NULL
  ),
  sent AS (
    INSERT INTO public.notifications (user_id, task_id, actor_id, type, title, body)
    SELECT r.user_id, r.task_id, NULL, 'escalation',
           CASE
             WHEN r.level = 1 AND r.rule = 'silent'     THEN 'No update for ' || s.days || ' days: ' || o.title
             WHEN r.level = 1 AND r.rule = 'overdue'    THEN 'Past its deadline: ' || o.title
             WHEN r.level = 1 AND r.rule = 'unaccepted' THEN 'Waiting for you to accept: ' || o.title
             WHEN r.rule = 'silent'     THEN 'Gone quiet (' || s.days || ' days): ' || o.title
             WHEN r.rule = 'overdue'    THEN s.days || ' days late: ' || o.title
             ELSE                            'Not accepted after ' || s.days || ' days: ' || o.title
           END,
           CASE
             WHEN r.level = 1 AND r.rule = 'unaccepted' THEN
               'Accept it, or tell ' || COALESCE(o.manager_name, 'your lead') || ' if it isn''t yours.'
             WHEN r.level = 1 THEN
               'Post a quick update so ' || COALESCE(o.manager_name, 'your lead') || ' knows where it stands.'
             WHEN r.user_id = o.manager_id THEN
               coalesce(own.name, 'Someone') || ' reports to you. Worth a check-in.'
             ELSE 'Owner: ' || coalesce(own.name, 'unassigned') || '. Worth a check-in.'
           END
      FROM recipients r
      JOIN open_tasks o ON o.id = r.task_id
      JOIN due_steps s ON s.id = r.task_id AND s.rule = r.rule
      LEFT JOIN public.users own ON own.id = o.assignee_id
      JOIN public.users target ON target.id = r.user_id AND target.deactivated_at IS NULL AND NOT target.is_sample
     -- Higher levels go to others, not back to the owner.
     WHERE (r.level = 1 OR r.user_id <> o.assignee_id) AND NOT p_record_only
    RETURNING 1
  )
  SELECT jsonb_build_object(
           'steps', (SELECT count(*) FROM fresh),
           'notifications', (SELECT count(*) FROM sent))
    INTO v_sent;
  RETURN v_sent;
END $$;
REVOKE ALL ON FUNCTION public.run_escalations(TIMESTAMPTZ, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_escalations(TIMESTAMPTZ, BOOLEAN) TO service_role;

-- ── Removing a company requires handing its projects over ─────────────────
-- Same as 20261215210000_people_in_several_companies.sql, with a check before
-- the delete. Only live projects the person still owns count: completed and
-- archived work does not strand anyone.
CREATE OR REPLACE FUNCTION public.set_user_companies(p_user UUID, p_companies UUID[])
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    UUID := auth.uid();
  v_org    UUID;
  v_target public.users%ROWTYPE;
  v_want   UUID[];
  v_added  TEXT[];
  v_gone   TEXT[];
  v_owned  TEXT[];
BEGIN
  SELECT organization_id INTO v_org FROM public.users
   WHERE id = v_uid AND role = 'admin' AND deactivated_at IS NULL;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Only an admin can choose which companies someone works for.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_target FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_target.organization_id IS DISTINCT FROM v_org THEN
    RAISE EXCEPTION 'Person not found.' USING ERRCODE = 'P0002';
  END IF;

  v_want := ARRAY(SELECT DISTINCT c FROM unnest(coalesce(p_companies, '{}')) c
                   WHERE c IS DISTINCT FROM v_target.company_id);
  IF cardinality(v_want) > 0 AND v_target.role NOT IN ('lead', 'employee') THEN
    RAISE EXCEPTION '% already sees every company, so there is nothing to add.', v_target.name USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_want) c WHERE private.company_org(c) IS DISTINCT FROM v_org) THEN
    RAISE EXCEPTION 'Those companies aren''t all in your organisation.' USING ERRCODE = '22023';
  END IF;

  v_gone := ARRAY(SELECT c.name FROM public.user_companies uc JOIN public.companies c ON c.id = uc.company_id
                   WHERE uc.user_id = p_user AND NOT (uc.company_id = ANY (v_want)) ORDER BY c.name);
  v_added := ARRAY(SELECT c.name FROM public.companies c
                    WHERE c.id = ANY (v_want)
                      AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = p_user AND uc.company_id = c.id)
                    ORDER BY c.name);

  IF EXISTS (
      SELECT 1 FROM public.projects p
       JOIN public.user_companies uc ON uc.user_id = p_user AND uc.company_id = p.company_id
      WHERE p.engineer_id = p_user
        AND p.status <> 'completed'
        AND p.archived_at IS NULL
        AND NOT (p.company_id = ANY (v_want))
  ) THEN
    SELECT array_agg(c.name || ': ' || p.name ORDER BY c.name, p.name)
      INTO v_owned
      FROM public.projects p
      JOIN public.companies c ON c.id = p.company_id
      JOIN public.user_companies uc ON uc.user_id = p_user AND uc.company_id = p.company_id
     WHERE p.engineer_id = p_user
       AND p.status <> 'completed'
       AND p.archived_at IS NULL
       AND NOT (p.company_id = ANY (v_want));
    RAISE EXCEPTION 'Hand over % before removing % from %.',
                    array_to_string(v_owned, ', '), v_target.name,
                    array_to_string(v_gone, ', ')
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.user_companies WHERE user_id = p_user AND NOT (company_id = ANY (v_want));
  INSERT INTO public.user_companies (user_id, company_id, added_by)
  SELECT p_user, c, v_uid FROM unnest(v_want) c
  ON CONFLICT (user_id, company_id) DO NOTHING;

  IF cardinality(v_added) + cardinality(v_gone) > 0 THEN
    INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, summary, changes, user_id, organization_id, source, auto)
    VALUES ('user', p_user, v_target.name, 'updated',
            left(concat_ws('; ',
              CASE WHEN cardinality(v_added) > 0 THEN 'Now also works for ' || array_to_string(v_added, ', ') END,
              CASE WHEN cardinality(v_gone) > 0 THEN 'No longer works for ' || array_to_string(v_gone, ', ') END), 1000),
            jsonb_build_object('companies', jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_gone))),
            v_uid, v_org, 'app', false);
  END IF;
  RETURN cardinality(v_added) + cardinality(v_gone);
END;
$$;
REVOKE ALL ON FUNCTION public.set_user_companies(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_companies(UUID, UUID[]) TO authenticated;

COMMIT;
