import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog-shell';
import { cn, formatCurrency } from '@/lib/utils';
import { tx } from '@/features/dashboard/components/tokens';
import {
    COST_CATEGORIES, useCreateProjectCost, useUpdateProjectCost, type CostApproval, type CostInput, type ProjectCost,
} from '../hooks/useProjectCosts';

const primaryBtn = 'bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white';
const fieldCls = 'h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const today = () => new Date().toLocaleDateString('en-CA');

const costSchema = z.object({
    title: z.string().trim().min(1, 'Say what the cost is for, for example "Cement, 200 bags".').max(200, 'Keep it under 200 characters.'),
    amount: z.number({ error: 'Enter the amount in cedis, for example 12500.' }).positive('The amount must be more than zero.'),
    category: z.enum(COST_CATEGORIES.map(c => c.value) as [string, ...string[]]),
    status: z.enum(['spent', 'committed']),
    incurred_on: z.string().min(1, 'Choose the date.'),
    supplier: z.string().max(200).optional(),
    reference: z.string().max(100).optional(),
    task_id: z.string().optional(),
});
type CostForm = z.infer<typeof costSchema>;

/**
 * Add or edit a cost. From a project, the task is optional and chosen from
 * `tasks`; from a task, it is fixed (`taskId`).
 *
 * `signoffLimit` is said up front when this person's large costs wait for
 * sign-off (null when there is no limit or they may approve their own).
 */
export default function CostDialog({ projectId, cost, open, onClose, taskId, tasks, signoffLimit }: {
    projectId: string;
    cost: ProjectCost | null;
    open: boolean;
    onClose: () => void;
    taskId?: string;
    tasks?: { id: string; title: string }[];
    signoffLimit?: number | null;
}) {
    const create = useCreateProjectCost(projectId);
    const update = useUpdateProjectCost(projectId);
    const [saveError, setSaveError] = useState<string | null>(null);
    const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<CostForm>({ resolver: zodResolver(costSchema) });

    // Fill the form each time it opens: blank for a new cost, the entry's values when editing.
    useEffect(() => {
        if (!open) return;
        reset(cost
            ? { title: cost.title, amount: cost.amount, category: cost.category, status: cost.status, incurred_on: cost.incurred_on, supplier: cost.supplier ?? '', reference: cost.reference ?? '', task_id: cost.task_id ?? '' }
            : { title: '', amount: undefined as unknown as number, category: 'materials', status: 'spent', incurred_on: today(), supplier: '', reference: '', task_id: taskId ?? '' });
    }, [open, cost, reset, taskId]);

    const close = () => { setSaveError(null); onClose(); };

    const onSubmit = async (data: CostForm) => {
        setSaveError(null);
        const { task_id, ...rest } = data;
        const input: CostInput = {
            ...rest,
            category: data.category as CostInput['category'],
            supplier: data.supplier?.trim() || null,
            reference: data.reference?.trim() || null,
        };
        // Only send the task when it can be chosen here, so a task-level edit can't move a cost.
        if (taskId && !cost) input.task_id = taskId;
        else if (tasks) input.task_id = task_id || null;
        try {
            const { pending } = cost ? await update.mutateAsync({ id: cost.id, ...input }) : await create.mutateAsync(input);
            if (pending) {
                toast.success(`${cost ? 'Cost updated' : 'Cost added'}. It’s above the sign-off limit, so it counts once approved.`, { duration: 6000 });
            } else {
                toast.success(cost ? 'Cost updated' : 'Cost added');
            }
            close();
        } catch (e) {
            setSaveError(e instanceof Error ? e.message : 'The cost could not be saved. Try again.');
        }
    };

    return (
        <DialogShell open={open} onClose={close} title={cost ? 'Edit cost' : 'Add cost'} description="Fields marked * are required." className="max-w-xl">
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5 p-6">
                <div className="grid gap-5 md:grid-cols-2">
                    <Field id="cost-title" label="What it's for" required error={errors.title?.message} className="md:col-span-2">
                        <input id="cost-title" {...register('title')} placeholder="e.g. Cement, 200 bags" aria-invalid={!!errors.title} className={fieldCls} />
                    </Field>
                    <Field id="cost-amount" label="Amount (GHS)" required error={errors.amount?.message}
                        hint={signoffLimit != null ? `Above ${formatCurrency(signoffLimit)} needs sign-off before it counts.` : undefined}>
                        <input id="cost-amount" type="number" inputMode="decimal" min={0} step="0.01" {...register('amount', { valueAsNumber: true })}
                            aria-invalid={!!errors.amount} aria-describedby={signoffLimit != null ? 'cost-amount-hint' : undefined} className={fieldCls} />
                    </Field>
                    <Field id="cost-category" label="Category" required>
                        <select id="cost-category" {...register('category')} className={fieldCls}>
                            {COST_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select>
                    </Field>
                    {tasks && !taskId && (
                        <Field id="cost-task" label="Task" hint="Optional. The people assigned to it see the costs recorded against it." className="md:col-span-2">
                            <select id="cost-task" {...register('task_id')} aria-describedby="cost-task-hint" className={fieldCls}>
                                <option value="">No particular task</option>
                                {tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
                            </select>
                        </Field>
                    )}
                    <fieldset className="space-y-1.5 md:col-span-2">
                        <legend className="block text-sm font-semibold text-ink dark:text-slate-100">Status</legend>
                        <div className="grid gap-2 sm:grid-cols-2">
                            {([['spent', 'Spent', 'Paid or invoiced. Counts towards actual cost.'], ['committed', 'Committed', 'Ordered or agreed, not yet spent.']] as const).map(([v, label, hint]) => (
                                <label key={v} className="flex cursor-pointer gap-2.5 rounded-[8px] border border-line p-3 has-[:checked]:border-ink dark:border-slate-700 dark:has-[:checked]:border-slate-300">
                                    <input type="radio" value={v} {...register('status')} className="mt-0.5 accent-current" />
                                    <span>
                                        <span className={cn('block text-[13.5px] font-medium', tx.ink)}>{label}</span>
                                        <span className={cn('block text-[12.5px]', tx.muted)}>{hint}</span>
                                    </span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    <Field id="cost-date" label="Date" required error={errors.incurred_on?.message}>
                        <input id="cost-date" type="date" {...register('incurred_on')} className={fieldCls} />
                    </Field>
                    <Field id="cost-supplier" label="Supplier" hint="Optional.">
                        <input id="cost-supplier" {...register('supplier')} placeholder="e.g. Ghacem" aria-describedby="cost-supplier-hint" className={fieldCls} />
                    </Field>
                    <Field id="cost-ref" label="Invoice or PO number" hint="Optional." className="md:col-span-2">
                        <input id="cost-ref" {...register('reference')} aria-describedby="cost-ref-hint" className={fieldCls} />
                    </Field>
                </div>

                {cost?.approval_status === 'rejected' && (
                    <p className={cn('rounded-[8px] border border-line p-3 text-[13px] dark:border-slate-700', tx.muted)}>
                        This cost was sent back{cost.decision_note ? `: “${cost.decision_note}”` : '.'} Saving a change asks for sign-off again.
                    </p>
                )}

                {saveError && (
                    <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {saveError}
                    </div>
                )}

                <div className="flex justify-end gap-2 border-t border-line pt-5 dark:border-slate-800">
                    <Button type="button" variant="outline" onClick={close}>Cancel</Button>
                    <Button type="submit" disabled={isSubmitting} className={primaryBtn}>
                        {isSubmitting ? 'Saving…' : cost ? 'Save changes' : 'Add cost'}
                    </Button>
                </div>
            </form>
        </DialogShell>
    );
}

/** Where a cost stands on sign-off; nothing for an approved one. Neutral: it isn't urgent. */
export function CostApprovalBadge({ status }: { status: CostApproval }) {
    if (status === 'approved') return null;
    return (
        <span className={cn('mt-1 inline-block rounded-[6px] border border-line px-1.5 py-0.5 text-[11.5px] font-medium dark:border-slate-700', tx.muted)}>
            {status === 'pending' ? 'Waiting for sign-off' : 'Sent back'}
        </span>
    );
}

function Field({ id, label, required, hint, error, className, children }: {
    id: string; label: string; required?: boolean; hint?: string; error?: string; className?: string; children: React.ReactNode;
}) {
    return (
        <div className={cn('space-y-1.5', className)}>
            <label htmlFor={id} className="block text-sm font-semibold text-ink dark:text-slate-100">
                {label}{required && <span className="text-blocked dark:text-red-300" aria-hidden> *</span>}
                {required && <span className="sr-only"> (required)</span>}
            </label>
            {hint && <p id={`${id}-hint`} className="text-[12.5px] text-ink-muted dark:text-slate-400">{hint}</p>}
            {children}
            {error && <p id={`${id}-error`} className="text-[12.5px] font-medium text-blocked dark:text-red-300">{error}</p>}
        </div>
    );
}
