import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { CheckCircle2, Clock, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog-shell';
import { formatDate, formatRelativeTime } from '@/lib/utils';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useCreateApproval, useProjectCloseOutRequest } from '@/features/approvals/hooks/useApprovals';
import CloseOutSummary from './CloseOutSummary';
import { useCan } from '@/hooks/usePermissions';
import { useProjectReadiness } from '../hooks/useProjectReadiness';
import type { Project } from '../hooks/useProjects';

/**
 * Closing a project is a request, not a switch: the person running it asks,
 * a project lead or admin checks and approves, and only then does the project
 * move to Completed. This explains that, shows what is still open, and
 * collects a handover note for the reviewer.
 */

const primaryBtn = 'bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white';

export function CloseOutDialog({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
    const { user } = useAuth();
    const create = useCreateApproval();
    const { can } = useCan();
    const { data: readiness } = useProjectReadiness(project.id, open);
    const [note, setNote] = useState('');
    const showMoney = can('money.view', project);
    const gaps = [...(readiness?.gaps ?? []), ...(showMoney ? readiness?.moneyGaps ?? [] : [])];

    const submit = async () => {
        if (!user) return;
        if (gaps.length && !note.trim()) { toast.error('Some things are still open. Add a note saying why it can close anyway.'); return; }
        try {
            const facts = readiness
                ? `${readiness.tasks.total - readiness.tasks.open} of ${readiness.tasks.total} tasks done, ${readiness.milestones.total - readiness.milestones.open} of ${readiness.milestones.total} milestones done.`
                : '';
            await create.mutateAsync({
                project_id: project.id,
                requester_id: user.id,
                type: 'stage_transition',
                title: `Close out ${project.name}`,
                content: note.trim() || 'Ready to close: all work is done.',
                entity_type: 'project_completion',
                entity_id: project.id,
                comments: facts,
            });
            toast.success('Sent for sign-off. You’ll see the decision on this page.');
            setNote('');
            onClose();
        } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Couldn’t send the request. Try again.');
        }
    };

    return (
        <DialogShell open={open} onClose={onClose} title="Close out this project" className="max-w-xl"
            description="Ask for this project to be signed off as finished and handed over.">
            <div className="space-y-5 p-6">
                <ol className="grid gap-2 text-[13px] text-ink-muted dark:text-slate-400 sm:grid-cols-3">
                    {[
                        ['1', 'You send it', 'with a handover note'],
                        ['2', 'A lead or admin checks', 'what’s open and the costs'],
                        ['3', 'Once approved', 'the project moves to Completed'],
                    ].map(([n, a, b]) => (
                        <li key={n} className="rounded-[10px] border border-line px-3 py-2.5 dark:border-slate-800">
                            <span className="block text-[12px] font-semibold tabular-nums text-ink-muted">Step {n}</span>
                            <span className="block font-medium text-ink dark:text-slate-100">{a}</span>
                            <span className="block">{b}</span>
                        </li>
                    ))}
                </ol>

                <section aria-labelledby="readiness-h">
                    <h3 id="readiness-h" className="text-sm font-semibold text-ink dark:text-slate-100">Before you send it</h3>
                    <p className="text-[12.5px] text-ink-muted dark:text-slate-400">
                        {gaps.length ? 'Some things are still open. You can finish them first, or explain in the note.' : 'Nothing is outstanding.'}
                    </p>
                    <div className="mt-1"><CloseOutSummary projectId={project.id} showMoney={showMoney} /></div>
                </section>

                <div className="space-y-1.5">
                    <label htmlFor="closeout-note" className="block text-sm font-semibold text-ink dark:text-slate-100">
                        Handover note{gaps.length > 0 && <span className="text-blocked dark:text-red-300" aria-hidden> *</span>}
                    </label>
                    <p id="closeout-note-hint" className="text-[12.5px] text-ink-muted dark:text-slate-400">
                        {gaps.length ? 'Required while things are open: say why the project can close anyway.' : 'Optional. What was delivered, and anything the reviewer should know.'}
                    </p>
                    <textarea id="closeout-note" rows={3} value={note} onChange={e => setNote(e.target.value)} aria-describedby="closeout-note-hint"
                        placeholder="e.g. Handed over to the client on 12 Dec. Snag list closed; final invoice sent."
                        className="w-full rounded-[8px] border border-line bg-surface p-3 text-sm text-ink outline-none focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
                </div>

                <div className="flex justify-end gap-2 border-t border-line pt-5 dark:border-slate-800">
                    <Button variant="outline" onClick={onClose}>Not yet</Button>
                    <Button onClick={submit} disabled={create.isPending} className={primaryBtn}>
                        {create.isPending ? 'Sending…' : 'Send for sign-off'}
                    </Button>
                </div>
            </div>
        </DialogShell>
    );
}

/**
 * Where the project's close-out stands, shown under its header: waiting for
 * sign-off, or sent back with the reviewer's reason. Nothing when there is no
 * request, or once the project is completed.
 */
export function CloseOutStatus({ project, onRequestAgain, canRequest }: { project: Project; onRequestAgain: () => void; canRequest: boolean }) {
    const { data: req } = useProjectCloseOutRequest(project.id);
    if (!req || project.status === 'completed') {
        if (req?.status === 'approved' && project.status === 'completed') {
            return (
                <p className="flex items-center gap-2 text-[13px] text-ink-muted dark:text-slate-400">
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    Closed out{req.approver?.name ? ` by ${req.approver.name}` : ''}{req.updated_at ? ` on ${formatDate(req.updated_at)}` : ''}.
                </p>
            );
        }
        return null;
    }

    if (req.status === 'pending') {
        return (
            <div role="status" className="flex flex-col gap-1 rounded-[12px] border border-line bg-surface px-4 py-3 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink dark:text-slate-100">
                    <Clock className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                    Waiting for sign-off to close this project
                </p>
                <p className="text-[12.5px] text-ink-muted dark:text-slate-400">
                    Sent by {req.requester?.name ?? 'someone'} {formatRelativeTime(req.created_at)}. A project lead or admin decides on the Approvals page.
                </p>
            </div>
        );
    }

    if (req.status === 'rejected') {
        return (
            <div role="status" className="rounded-[12px] border border-blocked/30 bg-blocked/5 px-4 py-3 dark:border-red-400/30 dark:bg-red-950/30">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                        <p className="flex items-center gap-2 text-[13.5px] font-semibold text-blocked dark:text-red-300">
                            <Undo2 className="h-4 w-4 shrink-0" aria-hidden /> Close-out sent back
                            {req.approver?.name && <span className="font-normal"> by {req.approver.name}</span>}
                        </p>
                        {req.comments && <p className="mt-1 text-[13px] text-ink dark:text-slate-200">“{req.comments}”</p>}
                    </div>
                    {canRequest && (
                        <Button size="sm" variant="outline" onClick={onRequestAgain} className="shrink-0">Ask again</Button>
                    )}
                </div>
            </div>
        );
    }
    return null;
}
