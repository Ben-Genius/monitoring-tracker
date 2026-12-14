import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Info } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog-shell';
import { cn } from '@/lib/utils';
import { useCan } from '@/hooks/usePermissions';
import { useCompanies, useUpdateProject, type CreateProjectInput, type Project } from '../hooks/useProjects';
import { SERVICE_TYPES, STATUS_LABEL } from '../utils/projectRow';

/**
 * Editing a project's details. What each person may change follows the
 * database rules: completing or reopening is for leads and admins (others use
 * close-out), moving company is for admins, and on projects mirrored from
 * Baserow the fields Baserow owns are shown but not editable, because the
 * next sync would overwrite them.
 */

const schema = z.object({
    name: z.string().trim().min(1, 'Enter a project name.'),
    description: z.string().optional(),
    client: z.string().optional(),
    service_type: z.string().optional(),
    status: z.enum(['bidding', 'scheduled', 'active', 'on_hold', 'completed']),
    company_id: z.string().min(1),
    start_date: z.string().optional(),
    expected_handover: z.string().min(1, 'Choose the expected handover date.'),
    contract_value: z.number({ error: 'Enter the contract value in cedis.' }).min(0, 'The contract value cannot be negative.'),
    budget: z.number().min(0, 'The budget cannot be negative.').optional().or(z.nan().transform(() => undefined)),
}).refine(d => !d.start_date || d.start_date <= d.expected_handover, {
    path: ['expected_handover'], message: 'Handover must be on or after the start date.',
});
type Form = z.infer<typeof schema>;

const fieldCls = 'h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-progress focus:ring-2 focus:ring-progress/20 disabled:cursor-not-allowed disabled:bg-paper disabled:text-ink-muted dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-900';

const fromProject = (p: Project): Form => ({
    name: p.name,
    description: p.description ?? '',
    client: p.client ?? '',
    service_type: p.service_type ?? '',
    status: p.status,
    company_id: p.company_id,
    start_date: p.start_date?.slice(0, 10) ?? '',
    expected_handover: p.expected_handover?.slice(0, 10) ?? '',
    contract_value: Number(p.contract_value) || 0,
    budget: p.budget == null ? undefined : Number(p.budget),
});

export default function EditProjectModal({ project, open, onClose }: { project: Project; open: boolean; onClose: () => void }) {
    const { can } = useCan();
    const update = useUpdateProject(project.id);
    const { data: companies = [] } = useCompanies();
    const [saveError, setSaveError] = useState<string | null>(null);
    const fromBaserow = !!project.baserow_id;
    // Roles and permissions decide which parts of the form are open.
    const canDetails = can('project.edit', project);
    const canComplete = can('project.complete', project);
    const canMove = can('project.move_company', project) && companies.length > 1;
    const lockSynced = fromBaserow || !canDetails;
    const seesMoney = can('money.view', project);

    const { register, handleSubmit, reset, watch, formState: { errors, isSubmitting, isDirty } } = useForm<Form>({ resolver: zodResolver(schema) });
    useEffect(() => { if (open) { reset(fromProject(project)); setSaveError(null); } }, [open, project, reset]);

    const companyId = watch('company_id');
    const movingTo = companyId && companyId !== project.company_id ? companies.find(c => c.id === companyId)?.name : null;
    const teamCount = (project.owner ? 1 : 0) + (project.members?.length ?? 0);

    // A completed project's status is only changed by someone who can reopen it.
    const statusLocked = fromBaserow || (project.status === 'completed' ? !canComplete : !canDetails && !canComplete);
    const statusOptions = (Object.keys(STATUS_LABEL) as Project['status'][])
        .filter(s => s === project.status || (s === 'completed' ? canComplete : canDetails && (project.status !== 'completed' || canComplete)));
    // Fields this person can't change are never sent (a disabled field reads as empty).
    const locked = new Set<keyof Form>([
        ...(lockSynced ? ['name', 'description', 'client', 'contract_value', 'budget'] as const : []),
        ...(!canDetails ? ['service_type', 'start_date', 'expected_handover'] as const : []),
        ...(statusLocked ? ['status'] as const : []),
        ...(!canMove ? ['company_id'] as const : []),
        ...(!seesMoney ? ['contract_value', 'budget'] as const : []),
    ]);

    const onSubmit = async (data: Form) => {
        setSaveError(null);
        const before = fromProject(project);
        // Only what changed is sent, so unchanged fields never trip a rule.
        const changes: Record<string, unknown> = {};
        (Object.keys(data) as (keyof Form)[]).filter(k => !locked.has(k)).forEach(k => {
            const now = data[k] ?? (k === 'budget' ? undefined : '');
            if ((now ?? null) !== (before[k] ?? null)) changes[k] = now;
        });
        // Empty text means "none", stored as null.
        for (const k of ['description', 'client', 'service_type', 'start_date'] as const) {
            if (k in changes && changes[k] === '') changes[k] = null;
        }
        if ('budget' in changes && changes.budget === undefined) changes.budget = null;
        if (!Object.keys(changes).length) { onClose(); return; }
        try {
            await update.mutateAsync(changes as Partial<CreateProjectInput>);
            toast.success('Project updated');
            onClose();
        } catch (e) {
            setSaveError(e instanceof Error ? e.message : 'The project could not be saved. Try again.');
        }
    };

    const baserowHint = fromBaserow ? 'Set in Baserow; change it there.' : undefined;

    return (
        <DialogShell open={open} onClose={onClose} title="Edit project" description="Changes are recorded in the project’s activity." className="max-w-2xl">
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5 p-6">
                {fromBaserow && (
                    <p className="flex items-start gap-2 rounded-[10px] border border-line bg-paper/60 p-3 text-[13px] text-ink dark:border-slate-800 dark:bg-slate-800/30 dark:text-slate-200">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                        This project comes from Baserow. Its name, description, client, status, contract value and budget are kept in step with Baserow, so change them there. Dates can be edited here.
                    </p>
                )}

                <div className="grid gap-5 md:grid-cols-2">
                    <Field id="ep-name" label="Project name" required error={errors.name?.message} hint={baserowHint} className="md:col-span-2">
                        <input id="ep-name" {...register('name')} disabled={lockSynced} className={fieldCls} />
                    </Field>
                    <Field id="ep-desc" label="Description" className="md:col-span-2">
                        <textarea id="ep-desc" rows={3} {...register('description')} disabled={lockSynced} className={cn(fieldCls, 'h-auto py-2.5')} />
                    </Field>
                    <Field id="ep-client" label="Client">
                        <input id="ep-client" {...register('client')} disabled={lockSynced} placeholder="Who the work is for" className={fieldCls} />
                    </Field>
                    <Field id="ep-service" label="Service">
                        <select id="ep-service" {...register('service_type')} disabled={!canDetails} className={fieldCls}>
                            <option value="">Not set</option>
                            {SERVICE_TYPES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                    </Field>
                    <Field id="ep-status" label="Status"
                        hint={fromBaserow ? baserowHint : statusLocked && project.status === 'completed' ? 'You don’t have permission to reopen a completed project.' : !canComplete ? 'To finish the project, use “Close out project” to ask for sign-off.' : undefined}>
                        <select id="ep-status" {...register('status')} disabled={statusLocked} className={fieldCls}>
                            {statusOptions.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                        </select>
                    </Field>
                    {canMove ? (
                        <Field id="ep-company" label="Company">
                            <select id="ep-company" {...register('company_id')} className={fieldCls}>
                                {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                        </Field>
                    ) : <div className="hidden md:block" />}
                    <Field id="ep-start" label="Start date">
                        <input id="ep-start" type="date" {...register('start_date')} disabled={!canDetails} className={fieldCls} />
                    </Field>
                    <Field id="ep-handover" label="Expected handover" required error={errors.expected_handover?.message}>
                        <input id="ep-handover" type="date" {...register('expected_handover')} disabled={!canDetails} className={fieldCls} />
                    </Field>
                    {seesMoney && <>
                    <Field id="ep-value" label="Contract value (GHS)" error={errors.contract_value?.message} hint={baserowHint}>
                        <input id="ep-value" type="number" inputMode="decimal" min={0} step="0.01" {...register('contract_value', { valueAsNumber: true })} disabled={lockSynced} className={fieldCls} />
                    </Field>
                    <Field id="ep-budget" label="Budget (GHS)" error={errors.budget?.message} hint={baserowHint ?? 'Leave empty for no budget.'}>
                        <input id="ep-budget" type="number" inputMode="decimal" min={0} step="0.01" {...register('budget', { valueAsNumber: true })} disabled={lockSynced} className={fieldCls} />
                    </Field>
                    </>}
                </div>

                {movingTo && teamCount > 0 && (
                    <p role="alert" className="flex items-start gap-2 rounded-[10px] border border-blocked/30 bg-blocked/5 p-3 text-[13px] text-ink dark:border-red-400/30 dark:bg-red-950/30 dark:text-slate-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blocked" aria-hidden />
                        Moving to {movingTo}: the owner and team members who don’t work in {movingTo} will be removed from the project. Their tasks stay with them.
                    </p>
                )}

                {saveError && (
                    <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {saveError}
                    </div>
                )}

                <div className="flex justify-end gap-2 border-t border-line pt-5 dark:border-slate-800">
                    <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
                    <Button type="submit" disabled={isSubmitting || !isDirty} className="bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900">
                        {isSubmitting ? 'Saving…' : 'Save changes'}
                    </Button>
                </div>
            </form>
        </DialogShell>
    );
}

function Field({ id, label, required, hint, error, className, children }: {
    id: string; label: string; required?: boolean; hint?: string; error?: string; className?: string; children: React.ReactNode;
}) {
    return (
        <div className={cn('space-y-1.5', className)}>
            <label htmlFor={id} className="block text-sm font-semibold text-ink dark:text-slate-100">
                {label}{required && <span className="text-blocked dark:text-red-300" aria-hidden> *</span>}
            </label>
            {children}
            {hint && <p className="text-[12.5px] text-ink-muted dark:text-slate-400">{hint}</p>}
            {error && <p className="text-[12.5px] font-medium text-blocked dark:text-red-300">{error}</p>}
        </div>
    );
}
