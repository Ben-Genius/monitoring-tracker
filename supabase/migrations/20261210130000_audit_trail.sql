-- A dependable audit trail.
--
-- Before: the browser wrote audit_log rows itself (supabaseLog), so changes
-- made any other way were missed, a failed write was silently dropped, and a
-- signed-in user could add or skip entries. Reads were limited to the actor's
-- own company, so a group admin couldn't see its other companies, and rows
-- with no user (the Baserow sync) were visible to nobody.
--
-- Now:
--   * Triggers on the important tables write every create, change and delete
--     (private.audit_row). Nothing in the browser can skip or forge them.
--   * Each row carries its organisation, where it came from (app, whatsapp,
--     sync, system) and, for changes, every changed field with old and new
--     values (changes jsonb). Secrets (tokens, keys) are never recorded.
--   * Signed-in users can only READ the log. Admins, executives and PAs see
--     their whole organisation; everyone else sees entries for work they can
--     see, and their own actions.
--   * Rows can't be edited or deleted, only removed with their organisation.
--   * The database functions that already wrote a hand-made entry
--     (whatsapp_apply_update, set_user_access, the Baserow sync) keep working:
--     their entry is merged into the automatic one from the same transaction,
--     so each change appears once, with their wording.

BEGIN;

-- ── Columns ─────────────────────────────────────────────────────────────────
ALTER TABLE public.audit_log
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS changes JSONB,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'app',
  ADD COLUMN IF NOT EXISTS entity_label TEXT,
  ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS txid BIGINT NOT NULL DEFAULT txid_current(),
  ADD COLUMN IF NOT EXISTS seq BIGINT GENERATED ALWAYS AS IDENTITY;

-- Each entry gets its own time, so entries from one action keep their order
-- (now() is the same for a whole transaction).
ALTER TABLE public.audit_log ALTER COLUMN created_at SET DEFAULT clock_timestamp();

UPDATE public.audit_log SET organization_id = private.user_org(user_id) WHERE organization_id IS NULL AND user_id IS NOT NULL;

ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS audit_log_action_check;
ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS audit_log_entity_type_check;
ALTER TABLE public.audit_log DROP CONSTRAINT IF EXISTS audit_log_source_check;
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
  'created', 'updated', 'deleted', 'stage_changed', 'status_changed', 'imported',
  'archived', 'restored', 'commented', 'assigned', 'unassigned'));
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_entity_type_check CHECK (entity_type IN (
  'project', 'task', 'milestone', 'approval', 'import', 'user', 'invite', 'company', 'organization', 'template'));
ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_source_check CHECK (source IN ('app', 'whatsapp', 'sync', 'system'));

CREATE INDEX IF NOT EXISTS idx_audit_log_org_time ON public.audit_log (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity_time ON public.audit_log (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_user_time ON public.audit_log (user_id, created_at DESC);

-- ── Helpers ─────────────────────────────────────────────────────────────────

-- A readable value for a reference: a person's name, a project's or company's name.
CREATE OR REPLACE FUNCTION private.audit_ref_label(p_key TEXT, p_value TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_id UUID;
BEGIN
  IF p_value IS NULL OR p_value !~ '^[0-9a-f-]{36}$' THEN RETURN NULL; END IF;
  v_id := p_value::uuid;
  IF p_key IN ('assignee_id', 'manager_id', 'approved_by', 'acknowledged_by', 'deactivated_by', 'created_by',
               'requester_id', 'lead_id', 'user_id', 'engineer_id', 'invited_by', 'uploaded_by', 'blocked_by_user') THEN
    RETURN (SELECT name FROM public.users WHERE id = v_id);
  ELSIF p_key = 'project_id' THEN RETURN (SELECT name FROM public.projects WHERE id = v_id);
  ELSIF p_key = 'company_id' THEN RETURN (SELECT name FROM public.companies WHERE id = v_id);
  ELSIF p_key IN ('depends_on', 'task_id') THEN RETURN (SELECT title FROM public.tasks WHERE id = v_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.audit_ref_label(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- Never recorded: secrets, and bookkeeping that changes on its own.
CREATE OR REPLACE FUNCTION private.audit_skip_field(p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_key IN ('updated_at', 'created_at', 'last_movement_at', 'next_update_due', 'baserow_id', 'baserow_engineer_id', 'txid')
      OR p_key ~* '(token|secret|password|hash|api_key)';
$$;

-- ── The trigger ─────────────────────────────────────────────────────────────
-- Arguments: entity type, the column holding that entity's id, and for a child
-- row (a comment, an assignee, …) what the child is. Child rows are logged
-- against their parent task or project, so they appear in its history.
CREATE OR REPLACE FUNCTION private.audit_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_type    TEXT := TG_ARGV[0];
  v_idcol   TEXT := coalesce(TG_ARGV[1], 'id');
  v_child   TEXT := TG_ARGV[2];
  v_old     JSONB := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_new     JSONB := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_row     JSONB := coalesce(v_new, v_old);
  v_id      UUID;
  -- The person, if they have a user row yet: during sign-up the organisation
  -- and company are created before the founder's row, and audit_log.user_id
  -- must reference users.
  v_actor   UUID := (SELECT u.id FROM public.users u WHERE u.id = auth.uid());
  v_changes JSONB := '{}'::jsonb;
  v_key     TEXT;
  v_o       TEXT;
  v_n       TEXT;
  v_action  TEXT;
  v_label   TEXT;
  v_what    TEXT;
  v_summary TEXT;
  v_noun    TEXT := initcap(v_type);
  v_org     UUID;
  v_single  TEXT;
BEGIN
  v_id := (v_row ->> v_idcol)::uuid;
  IF v_id IS NULL THEN RETURN NULL; END IF;

  -- What changed, field by field (long text cut to 500 characters).
  IF TG_OP = 'UPDATE' THEN
    FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
      CONTINUE WHEN private.audit_skip_field(v_key);
      CONTINUE WHEN (v_new -> v_key) IS NOT DISTINCT FROM (v_old -> v_key);
      v_o := left(v_old ->> v_key, 500);
      v_n := left(v_new ->> v_key, 500);
      v_changes := v_changes || jsonb_build_object(v_key, jsonb_strip_nulls(jsonb_build_object(
        'old', v_o, 'new', v_n,
        'old_label', private.audit_ref_label(v_key, v_o),
        'new_label', private.audit_ref_label(v_key, v_n))));
    END LOOP;
    IF v_changes = '{}'::jsonb THEN RETURN NULL; END IF;
  ELSIF TG_OP = 'DELETE' AND v_child IS NULL THEN
    -- Keep what was deleted, without secrets.
    SELECT coalesce(jsonb_object_agg(k, jsonb_build_object('old', left(v, 500))), '{}'::jsonb) INTO v_changes
      FROM jsonb_each_text(v_old) AS e(k, v)
     WHERE NOT private.audit_skip_field(k) AND v IS NOT NULL;
  ELSE
    v_changes := NULL;
  END IF;

  -- The entity's name.
  IF v_child IS NULL THEN
    v_label := coalesce(v_row ->> 'title', v_row ->> 'name', v_row ->> 'email');
  ELSIF v_type = 'task' THEN
    v_label := (SELECT title FROM public.tasks WHERE id = v_id);
  ELSE
    v_label := (SELECT name FROM public.projects WHERE id = v_id);
  END IF;

  -- The organisation.
  v_org := coalesce(
    CASE WHEN v_type = 'organization' THEN v_id END,
    (v_row ->> 'organization_id')::uuid,
    private.company_org((v_row ->> 'company_id')::uuid),
    CASE v_type WHEN 'task' THEN private.task_org(v_id) WHEN 'project' THEN private.project_org(v_id) END,
    private.project_org((v_row ->> 'project_id')::uuid),
    private.user_org((v_row ->> 'user_id')::uuid),
    private.user_org(v_actor));

  -- Action and wording.
  IF v_child IS NOT NULL THEN
    v_what := coalesce(v_row ->> 'title', v_row ->> 'file_name', private.audit_ref_label('user_id', v_row ->> 'user_id'),
                       private.audit_ref_label('depends_on', v_row ->> 'depends_on'));
    IF v_child = 'comment' THEN
      v_action := CASE TG_OP WHEN 'INSERT' THEN 'commented' WHEN 'DELETE' THEN 'deleted' ELSE 'updated' END;
      v_summary := CASE TG_OP
        WHEN 'INSERT' THEN format('%s on "%s": %s',
          CASE v_row ->> 'kind' WHEN 'status_update' THEN 'Status update' WHEN 'nudge' THEN 'Note' ELSE 'Comment' END,
          v_label, left(regexp_replace(coalesce(v_row ->> 'comment', v_row ->> 'content', ''), '\s+', ' ', 'g'), 140))
        WHEN 'DELETE' THEN format('Comment deleted on "%s"', v_label)
        ELSE format('Comment edited on "%s"', v_label) END;
    ELSIF v_child = 'assignee' THEN
      v_action := CASE TG_OP WHEN 'INSERT' THEN 'assigned' WHEN 'DELETE' THEN 'unassigned' ELSE 'updated' END;
      v_summary := format('%s %s "%s"', coalesce(v_what, 'Someone'),
        CASE TG_OP WHEN 'INSERT' THEN 'assigned to' WHEN 'DELETE' THEN 'removed from' ELSE 'changed on' END, v_label);
    ELSIF v_child = 'dependency' THEN
      v_action := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'DELETE' THEN 'deleted' ELSE 'updated' END;
      v_summary := format('"%s" %s "%s"', v_label,
        CASE TG_OP WHEN 'INSERT' THEN 'now waits on' WHEN 'DELETE' THEN 'no longer waits on' ELSE 'dependency changed:' END,
        coalesce(v_what, 'another task'));
    ELSE
      v_action := CASE
        WHEN TG_OP = 'INSERT' THEN 'created'
        WHEN TG_OP = 'DELETE' THEN 'deleted'
        WHEN v_child = 'subtask' AND v_changes ? 'is_completed' THEN 'status_changed'
        ELSE 'updated' END;
      v_summary := format('%s "%s" %s "%s"', initcap(v_child), coalesce(v_what, ''),
        CASE
          WHEN TG_OP = 'INSERT' THEN CASE v_child WHEN 'file' THEN 'uploaded to' ELSE 'added to' END
          WHEN TG_OP = 'DELETE' THEN 'removed from'
          WHEN v_action = 'status_changed' AND (v_new ->> 'is_completed')::boolean THEN 'completed on'
          WHEN v_action = 'status_changed' THEN 're-opened on'
          ELSE 'changed on' END,
        v_label);
    END IF;

  ELSIF TG_OP = 'INSERT' THEN
    v_action := 'created';
    v_summary := CASE v_type
      WHEN 'invite' THEN format('Invite sent to %s (%s)', coalesce(v_row ->> 'name', v_label), v_row ->> 'email')
      WHEN 'user'   THEN format('%s joined as %s', v_label, replace(coalesce(v_row ->> 'role', 'member'), '_', ' '))
      ELSE format('%s "%s" created', v_noun, v_label) END;

  ELSIF TG_OP = 'DELETE' THEN
    v_action := 'deleted';
    v_summary := format('%s "%s" deleted', v_noun, v_label);

  ELSE
    IF v_changes ? 'archived_at' THEN
      v_action := CASE WHEN v_new ->> 'archived_at' IS NULL THEN 'restored' ELSE 'archived' END;
      v_summary := format('%s "%s" %s', v_noun, v_label, v_action);
    ELSIF v_type = 'task' AND v_changes ? 'stage' THEN
      v_action := 'stage_changed';
      v_summary := format('Task "%s" moved from %s to %s', v_label,
        replace(v_old ->> 'stage', '_', ' '), replace(v_new ->> 'stage', '_', ' '));
    ELSIF v_type = 'user' AND v_changes ? 'deactivated_at' THEN
      v_action := 'status_changed';
      v_summary := CASE WHEN v_new ->> 'deactivated_at' IS NULL THEN format('Access restored for %s', v_label)
                        ELSE format('%s was deactivated', v_label) END;
    ELSIF v_type = 'user' AND v_changes ? 'role' THEN
      v_action := 'status_changed';
      v_summary := format('%s''s role changed from %s to %s', v_label,
        replace(v_old ->> 'role', '_', ' '), replace(v_new ->> 'role', '_', ' '));
    ELSIF v_type = 'invite' AND v_changes ? 'used' AND (v_new ->> 'used')::boolean THEN
      v_action := 'status_changed';
      v_summary := format('Invite accepted by %s', coalesce(v_row ->> 'name', v_row ->> 'email'));
    ELSIF v_type = 'approval' AND v_changes ? 'status' THEN
      v_action := 'status_changed';
      v_summary := format('Approval "%s" %s', coalesce(v_label, v_row ->> 'type'), replace(v_new ->> 'status', '_', ' '));
    ELSIF v_type = 'project' AND v_changes ? 'status' THEN
      v_action := 'status_changed';
      v_summary := format('Project "%s" status changed from %s to %s', v_label,
        replace(v_old ->> 'status', '_', ' '), replace(v_new ->> 'status', '_', ' '));
    ELSE
      v_action := 'updated';
      SELECT string_agg(replace(regexp_replace(k, '_id$', ''), '_', ' '), ', ' ORDER BY k) INTO v_what
        FROM jsonb_object_keys(v_changes) AS k;
      v_summary := format('%s "%s": %s changed', v_noun, v_label, v_what);
    END IF;
  END IF;

  -- One changed field also goes in field/old_value/new_value, as before.
  IF v_changes IS NOT NULL AND TG_OP = 'UPDATE' AND (SELECT count(*) FROM jsonb_object_keys(v_changes)) = 1 THEN
    v_single := (SELECT k FROM jsonb_object_keys(v_changes) AS k);
  END IF;

  INSERT INTO public.audit_log (entity_type, entity_id, entity_label, action, field, old_value, new_value, changes,
                                summary, user_id, organization_id, source, auto)
  VALUES (v_type, v_id, v_label, v_action, v_single,
          CASE WHEN v_single IS NOT NULL THEN coalesce(v_changes -> v_single ->> 'old_label', v_changes -> v_single ->> 'old') END,
          CASE WHEN v_single IS NOT NULL THEN coalesce(v_changes -> v_single ->> 'new_label', v_changes -> v_single ->> 'new') END,
          v_changes, left(v_summary, 1000), v_actor, v_org,
          CASE WHEN v_actor IS NULL THEN 'system' ELSE 'app' END, true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.audit_row() FROM PUBLIC, anon, authenticated;

-- ── Filling in, merging, and protecting rows ────────────────────────────────
CREATE OR REPLACE FUNCTION private.audit_log_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_existing UUID;
BEGIN
  NEW.organization_id := coalesce(NEW.organization_id, private.user_org(NEW.user_id));

  IF NOT NEW.auto THEN
    -- A hand-written entry: say where it came from.
    NEW.source := CASE
      WHEN NEW.summary ILIKE '%(WhatsApp)%' THEN 'whatsapp'
      WHEN coalesce(auth.role(), '') = 'service_role' THEN 'sync'
      ELSE NEW.source END;
    -- If the trigger already logged this change in this transaction, keep one
    -- entry: the automatic one's details with the hand-written wording.
    -- The latest automatic entry for this item in this transaction, not a comment's.
    SELECT id INTO v_existing FROM public.audit_log
     WHERE txid = txid_current() AND auto AND entity_type = NEW.entity_type AND entity_id = NEW.entity_id
       AND action <> 'commented'
     ORDER BY seq DESC LIMIT 1;
    IF v_existing IS NOT NULL THEN
      PERFORM set_config('app.audit_merge', 'on', true);
      UPDATE public.audit_log
         SET summary = NEW.summary, action = NEW.action, source = NEW.source,
             user_id = coalesce(NEW.user_id, user_id), auto = false
       WHERE id = v_existing;
      PERFORM set_config('app.audit_merge', 'off', true);
      RETURN NULL;
    END IF;
  ELSE
    -- The other order: a hand-written entry came first.
    SELECT id INTO v_existing FROM public.audit_log
     WHERE txid = txid_current() AND NOT auto AND entity_type = NEW.entity_type AND entity_id = NEW.entity_id
       AND changes IS NULL AND NEW.action <> 'commented'
     ORDER BY seq DESC LIMIT 1;
    IF v_existing IS NOT NULL THEN
      PERFORM set_config('app.audit_merge', 'on', true);
      UPDATE public.audit_log
         SET changes = coalesce(changes, NEW.changes), entity_label = coalesce(entity_label, NEW.entity_label),
             organization_id = coalesce(organization_id, NEW.organization_id)
       WHERE id = v_existing;
      PERFORM set_config('app.audit_merge', 'off', true);
      RETURN NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.audit_log_protect()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('app.audit_merge', true) = 'on' THEN RETURN NEW; END IF;
  -- Deleting a user clears user_id on their entries (ON DELETE SET NULL):
  -- allowed, as long as nothing else on the entry changes.
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id
     AND (to_jsonb(NEW) - 'user_id') = (to_jsonb(OLD) - 'user_id')
     AND (NEW.user_id IS NULL OR EXISTS (SELECT 1 FROM public.users WHERE id = NEW.user_id)) THEN
    RETURN NEW;
  END IF;
  -- Removed together with its organisation (ON DELETE CASCADE): allowed.
  IF TG_OP = 'DELETE' AND (OLD.organization_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.organization_id)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit entries cannot be changed or deleted';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_fill ON public.audit_log;
CREATE TRIGGER audit_log_fill BEFORE INSERT ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.audit_log_before_insert();
DROP TRIGGER IF EXISTS audit_log_protect ON public.audit_log;
CREATE TRIGGER audit_log_protect BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION private.audit_log_protect();

-- ── Attach to the tables ────────────────────────────────────────────────────
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('tasks',               'task',         'id',         NULL),
      ('projects',            'project',      'id',         NULL),
      ('milestones',          'milestone',    'id',         NULL),
      ('approvals',           'approval',     'id',         NULL),
      ('users',               'user',         'id',         NULL),
      ('pending_invites',     'invite',       'id',         NULL),
      ('companies',           'company',      'id',         NULL),
      ('organizations',       'organization', 'id',         NULL),
      ('project_templates',   'template',     'id',         NULL),
      ('task_comments',       'task',         'task_id',    'comment'),
      ('task_assignees',      'task',         'task_id',    'assignee'),
      ('task_dependencies',   'task',         'task_id',    'dependency'),
      ('subtasks',            'task',         'task_id',    'subtask'),
      ('project_comments',    'project',      'project_id', 'comment'),
      ('project_attachments', 'project',      'project_id', 'file')
    ) AS t(tbl, etype, idcol, child)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_trail ON public.%I', r.tbl);
    EXECUTE format(
      'CREATE TRIGGER audit_trail AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.audit_row(%L, %L%s)',
      r.tbl, r.etype, r.idcol, CASE WHEN r.child IS NULL THEN '' ELSE format(', %L', r.child) END);
  END LOOP;
END $$;

-- ── Who may read, and nobody may write directly ─────────────────────────────
DROP POLICY IF EXISTS "Authenticated users can append to the audit log" ON public.audit_log;
DROP POLICY IF EXISTS "Company members can read the audit log" ON public.audit_log;
DROP POLICY IF EXISTS "Same organisation only" ON public.audit_log;
DROP POLICY IF EXISTS "Read the audit entries you may see" ON public.audit_log;

CREATE POLICY "Read the audit entries you may see" ON public.audit_log
  FOR SELECT TO authenticated
  USING (
    organization_id = (SELECT private.current_org_id())
    AND (
      (SELECT private.has_global_access())
      OR user_id = (SELECT auth.uid())
      OR (entity_type = 'task'      AND EXISTS (SELECT 1 FROM public.tasks t      WHERE t.id = audit_log.entity_id))
      OR (entity_type = 'project'   AND EXISTS (SELECT 1 FROM public.projects p   WHERE p.id = audit_log.entity_id))
      OR (entity_type = 'milestone' AND EXISTS (SELECT 1 FROM public.milestones m WHERE m.id = audit_log.entity_id))
    )
  );

REVOKE ALL ON public.audit_log FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.audit_log FROM authenticated;
GRANT SELECT ON public.audit_log TO authenticated;

COMMIT;
