import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { addDays, format, startOfWeek } from 'date-fns';
import { AlertTriangle, ChevronRight, Flame, Inbox, Smile, Users, Users2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { DialogShell } from '@/components/ui/dialog-shell';
import { Kpi, KpiRow, PAGE_WIDTH, PageHeader, Panel } from '@/components/ui/page-kit';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useCompanyStore } from '@/hooks/useCompanyStore';
import { useCompanies } from '@/features/projects/hooks/useProjects';
import { useTasks, type Task } from '@/features/tasks/hooks/useTasks';
import { useUsers } from '@/features/users/hooks/useUsers';
import { ROLES, initials } from '@/features/users/utils/people';
import TaskDetailModal from '@/features/tasks/components/TaskDetailModal';
import { isStale, isUpdateOverdue } from '@/features/tasks/utils/accountability';
import { stageDef } from '@/features/tasks/utils/stages';
import { canSeeWorkload, type Role } from '@/lib/permissions';
import { toDay, today } from '@/features/schedule/utils/days';

/**
 * Workload: who has room for the next task, who is slipping, and how each
 * person's next four weeks of deadlines fall. Laid out like Analytics.
 *
 * "Busy" and "has room" are simple, explainable lines, not a capacity model
 * people have to maintain:
 *   busy      more than BUSY_OPEN open tasks, or more than BUSY_WEEK due in one week
 *   has room  ROOM_OPEN or fewer open, and nothing late or blocked
 */

const WEEKS = 4;
const BUSY_OPEN = 8;
const BUSY_WEEK = 4;
const ROOM_OPEN = 3;

interface PersonLoad {
    id: string;
    name: string;
    role: Role;
    managerName: string | null;
    open: Task[];
    late: number;
    blocked: number;
    stuck: number;
    unaccepted: number;
    slipping: number;
    perWeek: number[];
    noDeadline: number;
    busy: boolean;
    room: boolean;
}

type Scope = 'all' | 'team';

export default function WorkloadPage() {
    const { user } = useAuth();
    const { selectedCompanyId } = useCompanyStore();
    const companyId = selectedCompanyId === 'all' ? undefined : selectedCompanyId;
    const { data: tasks = [], isLoading } = useTasks({ company_id: companyId });
    const { data: users = [] } = useUsers(companyId);
    const { data: companies = [] } = useCompanies();
    const [scope, setScope] = useState<Scope>('all');
    const [openPerson, setOpenPerson] = useState<string | null>(null);
    const [openTask, setOpenTask] = useState<string | null>(null);

    const weekStarts = useMemo(() => {
        const first = startOfWeek(today(), { weekStartsOn: 1 });
        return Array.from({ length: WEEKS }, (_, i) => addDays(first, i * 7));
    }, []);

    const team = useMemo(() => new Set(users.filter(u => user && u.manager_id === user.id && !u.deactivated_at).map(u => u.id)), [users, user]);

    const { people, unassigned } = useMemo(() => {
        const now = Date.now();
        const t0 = today();
        const nameOf = new Map(users.map(u => [u.id, u.name]));
        const byOwner = new Map<string, Task[]>();
        let none = 0;
        for (const t of tasks) {
            if (t.stage === 'completed') continue;
            if (!t.assignee_id) { none++; continue; }
            byOwner.set(t.assignee_id, [...(byOwner.get(t.assignee_id) ?? []), t]);
        }
        const list: PersonLoad[] = users
            .filter(u => !u.deactivated_at && u.role !== 'executive')
            .map(u => {
                const open = byOwner.get(u.id) ?? [];
                const perWeek = weekStarts.map(ws => open.filter(t => {
                    const d = toDay(t.due_date);
                    return d && d >= ws && d < addDays(ws, 7);
                }).length);
                const isLate = (t: Task) => { const d = toDay(t.due_date); return (!!d && d < t0) || isUpdateOverdue(t, now); };
                const late = open.filter(isLate).length;
                const blocked = open.filter(t => t.stage === 'blockers').length;
                const slipping = open.filter(t => isLate(t) || t.stage === 'blockers').length;
                const busy = open.length > BUSY_OPEN || perWeek.some(n => n > BUSY_WEEK);
                return {
                    id: u.id, name: u.name, role: u.role, managerName: u.manager_id ? nameOf.get(u.manager_id) ?? null : null,
                    open, late, blocked, slipping,
                    stuck: open.filter(t => isStale(t, now)).length,
                    unaccepted: open.filter(t => !t.acknowledged_at).length,
                    perWeek,
                    noDeadline: open.filter(t => !t.due_date).length,
                    busy,
                    room: !busy && open.length <= ROOM_OPEN && slipping === 0,
                };
            })
            .sort((a, b) => b.open.length - a.open.length || a.name.localeCompare(b.name));
        return { people: list, unassigned: none };
    }, [tasks, users, weekStarts]);

    if (user && !canSeeWorkload(user)) return <Navigate to="/my-work" replace />;

    const shown = scope === 'team' ? people.filter(p => team.has(p.id)) : people;
    const maxWeek = Math.max(BUSY_WEEK, ...shown.flatMap(p => p.perWeek));
    const maxOpen = Math.max(1, ...shown.map(p => p.open.length));
    const withRoom = shown.filter(p => p.room).sort((a, b) => a.open.length - b.open.length || a.name.localeCompare(b.name));
    const busy = shown.filter(p => p.busy);
    const slipping = shown.filter(p => p.slipping > 0);
    const selected = people.find(p => p.id === openPerson) ?? null;
    const scopeName = companyId ? companies.find(c => c.id === companyId)?.name ?? null : 'All companies';
    const names = (list: PersonLoad[]) => list.slice(0, 3).map(p => p.name.split(' ')[0]).join(', ') + (list.length > 3 ? ` +${list.length - 3}` : '');
    const weekLabel = (i: number) => i === 0 ? 'This week' : format(weekStarts[i], 'd MMM');

    return (
        <div className={cn(PAGE_WIDTH, 'space-y-6 pb-16')}>
            <PageHeader
                icon={Users2}
                title="Workload"
                scope={scopeName}
                subtitle="Who has room for the next task, who is slipping, and how the next four weeks of deadlines fall."
                actions={team.size > 0 ? (
                    <div role="group" aria-label="Whose workload" className="flex rounded-[8px] border border-line bg-surface p-0.5 dark:border-slate-800 dark:bg-slate-900">
                        {([['all', 'Everyone'], ['team', `My team · ${team.size}`]] as const).map(([v, label]) => (
                            <button key={v} type="button" aria-pressed={scope === v} onClick={() => setScope(v)}
                                className={cn('h-9 rounded-[6px] px-3 text-sm font-semibold',
                                    scope === v ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'text-ink-muted hover:text-ink dark:text-slate-400 dark:hover:text-slate-100')}>
                                {label}
                            </button>
                        ))}
                    </div>
                ) : undefined}
            />

            {isLoading ? (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[112px] rounded-[14px]" />)}</div>
                    <Skeleton className="h-[420px] rounded-[14px]" />
                </div>
            ) : (
                <>
                    <KpiRow>
                        <Kpi label="Have room" icon={Smile} value={withRoom.length}
                            caption={withRoom.length ? `Try ${names(withRoom)}` : 'Nobody is light right now'} />
                        <Kpi label="Busy" icon={Flame} value={busy.length}
                            caption={busy.length ? names(busy) : `Over ${BUSY_OPEN} open or ${BUSY_WEEK} due in a week`} />
                        <Kpi label="Slipping" icon={AlertTriangle} value={slipping.length} attention={slipping.length > 0}
                            caption={slipping.length ? `Late or blocked: ${names(slipping)}` : 'Nothing late or blocked'} />
                        <Kpi label="Unassigned" icon={Inbox} value={unassigned}
                            caption={unassigned ? 'Open, with no owner yet' : 'Every open task has an owner'} />
                    </KpiRow>

                    <Panel icon={Users} title={scope === 'team' ? 'Your team' : 'People'} id="people" note="Open work and deadlines, next 4 weeks">
                        {shown.length === 0 ? (
                            <p className="px-5 py-10 text-center text-[14px] text-ink-muted dark:text-slate-400">
                                {scope === 'team' ? 'Nobody reports to you yet. Set reporting lines on the People page.' : 'No people to show for this company.'}
                            </p>
                        ) : (
                            <>
                                {/* Wide screens: one table, every column aligned. */}
                                <table className="hidden w-full text-sm xl:table">
                                    <thead>
                                        <tr className="border-b border-line text-left text-[12px] font-semibold text-ink-muted dark:border-slate-800 dark:text-slate-400">
                                            <th scope="col" className="px-5 py-2.5 font-semibold">Person</th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">Open work</th>
                                            <th scope="col" className="px-3 py-2.5 font-semibold">Needs attention</th>
                                            {weekStarts.map((_, i) => <th key={i} scope="col" className="w-[72px] px-1 py-2.5 text-center font-semibold">{weekLabel(i)}</th>)}
                                            <th scope="col" className="w-10"><span className="sr-only">Open</span></th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-line dark:divide-slate-800">
                                        {shown.map(p => (
                                            <tr key={p.id} className="relative hover:bg-paper/70 focus-within:bg-paper/70 dark:hover:bg-slate-800/40 dark:focus-within:bg-slate-800/40">
                                                <th scope="row" className="px-5 py-3 text-left font-normal">
                                                    <PersonCell p={p} onOpen={() => setOpenPerson(p.id)} />
                                                </th>
                                                <td className="w-[220px] px-3 py-3"><LoadBar p={p} max={maxOpen} /></td>
                                                <td className="px-3 py-3"><Attention p={p} /></td>
                                                {p.perWeek.map((n, i) => <td key={i} className="px-1 py-3"><WeekBar n={n} max={maxWeek} label={weekLabel(i)} /></td>)}
                                                <td className="pr-4 text-ink-muted dark:text-slate-500"><ChevronRight className="h-4 w-4" aria-hidden /></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>

                                {/* Narrower screens: one card per person, same facts, nothing clipped. */}
                                <ul className="grid gap-px bg-line dark:bg-slate-800 md:grid-cols-2 xl:hidden">
                                    {shown.map(p => (
                                        <li key={p.id} className="relative bg-surface p-4 hover:bg-paper/70 focus-within:bg-paper/70 dark:bg-slate-900 dark:hover:bg-slate-800/60">
                                            <div className="flex items-start justify-between gap-3">
                                                <PersonCell p={p} onOpen={() => setOpenPerson(p.id)} />
                                                <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-ink-muted dark:text-slate-500" aria-hidden />
                                            </div>
                                            <div className="mt-3"><LoadBar p={p} max={maxOpen} /></div>
                                            <div className="mt-2"><Attention p={p} /></div>
                                            <div className="mt-3 grid grid-cols-4 gap-2">
                                                {p.perWeek.map((n, i) => (
                                                    <div key={i}>
                                                        <WeekBar n={n} max={maxWeek} label={weekLabel(i)} />
                                                        <p className="mt-1 truncate text-center text-[11px] text-ink-muted dark:text-slate-400" aria-hidden>{weekLabel(i)}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                    </Panel>
                </>
            )}

            {/* The person's work opens beside the list, not below it. Hidden while one of their tasks is open. */}
            {selected && (
                <DialogShell open={!openTask} onClose={() => setOpenPerson(null)} variant="side" title={selected.name}
                    description={[ROLES[selected.role]?.label ?? selected.role, selected.managerName && `Reports to ${selected.managerName}`].filter(Boolean).join(' · ')}>
                    <PersonDetail p={selected} weekLabel={weekLabel} maxWeek={maxWeek} onOpenTask={setOpenTask} />
                </DialogShell>
            )}
            <TaskDetailModal taskId={openTask} open={!!openTask} onClose={() => setOpenTask(null)} onOpenTask={setOpenTask} />
        </div>
    );
}

function PersonCell({ p, onOpen }: { p: PersonLoad; onOpen: () => void }) {
    return (
        <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-paper text-[12px] font-bold text-ink dark:bg-slate-800 dark:text-slate-100" aria-hidden>{initials(p.name)}</span>
            <div className="min-w-0">
                {/* The name is the row's one control; its stretched area makes the whole row clickable. */}
                <button type="button" data-person onClick={onOpen}
                    className="block max-w-full truncate text-left text-[15px] font-semibold text-ink outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline dark:text-slate-100">
                    {p.name}
                </button>
                <p className="flex items-center gap-1.5 truncate text-[12.5px] text-ink-muted dark:text-slate-400">
                    {ROLES[p.role]?.label ?? p.role}
                    {p.busy && <span className="rounded-full border border-ink/25 px-1.5 text-[11.5px] font-semibold text-ink dark:border-slate-500 dark:text-slate-100">Busy</span>}
                    {p.room && <span className="text-[12.5px] font-medium text-done dark:text-emerald-400">· Has room</span>}
                </p>
            </div>
        </div>
    );
}

/** Open tasks as one bar: the late or blocked part red, the rest neutral. */
function LoadBar({ p, max }: { p: PersonLoad; max: number }) {
    const n = p.open.length;
    return (
        <div className="flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-paper dark:bg-slate-800" aria-hidden>
                <div className="flex h-full" style={{ width: `${(n / max) * 100}%` }}>
                    <span className="h-full bg-blocked dark:bg-red-400" style={{ flex: p.slipping }} />
                    <span className="h-full bg-slate-500 dark:bg-slate-400" style={{ flex: n - p.slipping }} />
                </div>
            </div>
            <span className="w-14 shrink-0 text-right text-[14px] tabular-nums text-ink dark:text-slate-100">
                <span className="font-semibold">{n}</span> open
            </span>
        </div>
    );
}

function Attention({ p }: { p: PersonLoad }) {
    const parts: [string, boolean][] = [];
    if (p.late) parts.push([`${p.late} late`, true]);
    if (p.blocked) parts.push([`${p.blocked} blocked`, true]);
    if (p.stuck) parts.push([`${p.stuck} quiet`, false]);
    if (p.unaccepted) parts.push([`${p.unaccepted} not accepted`, false]);
    if (!parts.length) return <span className="text-[13px] text-ink-muted dark:text-slate-400">Nothing slipping</span>;
    return (
        <span className="text-[13px]">
            {parts.map(([t, red], i) => (
                <span key={t}>{i > 0 && <span className="text-ink-muted" aria-hidden> · </span>}
                    <span className={red ? 'font-semibold text-blocked dark:text-red-300' : 'text-ink dark:text-slate-200'}>{t}</span>
                </span>
            ))}
        </span>
    );
}

/** One week's deadlines. Over the busy line the bar turns ink and the number bolds. */
function WeekBar({ n, max, label }: { n: number; max: number; label: string }) {
    const over = n > BUSY_WEEK;
    return (
        <div className="mx-auto flex w-14 flex-col items-center" title={`${label}: ${n} due`}>
            <div className="flex h-8 w-full items-end overflow-hidden rounded-[5px] bg-paper dark:bg-slate-800" aria-hidden>
                {n > 0 && <div className={cn('w-full', over ? 'bg-ink dark:bg-slate-100' : 'bg-slate-500 dark:bg-slate-400')} style={{ height: `${Math.max(12, (n / max) * 100)}%` }} />}
            </div>
            <span className={cn('mt-1 text-[12px] tabular-nums', over ? 'font-bold text-ink dark:text-slate-100' : n ? 'text-ink dark:text-slate-200' : 'text-ink-muted dark:text-slate-500')}>
                <span aria-hidden>{n || '–'}</span><span className="sr-only">{label}: {n} due</span>
            </span>
        </div>
    );
}

function PersonDetail({ p, weekLabel, maxWeek, onOpenTask }: { p: PersonLoad; weekLabel: (i: number) => string; maxWeek: number; onOpenTask: (id: string) => void }) {
    const t0 = today();
    const now = Date.now();
    const needs = (t: Task) => t.stage === 'blockers' || !t.acknowledged_at || isStale(t, now) || isUpdateOverdue(t, now) || (!!toDay(t.due_date) && toDay(t.due_date)! < t0);
    const byDue = (a: Task, b: Task) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999');
    const groups: [string, Task[]][] = [
        ['Needs attention', p.open.filter(needs).sort(byDue)],
        ['Coming up', p.open.filter(t => !needs(t) && t.due_date).sort(byDue)],
        ['No deadline', p.open.filter(t => !needs(t) && !t.due_date)],
    ];

    return (
        <div className="space-y-6 p-6">
            <dl className="grid grid-cols-3 overflow-hidden rounded-[12px] border border-line dark:border-slate-800 [&>div+div]:border-l [&>div]:border-line dark:[&>div]:border-slate-800">
                {([['Open', p.open.length, false], ['Late', p.late, p.late > 0], ['Blocked', p.blocked, p.blocked > 0]] as const).map(([label, n, red]) => (
                    <div key={label} className="px-4 py-3">
                        <dt className="text-[12.5px] text-ink-muted dark:text-slate-400">{label}</dt>
                        <dd className={cn('mt-0.5 text-[24px] font-bold tabular-nums', red ? 'text-blocked dark:text-red-300' : 'text-ink dark:text-slate-100')}>{n}</dd>
                    </div>
                ))}
            </dl>

            <section aria-labelledby="pd-weeks">
                <h3 id="pd-weeks" className="text-sm font-semibold text-ink dark:text-slate-100">Deadlines, next four weeks</h3>
                <div className="mt-3 grid grid-cols-4 gap-3">
                    {p.perWeek.map((n, i) => (
                        <div key={i}>
                            <WeekBar n={n} max={maxWeek} label={weekLabel(i)} />
                            <p className="mt-0.5 text-center text-[12px] text-ink-muted dark:text-slate-400" aria-hidden>{weekLabel(i)}</p>
                        </div>
                    ))}
                </div>
                {p.busy && <p className="mt-2 text-[13px] text-ink dark:text-slate-200">Busy: over {BUSY_OPEN} open, or over {BUSY_WEEK} due in one week. Check before adding more.</p>}
            </section>

            {p.open.length === 0 ? (
                <p className="rounded-[12px] border border-dashed border-line-strong p-5 text-center text-[14px] text-ink-muted dark:border-slate-700 dark:text-slate-400">Nothing open. Free to take something on.</p>
            ) : groups.filter(([, list]) => list.length).map(([title, list]) => (
                <section key={title} aria-label={title}>
                    <h3 className={cn('text-sm font-semibold', title === 'Needs attention' ? 'text-blocked dark:text-red-300' : 'text-ink dark:text-slate-100')}>{title} <span className="font-normal text-ink-muted">· {list.length}</span></h3>
                    <ul className="mt-2 divide-y divide-line rounded-[12px] border border-line dark:divide-slate-800 dark:border-slate-800">
                        {list.map(t => {
                            const d = toDay(t.due_date);
                            const late = !!d && d < t0;
                            const why = t.stage === 'blockers' ? 'Blocked' : !t.acknowledged_at ? 'Not accepted' : isStale(t, now) ? 'Quiet' : late ? 'Late' : stageDef(t.stage).label;
                            return (
                                <li key={t.id}>
                                    <button type="button" onClick={() => onOpenTask(t.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-paper/70 focus-visible:bg-paper/70 focus-visible:outline-none dark:hover:bg-slate-800/50">
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[14px] font-semibold text-ink dark:text-slate-100">{t.title}</span>
                                            <span className="block truncate text-[12.5px] text-ink-muted dark:text-slate-400">{t.project?.name ?? 'No project'} · {why}</span>
                                        </span>
                                        <span className={cn('shrink-0 text-[13px] tabular-nums', late || t.stage === 'blockers' ? 'font-semibold text-blocked dark:text-red-300' : 'text-ink-muted dark:text-slate-400')}>
                                            {d ? format(d, 'd MMM') : '—'}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </div>
    );
}
