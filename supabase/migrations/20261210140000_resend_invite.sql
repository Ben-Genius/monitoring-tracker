-- Resend an invite from People → Invites waiting.
--
-- renew_invite() makes an invite sendable again before the app emails it
-- (api/send-invite.ts refuses expired invites):
--   * still valid  → same link, good for another 7 days from now
--   * expired      → a new link (the old one stays dead), good for 7 days
-- Who may: an admin of the invite's organisation, or a lead for their own
-- company (the same people who may delete it). Not more than once every two
-- minutes per invite, so a double click or an impatient retry can't flood
-- someone's inbox. pending_invites has no UPDATE policy, so this function is
-- the only way to change an invite.

BEGIN;

ALTER TABLE public.pending_invites
  ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS send_count INTEGER NOT NULL DEFAULT 1;

UPDATE public.pending_invites SET last_sent_at = created_at WHERE last_sent_at IS NULL;
ALTER TABLE public.pending_invites ALTER COLUMN last_sent_at SET DEFAULT now();

CREATE OR REPLACE FUNCTION public.renew_invite(p_invite UUID)
RETURNS TABLE (token TEXT, expires_at TIMESTAMPTZ, renewed_link BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_me  public.users%ROWTYPE;
  v_inv public.pending_invites%ROWTYPE;
  v_new BOOLEAN;
BEGIN
  SELECT * INTO v_me FROM public.users WHERE id = auth.uid() AND deactivated_at IS NULL;
  SELECT * INTO v_inv FROM public.pending_invites WHERE id = p_invite FOR UPDATE;

  IF v_me.id IS NULL OR v_inv.id IS NULL OR NOT (
       (v_me.role = 'admin' AND private.company_org(v_inv.company_id) = v_me.organization_id)
    OR (v_me.role = 'lead' AND v_inv.company_id = v_me.company_id)
  ) THEN
    RAISE EXCEPTION 'You can''t resend this invite.' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.used THEN
    RAISE EXCEPTION '% has already accepted this invite.', coalesce(v_inv.name, v_inv.email) USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.last_sent_at > now() - interval '2 minutes' THEN
    RAISE EXCEPTION 'This invite was sent a moment ago. Wait a couple of minutes before sending it again.' USING ERRCODE = 'P0001';
  END IF;

  v_new := v_inv.expires_at IS NULL OR v_inv.expires_at <= now();

  UPDATE public.pending_invites i
     SET token        = CASE WHEN v_new THEN replace(gen_random_uuid()::text, '-', '') ELSE i.token END,
         expires_at   = now() + interval '7 days',
         last_sent_at = now(),
         send_count   = i.send_count + 1
   WHERE i.id = p_invite
  RETURNING i.token, i.expires_at INTO token, expires_at;

  -- Plain wording in the audit trail (merged into the automatic entry).
  INSERT INTO public.audit_log (entity_type, entity_id, action, summary, user_id)
  VALUES ('invite', p_invite, 'updated',
          format('Invite resent to %s%s', coalesce(v_inv.name || ' (' || v_inv.email || ')', v_inv.email),
                 CASE WHEN v_new THEN ' with a new link' ELSE '' END),
          v_me.id);

  renewed_link := v_new;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.renew_invite(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.renew_invite(UUID) TO authenticated;

COMMIT;
