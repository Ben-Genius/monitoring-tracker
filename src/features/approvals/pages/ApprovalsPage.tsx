import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { BadgeCheck, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, History, Inbox, Loader2, Search, Undo2, X } from 'lucide-react';

import {
    DECIDE_PERMISSION, HISTORY_PAGE, KIND_LABEL, approvalKind, useApprovalHistory, useApprovalQueue, useApprovalStats, useProcessApproval,
    type Approval, type ApprovalKind,
} from '../hooks/useApprovals';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DialogShell } from '@/components/ui/dialog-shell';
import { PAGE_WIDTH, PageHeader, Kpi, KpiRow, Panel } from '@/components/ui/page-kit';
import { cn, formatDate, formatRelativeTime } from '@/lib/utils';
import { useCompanyStore } from '@/hooks/useCompanyStore';
import { useCompanies } from '@/features/projects/hooks/useProjects';
import { useCan } from '@/hooks/usePermissions';
import CompletionReview from '../components/CompletionReview';
import CloseOutSummary from '@/features/projects/components/CloseOutSummary';
import TaskDetailModal from '@/features/tasks/components/TaskDetailModal';

/**
 * Approvals as a queue. "To review" lists waiting requests oldest first, one
 * line each, so a long queue stays scannable; a request opens in a side panel
 * with everything needed to decide, and after a decision the next one opens.
 * "Decided" is the history, filtered and paged in the database so it stays
 * quick however much builds up.
 */

type View = 'queue' | 'history';
type KindFilter = 'all' | ApprovalKind;

const DAY = 86_400_000;
/** Requests waiting longer than this are flagged: someone is held up. */
const STALE_DAYS = 3;
const QUEUE_STEP = 25;

const waitingDays = (a: Approval) => Math.floor((Date.now() - new Date(a.created_at).getTime()) / DAY);
const waitingLabel = (d: number) => (d === 0 ? 'Today' : d === 1 ? '1 day' : `${d} days`);

/** A request's one-line name, whatever kind it is. */
function titleOf(a: Approval): string {
    if (a.title) return a.title;
    if (approvalKind(a) === 'project_completion') return `Close out ${a.project?.name ?? 'project'}`;
    return a.content?.split('\n')[0]?.slice(0, 120) || KIND_LABEL[approvalKind(a)];
}

function useDebounced<T>(value: T, ms = 300): T {
    const [v, setV] = useState(value);
    useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
    return v;
}

const fieldCls = 'h-10 rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-progress';

export default function ApprovalsPage() {
    const { mightDo } = useCan();
    const { selectedCompanyId } = useCompanyStore();
    const { data: companies = [] } = useCompanies();
    // Whether this person decides anything here; each request is checked again in the panel.
    const canDecide = mightDo('approvals.decide') || mightDo('project.complete') || mightDo('costs.approve');

    const [view, setView] = useState<View>('queue');
    const [openId, setOpenId] = useState<string | null>(null);
    const [openTask, setOpenTask] = useState<string | null>(null);

    // Queue filters (applied on the page).
    const [qSearch, setQSearch] = useState('');
    const [qKind, setQKind] = useState<KindFilter>('all');
    const [qProject, setQProject] = useState('all');
    const [newestFirst, setNewestFirst] = useState(false);
    const [shown, setShown] = useState(QUEUE_STEP);

    // History filters (applied in the database).
    const [hSearch, setHSearch] = useState('');
    const [hKind, setHKind] = useState<KindFilter>('all');
    const [hStatus, setHStatus] = useState<'all' | 'approved' | 'rejected'>('all');
    const [page, setPage] = useState(0);
    const hSearchDebounced = useDebounced(hSearch);

    const { data: queue = [], isLoading } = useApprovalQueue(selectedCompanyId);
    const { data: stats } = useApprovalStats(selectedCompanyId);
    const history = useApprovalHistory({ companyId: selectedCompanyId, status: hStatus, kind: hKind, search: hSearchDebounced, page });

    useEffect(() => { setPage(0); }, [hStatus, hKind, hSearchDebounced, selectedCompanyId]);
    useEffect(() => { setShown(QUEUE_STEP); }, [qSearch, qKind, qProject, newestFirst]);

    const scope = selectedCompanyId === 'all' ? null : companies.find(c => c.id === selectedCompanyId)?.name ?? null;

    const projects = useMemo(() => {
        const m = new Map<string, string>();
        queue.forEach(a => a.project?.name && m.set(a.project_id, a.project.name));
        return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    }, [queue]);

    const filteredQueue = useMemo(() => {
        const q = qSearch.trim().toLowerCase();
        const rows = queue.filter(a =>
            (qKind === 'all' || approvalKind(a) === qKind) &&
            (qProject === 'all' || a.project_id === qProject) &&
            (!q || [titleOf(a), a.project?.name, a.requester?.name, a.content].some(v => v?.toLowerCase().includes(q))));
        return newestFirst ? [...rows].reverse() : rows;
    }, [queue, qSearch, qKind, qProject, newestFirst]);

    const stale = queue.filter(a => waitingDays(a) > STALE_DAYS).length;
    const oldest = queue[0];
    const opened = queue.find(a => a.id === openId) ?? history.data?.rows.find(a => a.id === openId) ?? null;
    const queueFiltered = qSearch || qKind !== 'all' || qProject !== 'all';

    return (
        <div className={cn(PAGE_WIDTH, 'space-y-6 pb-16 animate-fade-in')}>
            <PageHeader
                icon={BadgeCheck}
                title="Approvals"
                scope={scope}
                subtitle={canDecide ? 'Sign off finished tasks, large costs and project close-outs. Oldest requests first.' : 'You can follow requests here. Someone with sign-off permission decides.'}
            />

            <KpiRow>
                <Kpi label="Waiting for a decision" icon={Inbox} value={isLoading ? '–' : queue.length} attention={stale > 0}
                    caption={stale > 0 ? `${stale} waiting more than ${STALE_DAYS} days` : queue.length ? 'None overdue' : 'All clear'} />
                <Kpi label="Oldest request" icon={Clock} value={oldest ? waitingLabel(waitingDays(oldest)) : '–'} attention={!!oldest && waitingDays(oldest) > STALE_DAYS}
                    caption={oldest ? titleOf(oldest) : 'Nothing waiting'} />
                <Kpi label="Approved" icon={CheckCircle2} value={stats?.approved ?? '–'} caption="Last 30 days" />
                <Kpi label="Sent back" icon={Undo2} value={stats?.rejected ?? '–'} caption="Last 30 days" />
            </KpiRow>

            {/* View switch */}
            <div role="tablist" aria-label="Approvals" className="inline-flex rounded-[10px] border border-line bg-surface p-1 dark:border-slate-800 dark:bg-slate-900">
                {([['queue', 'To review', queue.length], ['history', 'Decided', history.data?.total]] as const).map(([id, label, n]) => (
                    <button key={id} role="tab" type="button" aria-selected={view === id} onClick={() => setView(id)}
                        className={cn('flex items-center gap-1.5 rounded-[7px] px-3.5 py-1.5 text-sm font-semibold', focusRing,
                            view === id ? 'bg-ink text-white dark:bg-white dark:text-ink' : 'text-ink-muted hover:text-ink dark:text-slate-400 dark:hover:text-slate-100')}>
                        {label}
                        {n != null && view === id && <span className="tabular-nums opacity-75">{n}</span>}
                        {n != null && view !== id && id === 'queue' && n > 0 && <span className="tabular-nums opacity-75">{n}</span>}
                    </button>
                ))}
            </div>

            {view === 'queue' ? (
                <Panel icon={Inbox} title="To review" id="queue"
                    note={queueFiltered ? `${filteredQueue.length} of ${queue.length}` : `${queue.length} waiting`}>
                    {/* Filters */}
                    <div className="flex flex-col gap-2 border-b border-line px-5 py-3 dark:border-slate-800 md:flex-row md:items-center">
                        <SearchBox value={qSearch} onChange={setQSearch} placeholder="Search requests, projects or people" />
                        <div className="flex flex-wrap gap-2">
                            <KindSelect value={qKind} onChange={setQKind} id="q-kind" />
                            {projects.length > 1 && (
                                <select aria-label="Project" value={qProject} onChange={e => setQProject(e.target.value)} className={cn(fieldCls, 'max-w-[220px]')}>
                                    <option value="all">All projects</option>
                                    {projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                                </select>
                            )}
                            <select aria-label="Order" value={newestFirst ? 'new' : 'old'} onChange={e => setNewestFirst(e.target.value === 'new')} className={fieldCls}>
                                <option value="old">Oldest first</option>
                                <option value="new">Newest first</option>
                            </select>
                        </div>
                    </div>

                    {isLoading ? (
                        <div className="space-y-2 p-5">{[1, 2, 3, 4].map(i => <Skeleton key={i} className="h-14 rounded-[10px]" />)}</div>
                    ) : filteredQueue.length === 0 ? (
                        <Empty
                            title={queueFiltered ? 'No requests match' : 'Nothing waiting'}
                            body={queueFiltered ? 'Try another search or clear the filters.' : 'Finished tasks and project close-outs sent for sign-off will appear here.'}
                            action={queueFiltered ? () => { setQSearch(''); setQKind('all'); setQProject('all'); } : undefined}
                        />
                    ) : (
                        <>
                            <ul className="divide-y divide-line dark:divide-slate-800">
                                {filteredQueue.slice(0, shown).map(a => <QueueRow key={a.id} a={a} onOpen={() => setOpenId(a.id)} />)}
                            </ul>
                            {filteredQueue.length > shown && (
                                <div className="border-t border-line p-3 text-center dark:border-slate-800">
                                    <Button variant="ghost" size="sm" onClick={() => setShown(s => s + QUEUE_STEP)}>
                                        Show {Math.min(QUEUE_STEP, filteredQueue.length - shown)} more of {filteredQueue.length - shown}
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </Panel>
            ) : (
                <Panel icon={History} title="Decided" id="history" note={history.data ? `${history.data.total} decisions` : undefined}>
                    <div className="flex flex-col gap-2 border-b border-line px-5 py-3 dark:border-slate-800 md:flex-row md:items-center">
                        <SearchBox value={hSearch} onChange={setHSearch} placeholder="Search titles, notes and decisions" />
                        <div className="flex flex-wrap gap-2">
                            <KindSelect value={hKind} onChange={setHKind} id="h-kind" />
                            <select aria-label="Decision" value={hStatus} onChange={e => setHStatus(e.target.value as typeof hStatus)} className={fieldCls}>
                                <option value="all">All decisions</option>
                                <option value="approved">Approved</option>
                                <option value="rejected">Sent back</option>
                            </select>
                        </div>
                    </div>

                    {history.isLoading ? (
                        <div className="space-y-2 p-5">{[1, 2, 3].map(i => <Skeleton key={i} className="h-14 rounded-[10px]" />)}</div>
                    ) : history.isError ? (
                        <Empty title="History couldn’t load" body="Check your connection and try again." />
                    ) : !history.data?.rows.length ? (
                        <Empty title="No decisions found" body={hSearch || hKind !== 'all' || hStatus !== 'all' ? 'Try another search or clear the filters.' : 'Decisions appear here once requests are approved or sent back.'} />
                    ) : (
                        <>
                            <ul className={cn('divide-y divide-line dark:divide-slate-800', history.isFetching && 'opacity-60')}>
                                {history.data.rows.map(a => <HistoryRow key={a.id} a={a} onOpen={() => setOpenId(a.id)} />)}
                            </ul>
                            <Pager page={page} total={history.data.total} onPage={setPage} />
                        </>
                    )}
                </Panel>
            )}

            <ReviewPanel
                approval={opened}
                queue={filteredQueue}
                onClose={() => setOpenId(null)}
                onNavigate={setOpenId}
                onOpenTask={setOpenTask}
            />
            <TaskDetailModal taskId={openTask} open={!!openTask} onClose={() => setOpenTask(null)} onOpenTask={setOpenTask} />
        </div>
    );
}

// --- Rows ---

function Meta({ a, extra }: { a: Approval; extra?: string }) {
    return (
        <span className="block truncate text-[12.5px] text-ink-muted dark:text-slate-400">
            {[KIND_LABEL[approvalKind(a)], a.project?.name, a.requester?.name && `from ${a.requester.name}`, extra].filter(Boolean).join(' · ')}
        </span>
    );
}

function QueueRow({ a, onOpen }: { a: Approval; onOpen: () => void }) {
    const d = waitingDays(a);
    const late = d > STALE_DAYS;
    return (
        <li>
            <button type="button" onClick={onOpen} className={cn('flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-paper dark:hover:bg-slate-800/60', focusRing, '-outline-offset-2')}>
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-ink dark:text-slate-100">{titleOf(a)}</span>
                    <Meta a={a} />
                </span>
                <span className={cn('shrink-0 text-right text-[12.5px] tabular-nums', late ? 'font-semibold text-blocked dark:text-red-300' : 'text-ink-muted dark:text-slate-400')}
                    title={`Sent ${formatDate(a.created_at)}`}>
                    {d === 0 ? 'Today' : `Waiting ${waitingLabel(d)}`}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
            </button>
        </li>
    );
}

function HistoryRow({ a, onOpen }: { a: Approval; onOpen: () => void }) {
    const approved = a.status === 'approved';
    const decided = a.updated_at ?? a.created_at;
    return (
        <li>
            <button type="button" onClick={onOpen} className={cn('flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-paper dark:hover:bg-slate-800/60', focusRing, '-outline-offset-2')}>
                {approved
                    ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-label="Approved" />
                    : <Undo2 className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-label="Sent back" />}
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium text-ink dark:text-slate-100">{titleOf(a)}</span>
                    <Meta a={a} />
                    {a.comments && <span className="mt-0.5 block truncate text-[12.5px] text-ink-muted dark:text-slate-400">“{a.comments}”</span>}
                </span>
                <span className="shrink-0 text-right text-[12.5px] text-ink-muted dark:text-slate-400">
                    <span className="block font-medium text-ink dark:text-slate-200">{approved ? 'Approved' : 'Sent back'}</span>
                    <span className="block">{a.approver?.name ? `${a.approver.name} · ` : ''}{formatDate(decided)}</span>
                </span>
            </button>
        </li>
    );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
    return (
        <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)}
                className={cn(fieldCls, 'w-full pl-9')} />
        </div>
    );
}

function KindSelect({ value, onChange, id }: { value: KindFilter; onChange: (v: KindFilter) => void; id: string }) {
    return (
        <select id={id} aria-label="Kind of request" value={value} onChange={e => onChange(e.target.value as KindFilter)} className={fieldCls}>
            <option value="all">All kinds</option>
            <option value="task">{KIND_LABEL.task}</option>
            <option value="project_completion">{KIND_LABEL.project_completion}</option>
            <option value="cost">{KIND_LABEL.cost}</option>
            <option value="other">{KIND_LABEL.other}</option>
        </select>
    );
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
    const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE));
    if (pages <= 1) return null;
    const from = page * HISTORY_PAGE + 1;
    const to = Math.min(total, from + HISTORY_PAGE - 1);
    return (
        <nav aria-label="History pages" className="flex items-center justify-between border-t border-line px-5 py-3 text-[13px] text-ink-muted dark:border-slate-800 dark:text-slate-400">
            <span className="tabular-nums">{from}–{to} of {total}</span>
            <span className="flex gap-1.5">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onPage(page - 1)} className="gap-1"><ChevronLeft className="h-4 w-4" aria-hidden /> Newer</Button>
                <Button variant="outline" size="sm" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="gap-1">Older <ChevronRight className="h-4 w-4" aria-hidden /></Button>
            </span>
        </nav>
    );
}

function Empty({ title, body, action }: { title: string; body: string; action?: () => void }) {
    return (
        <div className="px-5 py-14 text-center">
            <p className="text-[14px] font-semibold text-ink dark:text-slate-100">{title}</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-ink-muted dark:text-slate-400">{body}</p>
            {action && <Button variant="outline" size="sm" className="mt-4" onClick={action}>Clear filters</Button>}
        </div>
    );
}

// --- The side panel: everything needed to decide ---

function ReviewPanel({ approval: a, queue, onClose, onNavigate, onOpenTask }: {
    approval: Approval | null; queue: Approval[];
    onClose: () => void; onNavigate: (id: string | null) => void; onOpenTask: (id: string) => void;
}) {
    const process = useProcessApproval();
    const { can } = useCan();
    const [note, setNote] = useState('');
    useEffect(() => { setNote(''); }, [a?.id]);

    if (!a) return <DialogShell open={false} onClose={onClose} title="">{null}</DialogShell>;

    const kind = approvalKind(a);
    const canDecide = can(DECIDE_PERMISSION[kind], a.project);
    const pending = a.status === 'pending';
    const idx = queue.findIndex(q => q.id === a.id);
    const inQueue = pending && idx >= 0;
    const first = a.requester?.name?.split(' ')[0] ?? 'them';

    const decide = async (status: 'approved' | 'rejected') => {
        if (status === 'rejected' && !note.trim()) { toast.error('Say what needs to change before sending it back.'); return; }
        // The next request to show once this one leaves the queue.
        const next = inQueue ? queue[idx + 1] ?? queue[idx - 1] ?? null : null;
        try {
            await process.mutateAsync({ id: a.id, status, comments: note.trim() || (status === 'approved' ? 'Approved.' : undefined) });
            const what = kind === 'project_completion'
                ? status === 'approved' ? 'Project closed out. It now shows as Completed.' : `Sent back. ${first} sees your note on the project.`
                : kind === 'task'
                    ? status === 'approved' ? `Approved. ${first} sees your note on the task.` : `Sent back. The task is open again and ${first} can see why.`
                    : kind === 'cost'
                        ? status === 'approved' ? `Approved. It now counts towards the project’s costs, and ${first} has been told.` : `Sent back. It stays out of the project’s costs, and ${first} sees your note.`
                        : status === 'approved' ? 'Approved.' : 'Sent back.';
            toast.success(next ? `${what} Showing the next request.` : what);
            onNavigate(next?.id ?? null);
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'The decision couldn’t be saved. Try again.');
        }
    };

    return (
        <DialogShell open onClose={onClose} variant="side" className="max-w-2xl" title={titleOf(a)}
            description={[KIND_LABEL[kind], a.project?.name, a.requester?.name && `from ${a.requester.name}`, `sent ${formatRelativeTime(a.created_at)}`].filter(Boolean).join(' · ')}>
            <div className="flex h-full flex-col">
                {inQueue && queue.length > 1 && (
                    <div className="flex items-center justify-between border-b border-line px-6 py-2 text-[12.5px] text-ink-muted dark:border-slate-800 dark:text-slate-400">
                        <span className="tabular-nums">Request {idx + 1} of {queue.length}</span>
                        <span className="flex gap-1">
                            <Button size="sm" variant="ghost" className="h-7 gap-1" disabled={idx === 0} onClick={() => onNavigate(queue[idx - 1].id)}>
                                <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 gap-1" disabled={idx === queue.length - 1} onClick={() => onNavigate(queue[idx + 1].id)}>
                                Next <ChevronRight className="h-4 w-4" aria-hidden />
                            </Button>
                        </span>
                    </div>
                )}

                <div className="flex-1 space-y-5 overflow-y-auto p-6">
                    {!pending && (
                        <div className={cn('rounded-[10px] border px-4 py-3 text-[13px]',
                            a.status === 'approved' ? 'border-line dark:border-slate-800' : 'border-blocked/30 bg-blocked/5 dark:border-red-400/30 dark:bg-red-950/30')}>
                            <p className="font-semibold text-ink dark:text-slate-100">
                                {a.status === 'approved' ? 'Approved' : 'Sent back'}{a.approver?.name ? ` by ${a.approver.name}` : ''} · {formatDate(a.updated_at ?? a.created_at)}
                            </p>
                            {a.comments && <p className="mt-1 text-ink-muted dark:text-slate-300">“{a.comments}”</p>}
                        </div>
                    )}

                    {kind === 'task' && a.entity_id ? (
                        <>
                            <CompletionReview taskId={a.entity_id} onOpenTask={onOpenTask} />
                            {a.content && <p className="text-[13px] text-ink-muted dark:text-slate-400"><span className="font-semibold">Their note:</span> {a.content}</p>}
                        </>
                    ) : kind === 'project_completion' ? (
                        <>
                            <section>
                                <h3 className="text-sm font-semibold text-ink dark:text-slate-100">Handover note</h3>
                                <p className="mt-1 whitespace-pre-wrap rounded-[10px] border border-line bg-paper/50 p-3 text-sm text-ink dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-200">
                                    {a.content || 'No note.'}
                                </p>
                            </section>
                            <section>
                                <h3 className="text-sm font-semibold text-ink dark:text-slate-100">Where the project stands now</h3>
                                <p className="text-[12.5px] text-ink-muted dark:text-slate-400">Live figures, not a snapshot from when it was sent.</p>
                                <CloseOutSummary projectId={a.project_id} showMoney={can('money.view', a.project)} />
                            </section>
                            {pending && <p className="text-[12.5px] text-ink-muted dark:text-slate-400">Approving moves the project to Completed. Sending it back keeps it active and shows your note on the project page.</p>}
                        </>
                    ) : kind === 'cost' ? (
                        <>
                            <p className="whitespace-pre-wrap rounded-[10px] border border-line p-3 text-sm text-ink dark:border-slate-800 dark:text-slate-200">{a.content || 'No details given.'}</p>
                            {pending && <p className="text-[12.5px] text-ink-muted dark:text-slate-400">It’s above the sign-off limit, so it doesn’t count towards the project’s costs until approved. Sent back, it stays out until {first} changes it (which asks again) or removes it.</p>}
                        </>
                    ) : (
                        <p className="whitespace-pre-wrap rounded-[10px] border border-line p-3 text-sm text-ink dark:border-slate-800 dark:text-slate-200">{a.content || 'No details given.'}</p>
                    )}
                </div>

                {pending && canDecide && (
                    <div className="space-y-3 border-t border-line bg-surface p-5 dark:border-slate-800 dark:bg-slate-900">
                        <label htmlFor="decision-note" className="block text-sm font-semibold text-ink dark:text-slate-100">Note for {first}</label>
                        <textarea id="decision-note" rows={2} value={note} onChange={e => setNote(e.target.value)} aria-describedby="decision-note-hint"
                            placeholder={kind === 'project_completion' ? 'e.g. Approved. Or: Close the two open snags first.' : kind === 'cost' ? 'e.g. Approved. Or: Get a second quote first.' : 'e.g. Approved. Or: The delivery note isn’t signed. Attach the signed copy.'}
                            className="w-full rounded-[8px] border border-line bg-surface p-3 text-sm text-ink outline-none focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p id="decision-note-hint" className="text-[12.5px] text-ink-muted dark:text-slate-400">Required to send it back.</p>
                            <span className="flex gap-2">
                                <Button variant="outline" disabled={process.isPending} onClick={() => decide('rejected')} className="gap-1.5">
                                    <X className="h-4 w-4" aria-hidden /> Send back
                                </Button>
                                <Button disabled={process.isPending} onClick={() => decide('approved')} className="gap-1.5 bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900">
                                    {process.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                                    {kind === 'project_completion' ? 'Approve and close' : 'Approve'}
                                </Button>
                            </span>
                        </div>
                    </div>
                )}
                {pending && !canDecide && (
                    <p className="border-t border-line p-5 text-[13px] text-ink-muted dark:border-slate-800 dark:text-slate-400">Waiting for someone with permission to sign this off.</p>
                )}
            </div>
        </DialogShell>
    );
}
