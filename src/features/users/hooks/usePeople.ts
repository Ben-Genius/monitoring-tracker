import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Role } from '@/lib/permissions';
import { track } from '@/lib/analytics';

/** Where a person stands on getting into Commit. */
export type Access =
    | 'signed_in'   // has a login and used it in the last 14 days
    | 'quiet'       // has a login but has not used it lately
    | 'invited'     // no login yet, an invite link is waiting
    | 'no_login'    // no login and no invite: they cannot get in
    | 'deactivated' // an admin turned their access off
    | 'unknown';    // the access check is not installed, so we do not guess

export interface Invite {
    id: string;
    name: string | null;
    email: string;
    role: Role;
    token: string;
    company_id: string | null;
    company_name: string | null;
    manager_id: string | null;
    created_at: string;
    expires_at: string | null;
    invited_by_name: string | null;
    /** When it was last emailed or resent (renew_invite). */
    last_sent_at?: string | null;
    send_count?: number;
}

export interface Person {
    id: string;
    name: string;
    email: string;
    role: Role;
    company_id: string | null;
    company_name: string | null;
    /** Other companies they also work for (shared services), added by an admin. */
    other_companies: { id: string; name: string }[];
    /** Who they report to; null when no one is set. */
    manager_id: string | null;
    created_at: string | null;
    open: number;
    blocked: number;
    overdue: number;
    doneLast30: number;
    lastActivity: string | null;
    activity: { summary: string; created_at: string }[];
    access: Access;
    lastSignIn: string | null;
    deactivatedAt: string | null;
    invite: Invite | null;
}

export interface PeopleData {
    people: Person[];
    invites: Invite[];
    companies: { id: string; name: string }[];
    /** False until the people_access() migration is applied. */
    accessKnown: boolean;
    /** False until the deactivation migration is applied; hides the controls rather than offering a broken one. */
    deactivationAvailable: boolean;
    /** False until the reporting-lines migration is applied; hides the manager controls. */
    reportingLinesAvailable: boolean;
    unassignedOpen: number;
}

const DAY = 86_400_000;
const RECENT_SIGN_IN_DAYS = 14;

interface Options { companyId?: string | null; enabled?: boolean }

export function usePeople({ companyId, enabled = true }: Options) {
    return useQuery({
        queryKey: ['people', companyId ?? 'all'],
        enabled,
        queryFn: async (): Promise<PeopleData> => {
            // manager_id arrives with the reporting-lines migration. Without it the
            // query fails on the unknown column, so ask again without it rather
            // than losing the whole page.
            const peopleQueries = (withManager: boolean) => {
                const m = withManager ? ' manager_id,' : '';
                const usersQ = supabase.from('users').select(`id, name, email, role, company_id,${m} created_at, company:companies!users_company_id_fkey(name)`).order('name');
                let invitesQ = supabase.from('pending_invites').select(`id, name, email, role, token, company_id,${m} created_at, expires_at, last_sent_at, send_count, invited_by, company:companies(name)`).eq('used', false).order('created_at', { ascending: false });
                // People are narrowed to the company below, so those who also work there are kept.
                if (companyId) invitesQ = invitesQ.eq('company_id', companyId);
                return Promise.all([usersQ, invitesQ]);
            };
            const missingColumn = (e: { code?: string } | null) => e?.code === '42703';
            const since = new Date(Date.now() - 90 * DAY).toISOString();

            const [[firstUsersR, firstInvitesR], companiesR, tasksR, auditR, accessR, extraR] = await Promise.all([
                peopleQueries(true),
                supabase.from('companies').select('id, name').order('name'),
                supabase.from('tasks').select('assignee_id, stage, due_date, completed_at, project:projects(company_id), company_id').is('archived_at', null),
                supabase.from('audit_log').select('user_id, summary, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(4000),
                supabase.rpc('people_access'),
                // Missing before the migration is applied: then nobody has other companies.
                supabase.from('user_companies').select('user_id, company_id'),
            ]);
            const reportingLinesAvailable = !missingColumn(firstUsersR.error) && !missingColumn(firstInvitesR.error);
            const [usersR, invitesR] = reportingLinesAvailable ? [firstUsersR, firstInvitesR] : await peopleQueries(false);
            if (usersR.error) throw usersR.error;
            if (invitesR.error) throw invitesR.error;

            type Row = { id: string; name: string; email: string; role: Role; company_id: string | null; manager_id: string | null; created_at: string | null; company: { name: string } | null };
            const companyName = new Map(((companiesR.data ?? []) as { id: string; name: string }[]).map(c => [c.id, c.name]));
            const others = new Map<string, string[]>();
            for (const r of (extraR.error ? [] : extraR.data ?? []) as { user_id: string; company_id: string }[]) {
                others.set(r.user_id, [...(others.get(r.user_id) ?? []), r.company_id]);
            }
            const users = ((usersR.data ?? []) as unknown as Row[])
                .filter(u => !companyId || u.company_id === companyId || others.get(u.id)?.includes(companyId));
            const byId = new Map(users.map(u => [u.id, u]));
            const now = Date.now();

            // Missing function (migration not applied) or no permission: say "unknown", never guess.
            type AccessRow = { user_id: string; has_login: boolean; last_sign_in_at: string | null; deactivated_at?: string | null };
            const accessRows = accessR.error ? null : (accessR.data as AccessRow[]);
            // The newer function also returns deactivated_at; its presence means set_user_access exists too.
            const deactivationAvailable = !!accessRows?.length && 'deactivated_at' in accessRows[0];
            const access = new Map(accessRows?.map(a => [a.user_id, a]) ?? []);

            type InviteRow = Omit<Invite, 'company_name' | 'invited_by_name'> & { invited_by: string | null; company: { name: string } | null };
            const invites: Invite[] = ((invitesR.data ?? []) as unknown as InviteRow[]).map(i => ({
                ...i,
                manager_id: i.manager_id ?? null,
                company_name: i.company?.name ?? null,
                invited_by_name: i.invited_by ? byId.get(i.invited_by)?.name ?? null : null,
            }));
            const inviteByEmail = new Map(invites.map(i => [i.email.toLowerCase(), i]));

            type TaskRow = { assignee_id: string | null; stage: string; due_date: string | null; completed_at: string | null; company_id: string | null; project: { company_id: string } | null };
            const tasks = (tasksR.data ?? []) as unknown as TaskRow[];
            const load = new Map<string, { open: number; blocked: number; overdue: number; done: number }>();
            let unassignedOpen = 0;
            for (const t of tasks) {
                const inScope = !companyId || (t.project?.company_id ?? t.company_id) === companyId;
                if (!inScope) continue;
                const open = t.stage !== 'completed';
                if (!t.assignee_id) { if (open) unassignedOpen++; continue; }
                const l = load.get(t.assignee_id) ?? { open: 0, blocked: 0, overdue: 0, done: 0 };
                if (open) {
                    l.open++;
                    if (t.stage === 'blockers') l.blocked++;
                    if (t.due_date && new Date(t.due_date).getTime() < now) l.overdue++;
                } else if (t.completed_at && now - new Date(t.completed_at).getTime() < 30 * DAY) {
                    l.done++;
                }
                load.set(t.assignee_id, l);
            }

            const activity = new Map<string, { summary: string; created_at: string }[]>();
            for (const a of (auditR.data ?? []) as { user_id: string | null; summary: string; created_at: string }[]) {
                if (!a.user_id) continue;
                const list = activity.get(a.user_id) ?? [];
                if (list.length < 5) list.push({ summary: a.summary, created_at: a.created_at });
                activity.set(a.user_id, list);
            }

            const people: Person[] = users.map(u => {
                const l = load.get(u.id) ?? { open: 0, blocked: 0, overdue: 0, done: 0 };
                const acts = activity.get(u.id) ?? [];
                const a = access.get(u.id);
                const invite = inviteByEmail.get(u.email.toLowerCase()) ?? null;
                let state: Access = 'unknown';
                if (accessRows) {
                    if (a?.deactivated_at) {
                        state = 'deactivated';
                    } else if (a?.has_login) {
                        const recent = a.last_sign_in_at && now - new Date(a.last_sign_in_at).getTime() < RECENT_SIGN_IN_DAYS * DAY;
                        state = recent ? 'signed_in' : 'quiet';
                    } else {
                        state = invite ? 'invited' : 'no_login';
                    }
                }
                return {
                    id: u.id, name: u.name, email: u.email, role: u.role, company_id: u.company_id, manager_id: u.manager_id ?? null,
                    company_name: u.company?.name ?? null, created_at: u.created_at,
                    other_companies: (others.get(u.id) ?? []).filter(c => c !== u.company_id)
                        .map(c => ({ id: c, name: companyName.get(c) ?? 'Another company' }))
                        .sort((x, y) => x.name.localeCompare(y.name)),
                    open: l.open, blocked: l.blocked, overdue: l.overdue, doneLast30: l.done,
                    lastActivity: acts[0]?.created_at ?? null, activity: acts,
                    access: state, lastSignIn: a?.last_sign_in_at ?? null, deactivatedAt: a?.deactivated_at ?? null, invite,
                };
            });

            return {
                people,
                invites,
                companies: (companiesR.data ?? []) as { id: string; name: string }[],
                accessKnown: !!accessRows,
                deactivationAvailable,
                reportingLinesAvailable,
                unassignedOpen,
            };
        },
    });
}

/** Creates a single-use signup link. Throws a readable message on failure. */
export async function createInvite(input: { name: string; email: string; role: Role; company_id: string; manager_id?: string | null }) {
    const { data, error } = await supabase
        .from('pending_invites')
        .insert({ name: input.name.trim(), email: input.email.trim().toLowerCase(), role: input.role, company_id: input.company_id, manager_id: input.manager_id || null })
        .select('id, token, expires_at')
        .single();
    if (error) {
        const msg = error.message ?? '';
        throw new Error(
            /duplicate/i.test(msg) ? 'This email already has an invite waiting. Copy that link from the Invites list instead.'
                : /fetch|network|failed to/i.test(msg) ? 'Commit could not reach the server, so no invite was made. Check your connection and try again.'
                    : /permission|policy|denied/i.test(msg) ? 'Your role cannot invite into this company. Ask an admin.'
                        : /manager/i.test(msg) ? managerMessage(msg)
                            : 'The invite could not be created. Check the details and try again.'
        );
    }
    track('user_invited', { role: input.role });
    return data as { id: string; token: string; expires_at: string | null };
}

/** Turns a person's sign-in off or back on. The database enforces who may do this. */
export async function setUserAccess(userId: string, active: boolean) {
    const { error } = await supabase.rpc('set_user_access', { p_user: userId, p_active: active });
    if (error) {
        const msg = error.message ?? '';
        throw new Error(
            /own account/i.test(msg) ? 'You cannot deactivate your own account.'
                : /one admin/i.test(msg) ? 'At least one admin must keep access, so this admin cannot be deactivated.'
                    : /only an admin/i.test(msg) ? 'Only an admin can change who can sign in.'
                        : /fetch|network|failed to/i.test(msg) ? 'Commit could not reach the server, so nothing changed. Try again.'
                            : 'Access could not be changed. Try again.'
        );
    }
}

/** Plain words for the reasons set_manager() and the invite check refuse. */
function managerMessage(msg: string) {
    return /own company/i.test(msg) ? 'Choose a manager from the same company.'
        : /loop/i.test(msg) ? 'That person already reports to them, so this would make a loop.'
            : /deactivated/i.test(msg) ? 'That manager no longer has access. Choose someone else.'
                : /lead, an admin or the executive/i.test(msg) ? 'A manager must be a project lead, an admin or the executive.'
                    : /only an admin/i.test(msg) ? 'Only an admin, or a lead for their own staff, can change who someone reports to.'
                        : 'Who they report to could not be changed. Try again.';
}

/** Sets or clears who someone reports to. The database enforces who may do this. */
/** Admins: the other companies someone works for (the whole list). */
export async function setUserCompanies(userId: string, companyIds: string[]) {
    const { error } = await supabase.rpc('set_user_companies', { p_user: userId, p_companies: companyIds });
    if (error) {
        const msg = error.message ?? '';
        throw new Error(/fetch|network|failed to/i.test(msg) ? 'Commit could not reach the server, so nothing changed. Try again.' : msg);
    }
}

export async function setManager(userId: string, managerId: string | null) {
    const { error } = await supabase.rpc('set_manager', { p_user: userId, p_manager: managerId });
    if (error) {
        const msg = error.message ?? '';
        throw new Error(/fetch|network|failed to/i.test(msg) ? 'Commit could not reach the server, so nothing changed. Try again.' : managerMessage(msg));
    }
}

/**
 * Asks the server to email an existing invite. Never throws: the link is
 * already created and shown, so a failed email only means "send it by hand".
 */
export async function emailInvite(inviteId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    try {
        const { data } = await supabase.auth.getSession();
        const res = await fetch('/api/send-invite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
            body: JSON.stringify({ invite_id: inviteId }),
        });
        if (res.ok) return { ok: true };
        const body = await res.json().catch(() => ({}));
        return { ok: false, reason: res.status === 501 ? 'Email is not set up yet.' : body.error || 'The email could not be sent.' };
    } catch {
        return { ok: false, reason: 'The email could not be sent.' };
    }
}

/**
 * Resends an invite: renew_invite() makes it valid for another 7 days (a new
 * link if the old one had expired), then the server emails it. If email isn't
 * set up, the renewed link can still be copied and shared by hand.
 */
export async function resendInvite(inviteId: string): Promise<{ emailed: boolean; newLink: boolean; reason?: string }> {
    const { data, error } = await supabase.rpc('renew_invite', { p_invite: inviteId });
    if (error) {
        const msg = error.message ?? '';
        throw new Error(error.code === 'P0001' ? msg : /fetch|network|failed to/i.test(msg) ? 'Commit could not reach the server. Try again.' : 'The invite couldn’t be renewed. Try again.');
    }
    const row = (data as { renewed_link: boolean }[] | null)?.[0];
    const sent = await emailInvite(inviteId);
    return { emailed: sent.ok, newLink: !!row?.renewed_link, reason: sent.ok ? undefined : sent.reason };
}

export const inviteLink = (token: string) => `${window.location.origin}/signup?token=${token}`;
