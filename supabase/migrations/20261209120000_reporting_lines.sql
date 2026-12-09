-- Reporting lines: who each person answers to.
--
-- Until now supervision ran on role and company alone, so a task that went
-- quiet escalated to every lead in the company. users.manager_id names one
-- person instead, and the escalation ladder uses it:
--
--   level 2  the owner's manager (and whoever assigned the task);
--            the company's leads only when the owner has no active manager
--   level 3  the organisation's PAs, plus the manager's own manager
--
-- The executive can be someone's manager but is never sent escalations:
-- they see the same signals in the morning brief, which is their channel.
--
-- Who may set it:
--   admin   anyone in their organisation
--   lead    staff (role 'employee') in their own company, to a manager in
--           that same company
-- A manager must be an active lead, admin or executive in the same
-- organisation, never the person themselves, and never someone who already
-- reports to them (no loops).
--
-- The users update policy lets people edit their own row, so manager_id is
-- guarded by a trigger: it changes only through set_manager() or
-- accept_invite(). The Baserow sync and migrations (no auth.uid()) are exempt.

BEGIN;

-- ── Columns ────────────────────────────────────────────────────────────────
-- ON UPDATE CASCADE because accept_invite repoints an imported profile's id
-- onto the new login (see 20261106090000_users_fks_follow_invite_repoint.sql).
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS manager_id UUID
    REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_manager_not_self;
ALTER TABLE public.users
  ADD CONSTRAINT users_manager_not_self CHECK (manager_id IS DISTINCT FROM id);
CREATE INDEX IF NOT EXISTS idx_users_manager_id ON public.users(manager_id)
  WHERE manager_id IS NOT NULL;
COMMENT ON COLUMN public.users.manager_id IS
  'Who this person reports to. Their quiet, late or unaccepted tasks escalate to this person before the company''s leads. Change through set_manager().';

ALTER TABLE public.pending_invites
  ADD COLUMN IF NOT EXISTS manager_id UUID
    REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pending_invites_manager_id ON public.pending_invites(manager_id)
  WHERE manager_id IS NOT NULL;
COMMENT ON COLUMN public.pending_invites.manager_id IS
  'Optional. Copied onto the person''s profile when they accept.';

-- ── The one rule set, shared by every path that sets a manager ─────────────
-- Returns NULL when p_manager may manage p_user, otherwise the reason.
-- p_user may be NULL (an invite for someone without a profile yet).
CREATE OR REPLACE FUNCTION private.manager_problem(p_user UUID, p_manager UUID, p_org UUID)
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_mgr public.users%ROWTYPE;
BEGIN
  IF p_manager IS NULL THEN RETURN NULL; END IF;
  IF p_manager = p_user THEN RETURN 'someone cannot be their own manager'; END IF;

  SELECT * INTO v_mgr FROM public.users WHERE id = p_manager;
  IF NOT FOUND OR v_mgr.organization_id IS DISTINCT FROM p_org THEN
    RETURN 'manager not found';
  END IF;
  IF v_mgr.deactivated_at IS NOT NULL THEN
    RETURN 'that manager has been deactivated';
  END IF;
  IF v_mgr.role NOT IN ('lead', 'admin', 'executive') THEN
    RETURN 'a manager must be a lead, an admin or the executive';
  END IF;

  -- No loops: p_user must not already sit above p_manager. UNION (not ALL)
  -- stops the walk even if a loop somehow exists already.
  IF p_user IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain AS (
      SELECT id, manager_id FROM public.users WHERE id = p_manager
      UNION
      SELECT u.id, u.manager_id FROM public.users u JOIN chain c ON u.id = c.manager_id
    )
    SELECT 1 FROM chain WHERE id = p_user
  ) THEN
    RETURN 'that would make a reporting loop';
  END IF;

  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.manager_problem(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ── Setting a manager ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_manager(p_user UUID, p_manager UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me     public.users%ROWTYPE;
  v_target public.users%ROWTYPE;
  v_why    TEXT;
BEGIN
  SELECT * INTO v_me FROM public.users WHERE id = auth.uid() AND deactivated_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'not authenticated'; END IF;

  SELECT * INTO v_target FROM public.users WHERE id = p_user;
  IF NOT FOUND OR v_target.organization_id IS DISTINCT FROM v_me.organization_id THEN
    RAISE EXCEPTION 'person not found';
  END IF;

  IF NOT (v_me.role = 'admin'
          OR (v_me.role = 'lead' AND v_target.role = 'employee'
              AND v_target.company_id = v_me.company_id)) THEN
    RAISE EXCEPTION 'only an admin, or a lead for staff in their own company, can set a manager';
  END IF;

  IF p_manager IS NOT NULL AND v_me.role = 'lead'
     AND (SELECT company_id FROM public.users WHERE id = p_manager) IS DISTINCT FROM v_me.company_id THEN
    RAISE EXCEPTION 'a lead can only choose a manager from their own company';
  END IF;

  v_why := private.manager_problem(p_user, p_manager, v_target.organization_id);
  IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

  PERFORM set_config('app.setting_manager', 'on', true);
  UPDATE public.users SET manager_id = p_manager, updated_at = now() WHERE id = p_user;
  PERFORM set_config('app.setting_manager', '', true);
END $$;
REVOKE ALL ON FUNCTION public.set_manager(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_manager(UUID, UUID) TO authenticated;

-- Any other change to manager_id by a signed-in user is refused. set_config
-- is not reachable through the API, so only the functions above set the flag.
-- Clearing it because the manager's row was deleted (ON DELETE SET NULL) is
-- allowed.
CREATE OR REPLACE FUNCTION private.guard_manager_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NEW.manager_id IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.manager_id END)
     AND current_setting('app.setting_manager', true) IS DISTINCT FROM 'on'
     AND NOT (TG_OP = 'UPDATE' AND NEW.manager_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = OLD.manager_id)) THEN
    RAISE EXCEPTION 'change a manager through set_manager()'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.guard_manager_id() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_manager_id_trigger ON public.users;
CREATE TRIGGER guard_manager_id_trigger
  BEFORE INSERT OR UPDATE OF manager_id ON public.users
  FOR EACH ROW EXECUTE FUNCTION private.guard_manager_id();

-- An invite's manager follows the same rules, judged against the company the
-- invite is for. As with set_manager(), a lead may set one only for staff,
-- and only to a manager from their own company.
CREATE OR REPLACE FUNCTION private.check_invite_manager()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_why TEXT;
BEGIN
  IF NEW.manager_id IS NULL THEN RETURN NEW; END IF;
  v_why := private.manager_problem(NULL, NEW.manager_id, private.company_org(NEW.company_id));
  IF v_why IS NULL AND auth.uid() IS NOT NULL
     AND (SELECT role FROM public.users WHERE id = auth.uid()) = 'lead' THEN
    IF NEW.role <> 'employee' THEN
      v_why := 'only an admin, or a lead for staff in their own company, can set a manager';
    ELSIF (SELECT company_id FROM public.users WHERE id = NEW.manager_id) IS DISTINCT FROM NEW.company_id THEN
      v_why := 'a lead can only choose a manager from their own company';
    END IF;
  END IF;
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION '%', v_why USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.check_invite_manager() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_invite_manager_trigger ON public.pending_invites;
CREATE TRIGGER check_invite_manager_trigger
  BEFORE INSERT OR UPDATE OF manager_id, company_id, role ON public.pending_invites
  FOR EACH ROW EXECUTE FUNCTION private.check_invite_manager();

-- ── accept_invite carries the manager across ──────────────────────────────
-- Identical to 20261105140000 apart from the marked lines. The invite's
-- manager is re-checked at acceptance (they may have left since); if it no
-- longer fits, an existing profile keeps the manager it had.
create or replace function public.accept_invite(p_token text, p_name text default null::text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid      uuid := auth.uid();
  v_email    text := auth.jwt() ->> 'email';
  v_invite   public.pending_invites%rowtype;
  v_user_id  uuid;
  v_existing uuid;  -- new
  v_manager  uuid;  -- new
begin
  if v_uid is null or v_email is null then
    raise exception 'not authenticated';
  end if;

  select * into v_invite
    from public.pending_invites
   where token = p_token
     and used = false
     and expires_at > now();

  if not found then
    raise exception 'invalid or expired invitation';
  end if;

  -- The invite is addressed to a specific person. Without this check any
  -- authenticated user could redeem someone else's invite and inherit the
  -- role it carries.
  if lower(v_invite.email) <> lower(v_email) then
    raise exception 'this invitation was issued to a different email address';
  end if;

  -- A deactivated person cannot get back in through an old invite.
  if exists (select 1 from public.users where lower(email) = lower(v_email) and deactivated_at is not null) then
    raise exception 'this account has been deactivated';
  end if;

  -- New: the invite's manager, if it still fits.
  select id into v_existing from public.users where lower(email) = lower(v_email);
  if private.manager_problem(coalesce(v_existing, v_uid), v_invite.manager_id,
                             private.company_org(v_invite.company_id)) is null then
    v_manager := v_invite.manager_id;
  end if;
  -- New: lets this function (and the id cascade onto reports) past the guard.
  perform set_config('app.setting_manager', 'on', true);

  -- Existing profile (e.g. an engineer mirrored from Baserow): repoint its
  -- primary key at the real auth id. FKs cascade, so task assignments and
  -- history follow.
  update public.users
     set id         = v_uid,
         name       = coalesce(p_name, name),
         role       = v_invite.role,
         company_id = v_invite.company_id,
         manager_id = coalesce(v_manager, manager_id),  -- new
         updated_at = now()
   where lower(email) = lower(v_email)
  returning id into v_user_id;

  if v_user_id is null then
    insert into public.users (id, email, name, role, company_id, manager_id)  -- new: manager_id
    values (v_uid, v_email, coalesce(p_name, v_invite.name), v_invite.role,
            v_invite.company_id, v_manager)
    returning id into v_user_id;
  end if;

  perform set_config('app.setting_manager', '', true);  -- new

  update public.pending_invites set used = true where id = v_invite.id;

  return v_user_id;
end;
$function$;

-- ── Escalation follows the reporting line ──────────────────────────────────
-- Identical to 20261126170000 apart from: open_tasks looks up the owner's
-- manager and skip-level manager; level 2 goes to the manager (leads only as
-- the fallback); level 3 adds the skip-level manager; and the wording names
-- the manager when there is one.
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
    -- ...or, with no active manager, the company's leads.
    SELECT f.task_id, f.rule, f.level, u.id FROM fresh f JOIN open_tasks o ON o.id = f.task_id
      JOIN public.users u ON u.company_id = o.company_id AND u.role = 'lead' AND u.deactivated_at IS NULL AND NOT u.is_sample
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

COMMIT;
