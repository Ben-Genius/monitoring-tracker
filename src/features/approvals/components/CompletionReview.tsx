import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
    AlertTriangle, CalendarCheck, CalendarClock, CheckCircle2, ExternalLink, FileText, Image as ImageIcon,
    Link2, ListChecks, MessageSquare, Paperclip, Timer, User,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { supabase } from '@/lib/supabase';
import { cn, formatRelativeTime } from '@/lib/utils';
import { openEvidence, type Evidence } from '@/features/tasks/hooks/useEvidence';

/**
 * Everything a lead needs to accept or decline a finished task, in one place:
 * what the task was, whether it was done on time, the owner's completion
 * report with its proof (photos shown inline), the checklist, and the recent
 * updates. Read with the viewer's own access (row-level security).
 */

interface ReviewTask {
    id: string;
    title: string;
    description: string | null;
    stage: string;
    priority: string | null;
    is_urgent: boolean | null;
    due_date: string | null;
    started_at: string | null;
    completed_at: string | null;
    created_at: string;
    progress_percent: number | null;
    assignee: { name: string } | null;
}
interface ReviewComment {
    id: string;
    comment: string;
    kind: 'comment' | 'status_update' | 'nudge' | null;
    to_stage: string | null;
    progress_percent: number | null;
    evidence: Evidence[] | null;
    created_at: string;
    user: { name: string } | null;
}

function useCompletionReview(taskId: string) {
    return useQuery({
        queryKey: ['completion-review', taskId],
        queryFn: async () => {
            const [taskR, commentsR, stepsR] = await Promise.all([
                supabase.from('tasks')
                    .select('id, title, description, stage, priority, is_urgent, due_date, started_at, completed_at, created_at, progress_percent, assignee:users!tasks_assignee_id_fkey(name)')
                    .eq('id', taskId).maybeSingle(),
                supabase.from('task_comments')
                    .select('id, comment, kind, to_stage, progress_percent, evidence, created_at, user:users(name)')
                    .eq('task_id', taskId).order('created_at', { ascending: false }).limit(30),
                supabase.from('subtasks').select('is_completed').eq('task_id', taskId).is('archived_at', null),
            ]);
            if (taskR.error) throw taskR.error;
            const comments = (commentsR.data ?? []) as unknown as ReviewComment[];
            const steps = (stepsR.data ?? []) as { is_completed: boolean }[];
            return {
                task: taskR.data as unknown as ReviewTask | null,
                comments,
                report: comments.find(c => c.kind === 'status_update' && c.to_stage === 'completed') ?? null,
                proof: comments.flatMap(c => c.evidence ?? []),
                steps: { done: steps.filter(s => s.is_completed).length, total: steps.length },
            };
        },
        enabled: !!taskId,
        staleTime: 30_000,
    });
}

const DAY = 86_400_000;
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
const fmt = (iso: string) => day(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function timing(t: ReviewTask) {
    if (!t.due_date) return { label: 'No deadline', late: false };
    const doneOn = t.completed_at ? day(t.completed_at) : new Date();
    const due = day(t.due_date);
    const diff = Math.floor((new Date(doneOn.toDateString()).getTime() - due.getTime()) / DAY);
    if (diff > 0) return { label: `${diff} ${diff === 1 ? 'day' : 'days'} late`, late: true };
    if (diff === 0) return { label: 'On the due date', late: false };
    return { label: `${-diff} ${diff === -1 ? 'day' : 'days'} early`, late: false };
}

function duration(t: ReviewTask) {
    const start = t.started_at ?? t.created_at;
    if (!t.completed_at) return null;
    const days = Math.max(0, Math.round((day(t.completed_at).getTime() - day(start).getTime()) / DAY));
    return days === 0 ? 'Same day' : `${days} ${days === 1 ? 'day' : 'days'}`;
}

function Fact({ icon: I, label, value, note, attention }: { icon: typeof User; label: string; value: string; note?: string; attention?: boolean }) {
    return (
        <div className="min-w-0 rounded-[10px] border border-line bg-surface px-3 py-2.5 dark:border-slate-800 dark:bg-slate-900">
            <dt className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                <I className={cn('h-3.5 w-3.5', attention && 'text-blocked dark:text-red-300')} aria-hidden />{label}
            </dt>
            <dd className="mt-0.5 truncate text-sm font-semibold text-slate-900 dark:text-slate-100">{value}</dd>
            {note && <dd className={cn('truncate text-[12px] font-medium', attention ? 'text-blocked dark:text-red-300' : 'text-slate-500 dark:text-slate-400')}>{note}</dd>}
        </div>
    );
}

/** Image proof shown inline (short-lived signed links); other files as chips. */
function ProofGrid({ proof }: { proof: Evidence[] }) {
    const images = proof.filter((e): e is Extract<Evidence, { kind: 'file' }> => e.kind === 'file' && e.type?.startsWith('image/'));
    const others = proof.filter(e => !(e.kind === 'file' && e.type?.startsWith('image/')));
    const [urls, setUrls] = useState<Record<string, string>>({});

    useEffect(() => {
        let alive = true;
        if (!images.length) return;
        supabase.storage.from('task-evidence').createSignedUrls(images.map(i => i.path), 600).then(({ data }) => {
            if (!alive || !data) return;
            setUrls(Object.fromEntries(data.filter(d => d.signedUrl && d.path).map(d => [d.path as string, d.signedUrl])));
        });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [images.map(i => i.path).join('|')]);

    const open = (e: Evidence) => openEvidence(e).catch(err => toast.error(`Couldn’t open it: ${err.message}`));

    return (
        <div className="space-y-2.5">
            {images.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {images.map(img => (
                        <button key={img.path} type="button" onClick={() => open(img)} title={img.name}
                            className="group relative aspect-[4/3] overflow-hidden rounded-[10px] border border-line bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-slate-800 dark:bg-slate-800">
                            {urls[img.path]
                                ? <img src={urls[img.path]} alt={img.name} className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]" />
                                : <span className="flex h-full w-full items-center justify-center"><ImageIcon className="h-6 w-6 text-slate-400" aria-hidden /></span>}
                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-2 py-1 text-left text-[11px] font-medium text-white">{img.name}</span>
                        </button>
                    ))}
                </div>
            )}
            {others.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {others.map((e, i) => (
                        <li key={i}>
                            <button type="button" onClick={() => open(e)}
                                className="inline-flex max-w-[18rem] items-center gap-1.5 rounded-[8px] border border-line bg-surface px-2.5 py-1.5 text-[13px] font-medium text-slate-800 hover:bg-paper dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800">
                                {e.kind === 'link' ? <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden /> : <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />}
                                <span className="truncate">{e.name}</span>
                                {e.kind === 'file' && <span className="shrink-0 text-slate-400">{(e.size / 1024 / 1024).toFixed(1)} MB</span>}
                                <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

export default function CompletionReview({ taskId, onOpenTask }: { taskId: string; onOpenTask?: (id: string) => void }) {
    const { data, isLoading, isError } = useCompletionReview(taskId);

    if (isLoading) return <div className="h-40 animate-pulse rounded-xl bg-paper dark:bg-slate-800/50" aria-label="Loading the task" />;
    if (isError || !data?.task) {
        return <p className="rounded-xl border border-line bg-paper/60 p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-300">The task for this request can’t be shown. It may have been deleted, or you may not have access to it.</p>;
    }

    const { task, report, proof, steps, comments } = data;
    const when = timing(task);
    const took = duration(task);
    const updates = comments.filter(c => c.id !== report?.id).slice(0, 4);
    const stillDone = task.stage === 'completed';

    return (
        <div className="space-y-4">
            {/* The task */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                    <p className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Task to sign off</p>
                    <h4 className="mt-0.5 text-base font-bold leading-snug text-slate-900 dark:text-slate-50">
                        {task.is_urgent && <AlertTriangle className="mr-1.5 inline h-4 w-4 -translate-y-px text-blocked" aria-label="Urgent" />}
                        {task.title}
                    </h4>
                    {task.description && <p className="mt-1 line-clamp-3 text-sm text-slate-600 dark:text-slate-300">{task.description}</p>}
                </div>
                {onOpenTask && (
                    <button type="button" onClick={() => onOpenTask(task.id)}
                        className="inline-flex shrink-0 items-center gap-1 self-start text-[13px] font-semibold text-slate-700 underline-offset-2 hover:underline dark:text-slate-200">
                        Open full task <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </button>
                )}
            </div>

            {!stillDone && (
                <p className="flex items-center gap-2 rounded-[10px] border border-line bg-paper/60 px-3 py-2 text-[13px] text-slate-700 dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-200">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-blocked" aria-hidden />
                    This task is no longer marked done (now: {task.stage.replace(/_/g, ' ')}). Check with the owner before approving.
                </p>
            )}

            {/* Key facts */}
            <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Fact icon={User} label="Done by" value={task.assignee?.name ?? 'No owner'} />
                <Fact icon={CalendarClock} label="Due" value={task.due_date ? fmt(task.due_date) : 'No deadline'}
                    note={task.completed_at ? `Finished ${fmt(task.completed_at)}` : undefined} />
                <Fact icon={CalendarCheck} label="Timing" value={when.label} attention={when.late}
                    note={took ? `Took ${took.toLowerCase()}` : undefined} />
                <Fact icon={ListChecks} label="Checklist" value={steps.total ? `${steps.done} of ${steps.total} done` : 'No checklist'}
                    attention={steps.total > 0 && steps.done < steps.total} note={steps.total > 0 && steps.done < steps.total ? 'Some steps still open' : undefined} />
            </dl>

            {/* Completion report and proof */}
            <section className="space-y-2.5 rounded-xl border border-line bg-paper/50 p-4 dark:border-slate-800 dark:bg-slate-800/30" aria-label="Completion report">
                <div className="flex items-center justify-between gap-2">
                    <h5 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        <CheckCircle2 className="h-4 w-4 text-slate-500" aria-hidden /> Completion report
                    </h5>
                    {report && <span className="text-[12px] text-slate-500 dark:text-slate-400">{report.user?.name ?? 'Owner'} · {formatRelativeTime(report.created_at)}</span>}
                </div>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {report?.comment?.trim() || 'The owner didn’t write a note when finishing.'}
                </p>
                <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                        <Paperclip className="h-3.5 w-3.5" aria-hidden /> Proof ({proof.length})
                    </p>
                    {proof.length
                        ? <ProofGrid proof={proof} />
                        : <p className="flex items-center gap-1.5 text-[13px] font-medium text-blocked dark:text-red-300"><AlertTriangle className="h-3.5 w-3.5" aria-hidden />No proof was attached.</p>}
                </div>
            </section>

            {/* Recent updates */}
            {updates.length > 0 && (
                <section aria-label="Earlier updates">
                    <h5 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-slate-700 dark:text-slate-200">
                        <MessageSquare className="h-3.5 w-3.5 text-slate-500" aria-hidden /> Earlier updates
                    </h5>
                    <ol className="space-y-2">
                        {updates.map(c => (
                            <li key={c.id} className="flex gap-2 text-[13px]">
                                <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                                <p className="min-w-0 text-slate-700 dark:text-slate-300">
                                    <span className="font-semibold text-slate-900 dark:text-slate-100">{c.user?.name ?? 'Someone'}</span>
                                    {c.to_stage && <span className="text-slate-500"> moved it to {c.to_stage.replace(/_/g, ' ')}</span>}
                                    {c.progress_percent != null && c.to_stage !== 'completed' && <span className="text-slate-500"> ({c.progress_percent}%)</span>}
                                    {c.comment && <>: <span className="break-words">{c.comment}</span></>}
                                    <span className="ml-1 text-slate-400">· {formatRelativeTime(c.created_at)}</span>
                                </p>
                            </li>
                        ))}
                    </ol>
                </section>
            )}
        </div>
    );
}
