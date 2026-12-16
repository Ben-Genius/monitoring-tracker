import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle } from 'lucide-react';
import { DialogShell } from '@/components/ui/dialog-shell';
import { supabase } from '@/lib/supabase';
import { useQueryClient } from '@tanstack/react-query';
import { useCreateProject, useCompanies, useOnlyCompany, type CreateProjectInput } from '../hooks/useProjects';
import { useUsers } from '@/features/users/hooks/useUsers';
import { roleLabel } from '@/lib/roles';
import { MultiSelect } from '@/components/ui/multi-select';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { cn } from '@/lib/utils';
import { canAdminister, companiesOf } from '@/lib/permissions';
import { useCreateFromTemplate, useProjectTemplates } from '../hooks/useTemplates';

const projectSchema = z.object({
    name: z.string().trim().min(1, 'Enter a project name.'),
    description: z.string().optional(),
    company_id: z.string().min(1, 'Choose the company this project belongs to.'),
    contract_value: z.number({ error: 'Enter the contract value in cedis, for example 1250000.' })
        .min(0, 'The contract value cannot be negative.'),
    // Empty input arrives as NaN: no budget yet.
    budget: z.number().min(0, 'The budget cannot be negative.').optional().or(z.nan().transform(() => undefined)),
    engineer_id: z.string().optional(),
    expected_handover: z.string().min(1, 'Choose the expected handover date.'),
    start_date: z.string().optional(),
}).refine(d => !d.start_date || d.start_date <= d.expected_handover, {
    path: ['expected_handover'],
    message: 'Handover must be on or after the start date.',
});

type ProjectFormData = z.infer<typeof projectSchema>;

const fieldCls = 'h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-progress focus:ring-2 focus:ring-progress/20 disabled:cursor-not-allowed disabled:bg-paper dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500';
const errorFieldCls = 'border-blocked focus:border-blocked focus:ring-blocked/20 dark:border-red-400';

interface CreateProjectModalProps {
    open: boolean;
    onClose: () => void;
}

export default function CreateProjectModal({ open, onClose }: CreateProjectModalProps) {
    const { user } = useAuth();
    const createProject = useCreateProject();
    // Admins pick any company; people who work for several pick among theirs (the list is already limited to those).
    const canChooseCompany = canAdminister(user) || companiesOf(user).length > 1;
    const { data: companies } = useCompanies();
    const only = useOnlyCompany();
    const [saveError, setSaveError] = useState<string | null>(null);
    const { data: templates = [] } = useProjectTemplates();
    const fromTemplate = useCreateFromTemplate();
    const [templateId, setTemplateId] = useState('');
    const template = templates.find(t => t.id === templateId);

    const queryClient = useQueryClient();
    const { register, handleSubmit, setValue, watch, formState: { errors, isSubmitting }, reset } = useForm<ProjectFormData>({
        resolver: zodResolver(projectSchema),
        defaultValues: { company_id: canChooseCompany ? '' : user?.company_id || '', contract_value: 0 },
    });

    // One company: no picker, the project simply goes there.
    useEffect(() => { if (only && open) setValue('company_id', only.id); }, [only, open, setValue]);

    // The owner must work in the project's company (the database checks this too).
    const companyId = watch('company_id');
    const { data: people = [] } = useUsers(companyId || undefined);
    const owners = companyId ? people.filter(p => !p.deactivated_at && p.role !== 'executive' && p.company_ids.includes(companyId)) : [];
    const [team, setTeam] = useState<string[]>([]);
    useEffect(() => { setValue('engineer_id', ''); setTeam([]); }, [companyId, setValue]);
    const ownerId = watch('engineer_id');
    // The owner isn't also a team member.
    useEffect(() => { if (ownerId) setTeam(t => t.filter(id => id !== ownerId)); }, [ownerId]);

    /** Adds the chosen team once the project exists. The project is kept even if this fails. */
    const addTeam = async (projectId: string) => {
        const ids = team.filter(id => id !== ownerId);
        if (!ids.length) return;
        const { error } = await supabase.from('project_members').insert(ids.map(user_id => ({ project_id: projectId, user_id })));
        if (error) throw new Error(`The project was created, but the team wasn’t added: ${error.message}. Add them from the project page.`);
    };

    const close = () => { setSaveError(null); onClose(); };

    const onSubmit = async (data: ProjectFormData) => {
        setSaveError(null);
        try {
            if (template) {
                // A template needs a start date: every task and milestone is placed from it.
                if (!data.start_date) { setSaveError('Choose a start date: the template’s tasks are dated from it.'); return; }
                const newId = await fromTemplate.mutateAsync({
                    templateId: template.id, name: data.name, companyId: data.company_id, start: data.start_date,
                    contractValue: data.contract_value, handover: data.expected_handover,
                });
                // The template function doesn't take an owner or budget; set them on the new project.
                if (newId && (data.engineer_id || data.budget != null)) {
                    const { error } = await supabase.from('projects')
                        .update({ engineer_id: data.engineer_id || null, budget: data.budget ?? null }).eq('id', newId);
                    if (error) throw new Error(`The project was created, but its owner or budget wasn't saved: ${error.message}`);
                    queryClient.invalidateQueries({ queryKey: ['projects'] });
                }
                if (newId) await addTeam(newId);
                reset(); setTeam([]); setTemplateId(''); close();
                return;
            }
            const created = await createProject.mutateAsync({
                ...data,
                description: data.description || undefined,
                start_date: data.start_date || undefined,
                engineer_id: data.engineer_id || null,
                budget: data.budget ?? null,
            } as CreateProjectInput);
            await addTeam(created.id);
            queryClient.invalidateQueries({ queryKey: ['projects'] });
            reset();
            setTeam([]);
            close();
        } catch (error) {
            // Keep the form filled in and say what went wrong, instead of failing silently.
            setSaveError(error instanceof Error ? error.message : 'The project could not be saved. Try again.');
        }
    };

    return (
        <DialogShell open={open} onClose={close} title="New project" description="Fields marked * are required." className="max-w-2xl">
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5 p-6">
                <div className="grid gap-5 md:grid-cols-2">
                    {templates.length > 0 && (
                        <Field id="np-template" label="Start from" className="md:col-span-2"
                            hint={template ? `Adds ${template.tasks.length} tasks and ${template.milestones.length} milestones, dated from the start date. Owners are set afterwards.` : 'A blank project, or a template your team has saved.'}>
                            <select id="np-template" value={templateId} onChange={e => setTemplateId(e.target.value)} aria-describedby="np-template-hint" className={fieldCls}>
                                <option value="">Blank project</option>
                                {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </Field>
                    )}
                    <Field id="np-name" label="Project name" required error={errors.name?.message} className="md:col-span-2">
                        <input id="np-name" {...register('name')} placeholder="e.g. Tema Warehouse Fit-out" {...aria('np-name', errors.name)} className={cn(fieldCls, errors.name && errorFieldCls)} />
                    </Field>

                    <Field id="np-desc" label="Description" hint="Optional. Scope and key deliverables." className="md:col-span-2">
                        <textarea id="np-desc" rows={3} {...register('description')} aria-describedby="np-desc-hint" className={cn(fieldCls, 'h-auto py-2.5')} />
                    </Field>

                    {!only && <Field id="np-company" label="Company" required error={errors.company_id?.message} hint={canChooseCompany ? undefined : 'Projects are created in your own company.'}>
                        <select id="np-company" {...register('company_id')} disabled={!canChooseCompany} {...aria('np-company', errors.company_id, !canChooseCompany)} className={cn(fieldCls, errors.company_id && errorFieldCls)}>
                            <option value="">Choose a company</option>
                            {companies?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </Field>}

                    <Field id="np-value" label="Contract value (GHS)" required error={errors.contract_value?.message} hint="Full amount in cedis, not millions.">
                        <input id="np-value" type="number" inputMode="decimal" min={0} step="0.01" {...register('contract_value', { valueAsNumber: true })} {...aria('np-value', errors.contract_value, true)} className={cn(fieldCls, errors.contract_value && errorFieldCls)} />
                    </Field>

                    <Field id="np-budget" label="Budget (GHS)" error={errors.budget?.message} hint="Optional. What you plan to spend; costs are tracked against it.">
                        <input id="np-budget" type="number" inputMode="decimal" min={0} step="0.01" {...register('budget', { valueAsNumber: true })} {...aria('np-budget', errors.budget, true)} className={cn(fieldCls, errors.budget && errorFieldCls)} />
                    </Field>

                    <Field id="np-owner" label="Project owner" className="md:col-span-2"
                        hint={companyId ? 'Optional. The person who runs this project day to day. Project leads still oversee it, and the owner is told.' : 'Choose a company first.'}>
                        <select id="np-owner" {...register('engineer_id')} disabled={!companyId} aria-describedby="np-owner-hint" className={fieldCls}>
                            <option value="">Not assigned yet</option>
                            {owners.map(p => <option key={p.id} value={p.id}>{p.name} · {roleLabel(p.role)}</option>)}
                        </select>
                    </Field>

                    {companyId && owners.length > 1 && (
                        <Field id="np-team" label="Team" className="md:col-span-2"
                            hint="Optional. Others who will work on it with the owner. They can record costs and ask for close-out.">
                            <MultiSelect id="np-team" aria-describedby="np-team-hint"
                                options={owners.filter(p => p.id !== ownerId).map(p => ({ value: p.id, label: `${p.name} · ${roleLabel(p.role)}` }))}
                                selected={team} onChange={setTeam} placeholder="Type a name" />
                        </Field>
                    )}

                    <Field id="np-start" label="Start date" required={!!template}>
                        <input id="np-start" type="date" {...register('start_date')} className={fieldCls} />
                    </Field>

                    <Field id="np-handover" label="Expected handover" required error={errors.expected_handover?.message}>
                        <input id="np-handover" type="date" {...register('expected_handover')} {...aria('np-handover', errors.expected_handover)} className={cn(fieldCls, errors.expected_handover && errorFieldCls)} />
                    </Field>
                </div>

                {saveError && (
                    <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {saveError}
                    </div>
                )}

                <div className="flex justify-end gap-2 border-t border-line pt-5 dark:border-slate-800">
                    <button type="button" onClick={close} className="inline-flex h-10 items-center rounded-[8px] border border-line bg-surface px-4 text-sm font-semibold text-ink hover:border-ink/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
                        Cancel
                    </button>
                    <button type="submit" disabled={isSubmitting} className="inline-flex h-10 items-center rounded-[8px] bg-ink px-4 text-sm font-semibold text-white hover:bg-ink/90 disabled:opacity-60 dark:bg-white dark:text-ink">
                        {isSubmitting ? 'Creating…' : 'Create project'}
                    </button>
                </div>
            </form>
        </DialogShell>
    );
}

/** Wires a field to its hint and error so screen readers announce both. */
function aria(id: string, error: unknown, hasHint = false) {
    const ids = [hasHint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
    return { 'aria-invalid': error ? true : undefined, 'aria-describedby': ids || undefined };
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
