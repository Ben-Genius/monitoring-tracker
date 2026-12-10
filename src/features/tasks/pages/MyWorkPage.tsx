import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, Check, CheckCircle2, ChevronDown, CircleDot, Clock, Hand, Inbox, Link2, ListChecks, PlayCircle, Plus, Sparkles } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAcknowledgeTask, useTasks, type Task } from '../hooks/useTasks';
import { useTaskMover } from '../components/TaskMover';
import CreateTaskModal from '../components/CreateTaskModal';
import { awaitingAcceptance, daysSinceMovement, isStale, isUpdateOverdue, PROGRESS_STEPS } from '../utils/accountability';
import { useWaitingCounts } from '../hooks/useTaskLinks';
import { useCompanies } from '@/features/projects/hooks/useProjects';
import { Kpi, KpiRow, PAGE_WIDTH, PageHeader, Panel } from '@/components/ui/page-kit';

/**
 * My work: the phone-first page for the people doing the work.
 *
 * Laid out like Analytics: header, one row of figures, then panels. The
 * tasks that need you fill the wide panel, each with its next action under
 * your thumb. Tasks on track are compact rows beside it that open to the same
 * actions, so the page is not a wall of buttons, and the week's finished work
 * sits under them. You can add a task for yourself; writing it counts as
 * accepting it.
 *
 * Accepting is a single tap. Progress, blocked and done open the usual update
 * sheet already set to what you tapped, so the update still says what moved
 * (and Done still needs proof).
 */

type Why = 'accept' | 'blocked' | 'stuck' | 'late' | 'update' | 'urgent' | null;

const DAY = 86_400_000;
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayOf = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

function whyItNeedsYou(t: Task, now: number): Why {
    if (awaitingAcceptance(t)) return 'accept';
    if (t.stage === 'blockers') return 'blocked';
    if (t.due_date && dayOf(t.due_date) < startOfToday()) return 'late';
    if (isStale(t, now)) return 'stuck';
    if (isUpdateOverdue(t, now)) return 'update';
    if (t.is_urgent) return 'urgent';
    return null;
}

/** "3 days late", "Due today", "Due tomorrow", "Due Fri", "Due 18 Dec". */
function dueText(due: string | null): { text: string; late: boolean } | null {
    if (!due) return null;
    const days = Math.round((dayOf(due) - startOfToday()) / DAY);
    if (days < 0) return { text: `${-days} ${days === -1 ? 'day' : 'days'} late`, late: true };
    if (days === 0) return { text: 'Due today', late: false };
    if (days === 1) return { text: 'Due tomorrow', late: false };
    const d = new Date(dayOf(due));
    if (days < 7) return { text: `Due ${d.toLocaleDateString('en-GB', { weekday: 'short' })}`, late: false };
    return { text: `Due ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, late: false };
}

/** Why the task is in "Needs you", in one plain line. Null when the due date already says it. */
function reason(t: Task, why: Why): { text: string; red: boolean; icon: typeof Clock } | null {
    switch (why) {
        case 'accept': return { text: 'New for you. Accept it so your lead knows you have it.', red: false, icon: Hand };
        case 'blocked': return { text: t.blocker?.name ? `Blocked, waiting on ${t.blocker.name}` : `Blocked: ${t.blocker_description || 'no reason given'}`, red: true, icon: AlertTriangle };
        case 'stuck': return { text: `No update for ${daysSinceMovement(t)} days. Post where it stands.`, red: false, icon: Clock };
        case 'update': return { text: 'You promised an update by now.', red: false, icon: Clock };
        default: return null;
    }
}

// 44px tall: pressed with a thumb, often outdoors.
const btn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] px-3.5 text-[15px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-progress disabled:opacity-60';
const primary = cn(btn, 'bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white');
const secondary = cn(btn, 'border border-line-strong bg-surface text-ink hover:border-ink/40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-400');

function Actions({ task, why, onAccept, accepting, mover }: {
    task: Task; why: Why; onAccept: () => void; accepting: boolean; mover: ReturnType<typeof useTaskMover>;
}) {
    if (why === 'accept') return (
        <div className="flex gap-2">
            <button type="button" className={cn(primary, 'flex-1')} onClick={onAccept} disabled={accepting}>
                <Check className="h-4 w-4" aria-hidden /> {accepting ? 'Accepting…' : 'Accept'}
            </button>
            <button type="button" className={secondary} onClick={() => mover.requestMove(task, 'in_progress', 25)}>Start now</button>
        </div>
    );
    if (task.stage === 'blockers') return (
        <div className="flex gap-2">
            <button type="button" className={cn(primary, 'flex-1')} onClick={() => mover.requestMove(task, 'in_progress')}>
                <PlayCircle className="h-4 w-4" aria-hidden /> It’s unblocked
            </button>
            <button type="button" className={secondary} onClick={() => mover.requestUpdate(task)}>Update blocker</button>
        </div>
    );
    if (task.stage === 'in_progress') {
        const current = task.progress_percent || 0;
        const next = PROGRESS_STEPS.filter(p => p > current && p > 0 && p < 100);
        return (
            <div className="flex gap-2">
                {/* One row: the next steps, Done, and Blocked, all thumb-sized. */}
                <div role="group" aria-label={`Report progress on ${task.title}`} className="flex flex-1 gap-2">
                    {next.map(p => (
                        <button key={p} type="button" className={cn(secondary, 'flex-1 px-2 tabular-nums')} onClick={() => mover.requestMove(task, 'in_progress', p)}
                            aria-label={`Report ${p}% done`}>{p}%</button>
                    ))}
                    <button type="button" className={cn(primary, 'flex-1 px-2')} onClick={() => mover.requestMove(task, 'completed')}>
                        <CheckCircle2 className="h-4 w-4" aria-hidden /> Done
                    </button>
                </div>
                <button type="button" className={cn(secondary, 'px-3')} onClick={() => mover.requestMove(task, 'blockers')}>Blocked</button>
            </div>
        );
    }
    return (
        <div className="flex gap-2">
            <button type="button" className={cn(primary, 'flex-1')} onClick={() => mover.requestMove(task, 'in_progress', 25)}>
                <PlayCircle className="h-4 w-4" aria-hidden /> Start
            </button>
            <button type="button" className={cn(secondary, 'px-3')} onClick={() => mover.requestMove(task, 'blockers')}>Blocked</button>
        </div>
    );
}

function Meta({ task, waitingOn, oneLine }: { task: Task; waitingOn: number; oneLine?: boolean }) {
    const due = dueText(task.due_date);
    const parts: React.ReactNode[] = [];
    if (task.project?.name) parts.push(<span key="p" className="truncate">{task.project.name}</span>);
    if (due) parts.push(<span key="d" className={cn('shrink-0', due.late && 'font-semibold text-blocked dark:text-red-300')}>{due.text}</span>);
    if (waitingOn > 0) parts.push(<span key="w" className="inline-flex shrink-0 items-center gap-1"><Link2 className="h-3.5 w-3.5" aria-hidden />Waits on {waitingOn}</span>);
    if (!parts.length) return null;
    return (
        <p className={cn('mt-0.5 flex min-w-0 items-center gap-x-2 text-[13px] text-ink-muted dark:text-slate-400', oneLine ? 'overflow-hidden whitespace-nowrap' : 'flex-wrap')}>
            {/* The project name gives way first; dates and links never get cut. */}
            {parts.map((p, i) => <span key={i} className={cn('flex items-center gap-2', i === 0 ? 'min-w-0' : 'shrink-0')}>{i > 0 && <span aria-hidden>·</span>}{p}</span>)}
        </p>
    );
}

function Progress({ task, red }: { task: Task; red: boolean }) {
    const pct = task.progress_percent || 0;
    return (
        <div className="mt-3 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper dark:bg-slate-800" aria-hidden>
                <div className={cn('h-full rounded-full', red ? 'bg-blocked dark:bg-red-400' : 'bg-ink dark:bg-slate-200')} style={{ width: `${pct}%` }} />
            </div>
            <span className="w-10 shrink-0 text-right text-[14px] font-semibold tabular-nums text-ink dark:text-slate-100">{pct}%</span>
        </div>
    );
}

/** A task that needs you: everything visible, action ready. */
function NeedsYouItem({ task, why, waitingOn, actions }: { task: Task; why: Why; waitingOn: number; actions: React.ReactNode }) {
    const r = reason(task, why);
    return (
        <li className="px-5 py-4 sm:py-5">
            {task.is_urgent && (
                <p className="mb-1 flex items-center gap-1 text-[12px] font-bold uppercase tracking-wide text-blocked dark:text-red-300">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> Urgent
                </p>
            )}
            <h3 className="text-[16px] font-semibold leading-snug text-ink dark:text-slate-100">{task.title}</h3>
            <Meta task={task} waitingOn={waitingOn} />
            {r && (
                <p className={cn('mt-3 flex items-start gap-2 text-[14px]', r.red ? 'font-medium text-blocked dark:text-red-300' : 'text-ink dark:text-slate-200')}>
                    <r.icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {r.text}
                </p>
            )}
            {why !== 'accept' && <Progress task={task} red={why === 'blocked'} />}
            <div className="mt-4 max-w-xl">{actions}</div>
        </li>
    );
}

/** A task on track: one compact row; opens to the same actions. */
function OnTrackRow({ task, waitingOn, open, onToggle, actions }: { task: Task; waitingOn: number; open: boolean; onToggle: () => void; actions: React.ReactNode }) {
    const pct = task.progress_percent || 0;
    const id = `ot-${task.id}`;
    return (
        <li>
            <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={id}
                className="flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-paper/70 focus-visible:bg-paper/70 focus-visible:outline-none dark:hover:bg-slate-800/50 dark:focus-visible:bg-slate-800/50">
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-ink dark:text-slate-100">{task.title}</span>
                    <Meta task={task} waitingOn={waitingOn} oneLine />
                </span>
                <span className="shrink-0 text-right">
                    <span className="block text-[13px] font-semibold tabular-nums text-ink dark:text-slate-100">{task.stage === 'in_progress' ? `${pct}%` : 'Not started'}</span>
                    <span className="mt-1 block h-1 w-12 overflow-hidden rounded-full bg-paper dark:bg-slate-800" aria-hidden>
                        <span className="block h-full rounded-full bg-ink dark:bg-slate-200" style={{ width: `${pct}%` }} />
                    </span>
                </span>
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none dark:text-slate-400', open && 'rotate-180')} aria-hidden />
            </button>
            {open && <div id={id} className="px-5 pb-4">{actions}</div>}
        </li>
    );
}

export default function MyWorkPage() {
    const { user } = useAuth();
    const mover = useTaskMover();
    const accept = useAcknowledgeTask();
    const { data: tasks = [], isLoading } = useTasks(user ? { assignee_id: user.id } : undefined);
    const { data: companies = [] } = useCompanies();
    const waiting = useWaitingCounts();
    const [adding, setAdding] = useState(false);
    const [openRow, setOpenRow] = useState<string | null>(null);

    const { needsYou, onTrack, doneThisWeek, dueSoon } = useMemo(() => {
        const now = Date.now();
        const open = tasks.filter(t => t.stage !== 'completed');
        const rank: Record<NonNullable<Why>, number> = { accept: 0, blocked: 1, late: 2, stuck: 3, update: 4, urgent: 5 };
        const withWhy = open.map(t => ({ task: t, why: whyItNeedsYou(t, now) }));
        const byUrgency = (a: { task: Task }, b: { task: Task }) => Number(b.task.is_urgent) - Number(a.task.is_urgent);
        const byDue = (a: { task: Task }, b: { task: Task }) => (a.task.due_date ?? '9999').localeCompare(b.task.due_date ?? '9999');
        const weekAgo = now - 7 * DAY;
        const t0 = startOfToday();
        return {
            needsYou: withWhy.filter(x => x.why).sort((a, b) => byUrgency(a, b) || rank[a.why!] - rank[b.why!] || byDue(a, b)),
            onTrack: withWhy.filter(x => !x.why).sort((a, b) => byUrgency(a, b) || byDue(a, b)),
            doneThisWeek: tasks.filter(t => t.stage === 'completed' && t.completed_at && new Date(t.completed_at).getTime() >= weekAgo)
                .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? '')),
            dueSoon: open.filter(t => t.due_date && dayOf(t.due_date) >= t0 && dayOf(t.due_date) < t0 + 7 * DAY).length,
        };
    }, [tasks]);

    const onAccept = (t: Task) => {
        if (!user) return;
        accept.mutate({ id: t.id, userId: user.id }, {
            onSuccess: () => toast.success('Accepted. Your lead can see you have it.'),
            onError: (err) => toast.error(`Couldn’t accept: ${(err as Error).message}`),
        });
    };
    const actionsFor = (task: Task, why: Why) => (
        <Actions task={task} why={why} mover={mover} onAccept={() => onAccept(task)} accepting={accept.isPending && accept.variables?.id === task.id} />
    );

    const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const first = user?.name?.trim().split(/\s+/)[0];
    const company = companies.find(c => c.id === user?.company_id)?.name ?? null;
    const openCount = needsYou.length + onTrack.length;
    const redNeeds = needsYou.some(x => x.why === 'blocked' || x.why === 'late' || x.task.is_urgent);
    const acceptCount = needsYou.filter(x => x.why === 'accept').length;

    return (
        <div className={cn(PAGE_WIDTH, 'space-y-6 pb-16')}>
            <PageHeader
                icon={ListChecks}
                title="My work"
                scope={company}
                subtitle={`${today}${first ? ` · Hi ${first}, here is what needs you today.` : ''}`}
                actions={
                    <button type="button" className={primary} onClick={() => setAdding(true)}>
                        <Plus className="h-4 w-4" aria-hidden /> Add task
                    </button>
                }
            />

            {isLoading ? (
                <div className="space-y-6">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[112px] rounded-[14px]" />)}</div>
                    <div className="grid gap-6 lg:grid-cols-3"><Skeleton className="h-96 rounded-[14px] lg:col-span-2" /><Skeleton className="h-96 rounded-[14px]" /></div>
                </div>
            ) : (
                <>
                    <KpiRow>
                        <Kpi label="Needs you" icon={Inbox} value={needsYou.length} attention={redNeeds}
                            caption={acceptCount ? `${acceptCount} to accept` : needsYou.length ? 'Each shows its next step' : 'Nothing waiting'} />
                        <Kpi label="On track" icon={CircleDot} value={onTrack.length} caption="Moving, nothing late" />
                        <Kpi label="Due in 7 days" icon={CalendarClock} value={dueSoon} caption={dueSoon ? 'Deadlines coming up' : 'No deadlines this week'} />
                        <Kpi label="Done this week" icon={Sparkles} value={doneThisWeek.length} caption={doneThisWeek.length ? 'Last 7 days' : 'Nothing finished yet'} />
                    </KpiRow>

                    {openCount === 0 ? (
                        <Panel icon={Inbox} title="Needs you" id="needs-you">
                            <div className="px-6 py-14 text-center">
                                <CheckCircle2 className="mx-auto h-8 w-8 text-ink-faint" aria-hidden />
                                <p className="mt-2 text-[16px] font-semibold text-ink dark:text-slate-100">Nothing assigned to you right now</p>
                                <p className="mt-1 text-[14px] text-ink-muted dark:text-slate-400">New tasks for you appear here, ready to accept.</p>
                                <div className="mt-4 flex flex-wrap justify-center gap-2">
                                    <button type="button" className={primary} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden /> Add a task</button>
                                    <Link to="/tasks" className={secondary}>Open the task board</Link>
                                </div>
                            </div>
                        </Panel>
                    ) : (
                        <div className="grid items-start gap-6 lg:grid-cols-3">
                            <Panel icon={Inbox} title="Needs you" id="needs-you" className="lg:col-span-2"
                                note={needsYou.length ? 'Most pressing first' : undefined}>
                                {needsYou.length ? (
                                    <ul className="divide-y divide-line dark:divide-slate-800">
                                        {needsYou.map(({ task, why }) => (
                                            <NeedsYouItem key={task.id} task={task} why={why} waitingOn={waiting.get(task.id) ?? 0} actions={actionsFor(task, why)} />
                                        ))}
                                    </ul>
                                ) : (
                                    <div className="px-6 py-12 text-center">
                                        <CheckCircle2 className="mx-auto h-8 w-8 text-done dark:text-emerald-400" aria-hidden />
                                        <p className="mt-2 text-[16px] font-semibold text-ink dark:text-slate-100">Nothing is waiting on you</p>
                                        <p className="mt-1 text-[14px] text-ink-muted dark:text-slate-400">Keep your on-track tasks moving. Open one to report progress.</p>
                                    </div>
                                )}
                            </Panel>

                            <div className="min-w-0 space-y-6">
                                <Panel icon={CircleDot} title="On track" id="on-track" note={onTrack.length ? 'Tap to update' : undefined}>
                                    {onTrack.length ? (
                                        <ul className="divide-y divide-line dark:divide-slate-800">
                                            {onTrack.map(({ task, why }) => (
                                                <OnTrackRow key={task.id} task={task} waitingOn={waiting.get(task.id) ?? 0}
                                                    open={openRow === task.id} onToggle={() => setOpenRow(r => r === task.id ? null : task.id)}
                                                    actions={actionsFor(task, why)} />
                                            ))}
                                        </ul>
                                    ) : <p className="px-5 py-6 text-[14px] text-ink-muted dark:text-slate-400">Everything open needs you first.</p>}
                                </Panel>

                                <Panel icon={CheckCircle2} title="Finished this week" id="done">
                                    {doneThisWeek.length ? (
                                        <ul className="divide-y divide-line dark:divide-slate-800">
                                            {doneThisWeek.map(t => (
                                                <li key={t.id} className="flex items-center gap-2.5 px-5 py-3 text-[14px]">
                                                    <CheckCircle2 className="h-4 w-4 shrink-0 text-done dark:text-emerald-400" aria-hidden />
                                                    <span className="min-w-0 flex-1 truncate text-ink dark:text-slate-200">{t.title}</span>
                                                    <span className="shrink-0 text-[13px] text-ink-muted dark:text-slate-400">
                                                        {new Date(t.completed_at!).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : <p className="px-5 py-6 text-[14px] text-ink-muted dark:text-slate-400">Tasks you finish show here for a week.</p>}
                                </Panel>
                            </div>
                        </div>
                    )}
                </>
            )}

            <CreateTaskModal open={adding} onClose={() => setAdding(false)} forSelf />
            {mover.dialog}
        </div>
    );
}
