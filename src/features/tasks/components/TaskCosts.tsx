import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useCan } from '@/hooks/usePermissions';
import {
    CATEGORY_LABEL, useCostSignoffLimit, useDeleteProjectCost, useTaskCosts, type ProjectCost,
} from '@/features/projects/hooks/useProjectCosts';
import CostDialog, { CostApprovalBadge } from '@/features/projects/components/CostDialog';

/**
 * Costs recorded against a task. The people assigned to it add them here
 * (the "Task assignee" permission) and see only these, not the project's
 * budget or other costs. Owners and leads see and correct them here too, and
 * on the project's Costs tab.
 */
export default function TaskCosts({ taskId, projectId, assigneeId }: { taskId: string; projectId: string; assigneeId: string | null }) {
    const { user } = useAuth();
    const { can, canOnTask } = useCan();
    const { data: costs = [], isLoading } = useTaskCosts(taskId);
    const { data: limit = null } = useCostSignoffLimit();
    const remove = useDeleteProjectCost(projectId);
    const [editing, setEditing] = useState<ProjectCost | 'new' | null>(null);
    const [confirmingId, setConfirmingId] = useState<string | null>(null);

    // What the permission check needs: the project's owner, company and team, and the task's helpers.
    const { data: ctx } = useQuery({
        queryKey: ['task-costs', 'context', taskId, projectId],
        queryFn: async () => {
            const [p, a] = await Promise.all([
                supabase.from('projects').select('engineer_id, company_id, members:project_members(user_id)').eq('id', projectId).maybeSingle(),
                supabase.from('task_assignees').select('user_id').eq('task_id', taskId),
            ]);
            return {
                project: (p.data ?? null) as { engineer_id: string | null; company_id: string | null; members: { user_id: string }[] } | null,
                helpers: (a.data ?? []) as { user_id: string }[],
            };
        },
    });
    const project = ctx?.project ?? null;
    const task = { assignee_id: assigneeId, assignees: ctx?.helpers ?? [] };

    const canAdd = canOnTask('costs.record', project, task);
    const managesAll = can('costs.record', project);
    const canChange = (c: ProjectCost) => managesAll || (c.created_by === user?.id && canAdd);
    const signoff = can('costs.approve', project) ? null : limit;

    if (!project || (!canAdd && costs.length === 0)) return null;

    const counted = costs.filter(c => c.approval_status === 'approved').reduce((s, c) => s + c.amount, 0);
    const waiting = costs.filter(c => c.approval_status === 'pending');

    const del = (c: ProjectCost) => remove.mutate(c.id, {
        onSuccess: () => { toast.success(`${c.title} removed`); setConfirmingId(null); },
        onError: e => { toast.error(e.message); setConfirmingId(null); },
    });

    return (
        <section className="space-y-2.5" aria-labelledby={`task-costs-${taskId}`}>
            <div className="flex items-center justify-between gap-3">
                <h3 id={`task-costs-${taskId}`} className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-slate-200">
                    <Receipt className="h-4 w-4 text-ink-muted" aria-hidden /> Costs
                </h3>
                {costs.length > 0 && (
                    <span className="text-xs font-semibold tabular-nums text-ink-muted">
                        {formatCurrency(counted)} counted{waiting.length > 0 ? ` · ${waiting.length} waiting for sign-off` : ''}
                    </span>
                )}
            </div>

            {isLoading ? (
                <p className="text-sm text-ink-muted">Loading costs…</p>
            ) : costs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-3 text-sm text-ink-muted dark:border-slate-700">
                    Spent money on this task? Record it here so it goes into the project’s costs.
                    {signoff !== null && ` Costs above ${formatCurrency(signoff)} need sign-off before they count.`}
                </p>
            ) : (
                <ul className="divide-y divide-line rounded-xl border border-line dark:divide-slate-800 dark:border-slate-800">
                    {costs.map(c => (
                        <li key={c.id} className="px-3 py-2.5">
                            <div className="flex items-start gap-3">
                                <div className="min-w-0 flex-1">
                                    <p className="text-[14px] font-medium text-ink dark:text-slate-100">{c.title}</p>
                                    <p className="mt-0.5 text-[12.5px] text-ink-muted">
                                        {[CATEGORY_LABEL[c.category], c.status === 'committed' ? 'Committed' : null, c.supplier, formatDate(c.incurred_on), c.creator?.name && `by ${c.creator.name}`]
                                            .filter(Boolean).join(' · ')}
                                    </p>
                                    {c.approval_status === 'rejected' && (
                                        <p className="mt-0.5 text-[12.5px] text-ink-muted">
                                            Sent back{c.decision_note ? `: “${c.decision_note}”` : '.'} Change it to ask again, or remove it.
                                        </p>
                                    )}
                                </div>
                                <div className="text-right">
                                    <p className={cn('text-[14px] font-semibold tabular-nums', c.approval_status === 'approved' ? 'text-ink dark:text-slate-100' : 'text-ink-muted line-through decoration-1')}
                                        title={c.approval_status === 'approved' ? undefined : 'Not counted until approved'}>
                                        {formatCurrency(c.amount)}
                                    </p>
                                    <CostApprovalBadge status={c.approval_status} />
                                </div>
                            </div>
                            {canChange(c) && (confirmingId === c.id ? (
                                <div role="alertdialog" aria-label={`Remove ${c.title}?`} className="mt-1.5 flex items-center justify-end gap-2">
                                    <span className="text-[13px] font-medium text-ink dark:text-slate-100">Remove this cost?</span>
                                    <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirmingId(null)} disabled={remove.isPending}>Cancel</Button>
                                    <Button size="sm" variant="destructive" className="h-8" onClick={() => del(c)} disabled={remove.isPending} autoFocus>
                                        {remove.isPending ? 'Removing…' : 'Remove'}
                                    </Button>
                                </div>
                            ) : (
                                <div className="mt-1 flex justify-end gap-1">
                                    <button type="button" onClick={() => setEditing(c)} aria-label={`Edit ${c.title}`}
                                        className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] font-medium text-ink-muted hover:bg-paper hover:text-ink dark:hover:bg-slate-800">
                                        <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                                    </button>
                                    <button type="button" onClick={() => setConfirmingId(c.id)} aria-label={`Remove ${c.title}`}
                                        className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] font-medium text-ink-muted hover:bg-paper hover:text-ink dark:hover:bg-slate-800">
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                                    </button>
                                </div>
                            ))}
                        </li>
                    ))}
                </ul>
            )}

            {canAdd && (
                <Button size="sm" variant="outline" onClick={() => setEditing('new')} className="gap-1.5">
                    <Plus className="h-4 w-4" aria-hidden /> Add cost
                </Button>
            )}

            <CostDialog projectId={projectId} taskId={taskId} cost={editing === 'new' ? null : editing}
                open={editing !== null} onClose={() => setEditing(null)} signoffLimit={signoff} />
        </section>
    );
}
