import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { Link } from 'react-router-dom';
import { Ban, Building2, Check, Copy, KeyRound, ListChecks, Mail, MessageSquareText, Network, RotateCcw, UserPlus } from 'lucide-react';
import { DialogShell } from '@/components/ui/dialog-shell';
import { cn, getCompanyTheme } from '@/lib/utils';
import { tx } from '@/features/dashboard/components/tokens';
import { inviteLink, setManager, setUserAccess, setUserCompanies, type Person } from '../hooks/usePeople';
import { ACCESS, ROLES, ago, expiry, initials, inviteMessage } from '../utils/people';

interface Props {
    person: Person | null;
    onClose: () => void;
    onInvite: (p: Person) => void;
    canInvite: boolean;
    isSelf: boolean;
    /** Admin, and the deactivation check is installed. */
    canManageAccess: boolean;
    onAccessChanged: () => void;
    /** Everyone loaded on the page, to name their manager and reports. */
    people: Person[];
    /** People this viewer may pick as the manager; empty when they cannot change it. */
    managerChoices: Person[];
    onManagerChanged: () => void;
    /** The organisation's companies, and whether this viewer (an admin) may choose which ones someone works for. */
    companies: { id: string; name: string }[];
    canChooseCompanies: boolean;
    onCompaniesChanged: () => void;
}

/** Live projects someone owns or is on the team of, so deactivating them doesn't strand a project. */
function useProjectsHeldBy(userId: string | undefined, enabled: boolean) {
    return useQuery({
        queryKey: ['projects-held-by', userId],
        enabled: enabled && !!userId,
        queryFn: async () => {
            const [owned, team] = await Promise.all([
                supabase.from('projects').select('id, name').eq('engineer_id', userId!).neq('status', 'completed').is('archived_at', null),
                supabase.from('project_members').select('project:projects!inner(id, name, status, archived_at)').eq('user_id', userId!)
                    .neq('project.status', 'completed').is('project.archived_at', null),
            ]);
            return {
                owned: (owned.data ?? []) as { id: string; name: string }[],
                team: ((team.data ?? []) as unknown as { project: { id: string; name: string } }[]).map(r => r.project),
            };
        },
    });
}

export default function PersonPanel({ person: p, onClose, onInvite, canInvite, isSelf, canManageAccess, onAccessChanged, people, managerChoices, onManagerChanged, companies, canChooseCompanies, onCompaniesChanged }: Props) {
    const [copied, setCopied] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [accessError, setAccessError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const { data: held } = useProjectsHeldBy(p?.id, confirming);
    if (!p) return null;
    const deactivated = p.access === 'deactivated';

    const changeAccess = async () => {
        setBusy(true); setAccessError(null);
        try {
            await setUserAccess(p.id, deactivated);
            setDone(deactivated ? `${p.name} can sign in again.` : `${p.name} can no longer sign in. Open sessions end within the hour.`);
            setConfirming(false);
            onAccessChanged();
        } catch (e) {
            setAccessError(e instanceof Error ? e.message : 'Access could not be changed.');
        } finally {
            setBusy(false);
        }
    };
    const role = ROLES[p.role] ?? ROLES.employee;
    const exp = p.invite ? expiry(p.invite.expires_at) : null;

    const copy = async (what: 'link' | 'message') => {
        if (!p.invite) return;
        const link = inviteLink(p.invite.token);
        const text = what === 'link' ? link : inviteMessage({ name: p.name, role: p.role, company: p.company_name }, link, p.invite.expires_at);
        try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 2000); } catch { /* clipboard blocked; the link stays visible */ }
    };

    return (
        <DialogShell open onClose={onClose} title={p.name} description={p.email} variant="side">
            <div className="space-y-6 p-6">
                {/* Identity */}
                <div className="flex items-center gap-3">
                    <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-paper text-lg font-bold text-ink dark:bg-slate-800 dark:text-slate-100" aria-hidden>{initials(p.name)}</span>
                    <div className="min-w-0">
                        <p className={cn('text-[15px] font-semibold', tx.ink)}>{role.label}{isSelf && <span className={cn('ml-2 text-[12px] font-medium', tx.muted)}>(you)</span>}</p>
                        <p className={cn('flex items-center gap-1.5 text-[13px]', tx.muted)}>
                            {p.company_name && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getCompanyTheme(p.company_name).primary }} aria-hidden />}
                            {p.company_name ?? 'No company'}
                        </p>
                        {p.other_companies.length > 0 && (
                            <p className={cn('text-[12.5px]', tx.muted)}>Also works for {p.other_companies.map(c => c.name).join(', ')}</p>
                        )}
                    </div>
                </div>

                {canChooseCompanies && (p.role === 'lead' || p.role === 'employee') && companies.length > 1 && (
                    <OtherCompanies person={p} companies={companies} onChanged={onCompaniesChanged} />
                )}

                <ReportingLine person={p} people={people} choices={managerChoices} onChanged={onManagerChanged} />

                {/* Access */}
                <section aria-labelledby="pp-access" className="rounded-[12px] border border-line p-4 dark:border-slate-800">
                    <h3 id="pp-access" className={cn('flex items-center gap-2 text-sm font-semibold', tx.ink)}><KeyRound className="h-4 w-4" aria-hidden /> Access</h3>
                    <p className={cn('mt-2 text-[15px] font-semibold', p.access === 'no_login' ? 'text-blocked dark:text-red-300' : tx.ink)}>{ACCESS[p.access].label}</p>
                    <p className={cn('text-[13px]', tx.muted)}>
                        {p.access === 'signed_in' || p.access === 'quiet' ? `Last signed in ${ago(p.lastSignIn).toLowerCase()}.` : ACCESS[p.access].hint + '.'}
                    </p>
                    {p.invite && (
                        <div className="mt-3 space-y-2">
                            <p className={cn('text-[12.5px]', exp?.expired ? 'font-semibold text-blocked dark:text-red-300' : tx.muted)}>
                                Invite sent {ago(p.invite.created_at).toLowerCase()}{p.invite.invited_by_name ? ` by ${p.invite.invited_by_name}` : ''}{exp ? `. ${exp.text}.` : '.'}
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={() => copy('link')} className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line px-3 text-[13px] font-semibold text-ink hover:border-ink/30 dark:border-slate-700 dark:text-slate-100">
                                    {copied === 'link' ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} {copied === 'link' ? 'Copied' : 'Copy link'}
                                </button>
                                <button type="button" onClick={() => copy('message')} className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line px-3 text-[13px] font-semibold text-ink hover:border-ink/30 dark:border-slate-700 dark:text-slate-100">
                                    {copied === 'message' ? <Check className="h-4 w-4" aria-hidden /> : <MessageSquareText className="h-4 w-4" aria-hidden />} {copied === 'message' ? 'Copied' : 'Copy message'}
                                </button>
                            </div>
                            <p className="sr-only" role="status">{copied ? 'Copied to clipboard' : ''}</p>
                        </div>
                    )}
                    {p.access === 'no_login' && canInvite && (
                        <button type="button" onClick={() => onInvite(p)} className="mt-3 inline-flex h-10 items-center gap-2 rounded-[8px] bg-ink px-3.5 text-sm font-semibold text-white hover:bg-ink/90 dark:bg-white dark:text-ink">
                            <UserPlus className="h-4 w-4" aria-hidden /> Invite {p.name.split(' ')[0]} to sign in
                        </button>
                    )}
                </section>

                {/* Workload */}
                <section aria-labelledby="pp-load">
                    <h3 id="pp-load" className={cn('flex items-center gap-2 text-sm font-semibold', tx.ink)}><ListChecks className="h-4 w-4" aria-hidden /> Work</h3>
                    <dl className="mt-3 grid grid-cols-2 overflow-hidden rounded-[12px] border border-line dark:border-slate-800 [&>div:nth-child(even)]:border-l [&>div:nth-child(n+3)]:border-t [&>div]:border-line dark:[&>div]:border-slate-800">
                        {([['Open', p.open, false], ['Overdue', p.overdue, p.overdue > 0], ['Blocked', p.blocked, p.blocked > 0], ['Done in 30 days', p.doneLast30, false]] as const).map(([label, n, alert]) => (
                            <div key={label} className="min-w-0 px-3 py-3">
                                <dt className={cn('truncate text-[12px]', tx.muted)}>{label}</dt>
                                <dd className={cn('mt-0.5 text-[20px] font-bold tabular-nums', alert ? 'text-blocked dark:text-red-300' : tx.ink)}>{n}</dd>
                            </div>
                        ))}
                    </dl>
                    {p.open > 0 && (
                        <Link to={`/tasks?q=${encodeURIComponent(p.name)}`} onClick={onClose} className="mt-2 inline-block text-[13px] font-semibold text-progress hover:underline dark:text-blue-300">
                            See {p.name.split(' ')[0]}'s tasks on the board
                        </Link>
                    )}
                </section>

                {/* Role */}
                <section aria-labelledby="pp-role">
                    <h3 id="pp-role" className={cn('text-sm font-semibold', tx.ink)}>What their role allows</h3>
                    <ul className={cn('mt-2 space-y-1 text-[13px]', tx.muted)}>
                        {role.can.map(c => <li key={c} className="flex gap-2"><span aria-hidden>·</span>{c}</li>)}
                    </ul>
                </section>

                {/* Activity */}
                <section aria-labelledby="pp-activity">
                    <h3 id="pp-activity" className={cn('text-sm font-semibold', tx.ink)}>Recent activity</h3>
                    {p.activity.length === 0 ? (
                        <p className={cn('mt-2 text-[13px]', tx.muted)}>Nothing recorded in the last 90 days.</p>
                    ) : (
                        <ol className="mt-2 space-y-2">
                            {p.activity.map((a, i) => (
                                <li key={i} className="text-[13px]">
                                    <p className={tx.ink}>{a.summary}</p>
                                    <p className={cn('text-[12px]', tx.muted)}>{ago(a.created_at)}</p>
                                </li>
                            ))}
                        </ol>
                    )}
                </section>

                {canManageAccess && !isSelf && (
                    <section aria-labelledby="pp-manage" className="border-t border-line pt-5 dark:border-slate-800">
                        <h3 id="pp-manage" className={cn('text-sm font-semibold', tx.ink)}>{deactivated ? 'Access is off' : 'Turn off access'}</h3>
                        <p className={cn('mt-1 text-[13px]', tx.muted)}>
                            {deactivated
                                ? `Deactivated ${ago(p.deactivatedAt).toLowerCase()}. Their profile, tasks and history stay as they are.`
                                : 'For someone who has left. They cannot sign in again until an admin restores access. Their profile, tasks and history stay.'}
                        </p>
                        {done && <p role="status" className={cn('mt-2 text-[13px] font-semibold', tx.ink)}>{done}</p>}
                        {accessError && <p role="alert" className="mt-2 text-[13px] font-semibold text-blocked dark:text-red-300">{accessError}</p>}
                        {deactivated ? (
                            <button type="button" disabled={busy} onClick={changeAccess} className="mt-3 inline-flex h-10 items-center gap-2 rounded-[8px] border border-line px-3.5 text-sm font-semibold text-ink hover:border-ink/30 disabled:opacity-60 dark:border-slate-700 dark:text-slate-100">
                                <RotateCcw className="h-4 w-4" aria-hidden /> {busy ? 'Restoring…' : 'Restore access'}
                            </button>
                        ) : !confirming ? (
                            <button type="button" onClick={() => { setConfirming(true); setDone(null); }} className="mt-3 inline-flex h-10 items-center gap-2 rounded-[8px] border border-red-200 px-3.5 text-sm font-semibold text-red-800 hover:bg-red-50 dark:border-red-500/40 dark:text-red-200 dark:hover:bg-red-500/10">
                                <Ban className="h-4 w-4" aria-hidden /> Deactivate {p.name.split(' ')[0]}…
                            </button>
                        ) : (
                            <div role="group" aria-label="Confirm deactivation" className="mt-3 rounded-[10px] border border-red-200 bg-red-50 p-3.5 dark:border-red-500/30 dark:bg-red-500/10">
                                <p className="text-[13px] font-semibold text-red-900 dark:text-red-100">Deactivate {p.name}?</p>
                                <ul className="mt-1.5 space-y-0.5 text-[13px] text-red-900 dark:text-red-100">
                                    <li>· They are signed out and cannot sign in again.</li>
                                    {p.open > 0 && <li>· They still own <span className="font-semibold">{p.open} open {p.open === 1 ? 'task' : 'tasks'}</span>{p.overdue ? `, ${p.overdue} overdue` : ''}. Reassign {p.open === 1 ? 'it' : 'them'} so nothing is stranded.</li>}
                                    {!!held?.owned.length && (
                                        <li>· They own <span className="font-semibold">{held.owned.length} live {held.owned.length === 1 ? 'project' : 'projects'}</span> ({held.owned.slice(0, 3).map(x => x.name).join(', ')}{held.owned.length > 3 ? '…' : ''}). Hand {held.owned.length === 1 ? 'it' : 'them'} over from the project page; until then the project is flagged.</li>
                                    )}
                                    {!!held?.team.length && <li>· They’re on the team of {held.team.length} {held.team.length === 1 ? 'project' : 'projects'}; they stay listed as having left.</li>}
                                    <li>· You can restore access at any time.</li>
                                </ul>
                                <div className="mt-3 flex gap-2">
                                    <button type="button" disabled={busy} onClick={changeAccess} className="inline-flex h-9 items-center rounded-[8px] bg-blocked px-3.5 text-[13px] font-semibold text-white hover:bg-blocked/90 disabled:opacity-60 dark:bg-red-500">
                                        {busy ? 'Deactivating…' : 'Deactivate'}
                                    </button>
                                    <button type="button" onClick={() => setConfirming(false)} className="inline-flex h-9 items-center rounded-[8px] border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">Cancel</button>
                                </div>
                            </div>
                        )}
                    </section>
                )}

                <a href={`mailto:${p.email}`} className="inline-flex h-10 items-center gap-2 rounded-[8px] border border-line px-3.5 text-sm font-semibold text-ink hover:border-ink/30 dark:border-slate-700 dark:text-slate-100">
                    <Mail className="h-4 w-4" aria-hidden /> Email {p.name.split(' ')[0]}
                </a>
            </div>
        </DialogShell>
    );
}

/**
 * The other companies someone works for, for shared services (finance, cost
 * control, supply chain…). They then work in each exactly as in their home
 * company: its projects, tasks and people, with their own role's permissions.
 */
function OtherCompanies({ person: p, companies, onChanged }: { person: Person; companies: { id: string; name: string }[]; onChanged: () => void }) {
    const saved = p.other_companies.map(c => c.id);
    const [picked, setPicked] = useState<string[]>(saved);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const choices = companies.filter(c => c.id !== p.company_id);
    const changed = picked.length !== saved.length || picked.some(id => !saved.includes(id));
    const first = p.name.split(' ')[0];

    const save = async () => {
        setBusy(true); setError(null); setDone(null);
        try {
            await setUserCompanies(p.id, picked);
            const names = choices.filter(c => picked.includes(c.id)).map(c => c.name);
            setDone(names.length ? `${first} now also works for ${names.join(', ')}.` : `${first} works for ${p.company_name ?? 'their own company'} only.`);
            onChanged();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'The companies could not be saved.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section aria-labelledby="pp-companies" className="rounded-[12px] border border-line p-4 dark:border-slate-800">
            <h3 id="pp-companies" className={cn('flex items-center gap-2 text-sm font-semibold', tx.ink)}><Building2 className="h-4 w-4" aria-hidden /> Also works for</h3>
            <p className={cn('mt-1 text-[12.5px]', tx.muted)}>
                For shared services such as finance, cost control or supply chain. In each company ticked, {first} sees its projects, tasks and people and can be given its work, as {ROLES[p.role]?.label.toLowerCase() ?? 'their role'} allows. Hand over any projects they own in a company before unticking it.
            </p>
            <fieldset className="mt-3 space-y-1.5" disabled={busy}>
                <legend className="sr-only">Companies {first} also works for</legend>
                {choices.map(c => (
                    <label key={c.id} className={cn('flex cursor-pointer items-center gap-2.5 text-[13.5px]', tx.ink)}>
                        <input type="checkbox" checked={picked.includes(c.id)} className="h-4 w-4 accent-ink dark:accent-slate-100"
                            onChange={e => setPicked(x => e.target.checked ? [...x, c.id] : x.filter(id => id !== c.id))} />
                        {c.name}
                    </label>
                ))}
            </fieldset>
            {changed && (
                <div className="mt-3 flex gap-2">
                    <button type="button" onClick={save} disabled={busy}
                        className="h-9 rounded-[8px] bg-ink px-3 text-[13px] font-semibold text-white hover:bg-ink/90 disabled:opacity-60 dark:bg-slate-100 dark:text-slate-900">
                        {busy ? 'Saving…' : 'Save'}
                    </button>
                    <button type="button" onClick={() => setPicked(saved)} disabled={busy} className={cn('h-9 rounded-[8px] px-3 text-[13px] font-medium hover:bg-paper dark:hover:bg-slate-800', tx.muted)}>
                        Cancel
                    </button>
                </div>
            )}
            {done && <p role="status" className={cn('mt-2 text-[13px] font-semibold', tx.ink)}>{done}</p>}
            {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-blocked dark:text-red-300">{error}</p>}
        </section>
    );
}

/** Who they report to (editable where allowed) and who reports to them. */
function ReportingLine({ person: p, people, choices, onChanged }: { person: Person; people: Person[]; choices: Person[]; onChanged: () => void }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState<string | null>(null);
    const manager = people.find(x => x.id === p.manager_id) ?? null;
    const reports = people.filter(x => x.manager_id === p.id && x.access !== 'deactivated');
    const canChange = choices.length > 0;
    // A manager the viewer cannot pick (another company, say) still shows as the current value.
    const options = manager && !choices.some(c => c.id === manager.id) ? [manager, ...choices] : choices;

    const change = async (value: string) => {
        setBusy(true); setError(null); setSaved(null);
        try {
            await setManager(p.id, value || null);
            const next = people.find(x => x.id === value);
            setSaved(next ? `${p.name.split(' ')[0]} now reports to ${next.name}.` : `${p.name.split(' ')[0]} no longer has a manager set.`);
            onChanged();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Who they report to could not be changed.');
        } finally {
            setBusy(false);
        }
    };

    if (!canChange && !manager && reports.length === 0) return null;
    return (
        <section aria-labelledby="pp-line" className="rounded-[12px] border border-line p-4 dark:border-slate-800">
            <h3 id="pp-line" className={cn('flex items-center gap-2 text-sm font-semibold', tx.ink)}><Network className="h-4 w-4" aria-hidden /> Reporting line</h3>
            {canChange ? (
                <label className="mt-3 block">
                    <span className={cn('block text-[12.5px] font-medium', tx.muted)}>Reports to</span>
                    <select
                        value={p.manager_id ?? ''}
                        disabled={busy}
                        onChange={e => change(e.target.value)}
                        className="mt-1 h-10 w-full cursor-pointer rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-progress disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                        <option value="">No one set (all their companies' leads are told)</option>
                        {options.map(m => <option key={m.id} value={m.id}>{m.name} · {ROLES[m.role]?.label ?? m.role}{m.company_name && m.company_id !== p.company_id ? ` · ${m.company_name}` : ''}</option>)}
                    </select>
                </label>
            ) : (
                <p className={cn('mt-2 text-[13px]', tx.ink)}>
                    <span className={tx.muted}>Reports to </span>{manager ? <span className="font-semibold">{manager.name}</span> : <span className={tx.muted}>no one set</span>}
                </p>
            )}
            <p className={cn('mt-2 text-[12.5px]', tx.muted)}>
                {manager?.role === 'executive'
                    ? 'The executive follows their work through the morning brief; stalled tasks go to the leads of all their companies.'
                    : manager
                        ? `When ${p.name.split(' ')[0]}'s work stalls, ${manager.name.split(' ')[0]} is told before anyone else.`
                        : 'With no manager set, stalled work goes to every lead in all their companies.'}
            </p>
            {saved && <p role="status" className={cn('mt-2 text-[13px] font-semibold', tx.ink)}>{saved}</p>}
            {error && <p role="alert" className="mt-2 text-[13px] font-semibold text-blocked dark:text-red-300">{error}</p>}
            {reports.length > 0 && (
                <div className="mt-3 border-t border-line pt-3 dark:border-slate-800">
                    <p className={cn('text-[12.5px] font-medium', tx.muted)}>{reports.length} {reports.length === 1 ? 'person reports' : 'people report'} to {p.name.split(' ')[0]}</p>
                    <ul className={cn('mt-1 space-y-0.5 text-[13px]', tx.ink)}>
                        {reports.map(r => <li key={r.id}>{r.name}{r.open > 0 && <span className={tx.muted}> · {r.open} open{r.overdue ? `, ${r.overdue} late` : ''}</span>}</li>)}
                    </ul>
                </div>
            )}
        </section>
    );
}
