import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Check, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogShell } from '@/components/ui/dialog-shell';
import { cn, formatCurrency, formatCurrencyCompact, formatDate } from '@/lib/utils';
import { day, downloadCsv } from '@/lib/exportCsv';
import { tx } from '@/features/dashboard/components/tokens';
import { useUpdateProject, type Project } from '../hooks/useProjects';
import {
    CATEGORY_LABEL, COST_CATEGORIES, COST_STATUS_LABEL, useCreateProjectCost, useDeleteProjectCost, useProjectCosts,
    useUpdateProjectCost, type CostInput, type CostStatus, type ProjectCost,
} from '../hooks/useProjectCosts';
import { summariseCosts } from '../utils/costs';

const card = 'rounded-[14px] border border-line bg-surface dark:border-slate-800 dark:bg-slate-900';
const primaryBtn = 'bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white';
const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-progress';
const fieldCls = 'h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const today = () => new Date().toLocaleDateString('en-CA');

type Filter = 'all' | CostStatus;

export default function ProjectCosts({ project, canManage }: { project: Project; canManage: boolean }) {
    const { data: costs = [], isLoading } = useProjectCosts(project.id);
    const remove = useDeleteProjectCost(project.id);
    const update = useUpdateProjectCost(project.id);
    const [filter, setFilter] = useState<Filter>('all');
    const [editing, setEditing] = useState<ProjectCost | 'new' | null>(null);
    const [confirmingId, setConfirmingId] = useState<string | null>(null);

    const s = useMemo(() => summariseCosts(project, costs), [project, costs]);
    const shown = filter === 'all' ? costs : costs.filter(c => c.status === filter);

    // Largest category first; each shows spent and committed.
    const byCategory = useMemo(() => {
        const m = new Map<string, { spent: number; committed: number }>();
        for (const c of costs) {
            const row = m.get(c.category) ?? { spent: 0, committed: 0 };
            row[c.status] += c.amount;
            m.set(c.category, row);
        }
        return [...m.entries()]
            .map(([category, v]) => ({ category, ...v, total: v.spent + v.committed }))
            .sort((a, b) => b.total - a.total);
    }, [costs]);
    const grand = s.spent + s.committed;

    const markSpent = (c: ProjectCost) => update.mutate({ id: c.id, status: 'spent' }, {
        onSuccess: () => toast.success(`${c.title} marked as spent`),
        onError: e => toast.error(e.message),
    });
    const del = (c: ProjectCost) => remove.mutate(c.id, {
        onSuccess: () => { toast.success(`${c.title} deleted`); setConfirmingId(null); },
        onError: e => { toast.error(e.message); setConfirmingId(null); },
    });
    const exportCsv = () => void downloadCsv(`costs-${project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`, costs.map(c => ({
        Date: day(c.incurred_on), Item: c.title, Category: CATEGORY_LABEL[c.category], Status: COST_STATUS_LABEL[c.status],
        'Amount (GHS)': c.amount, Supplier: c.supplier ?? '', Reference: c.reference ?? '', 'Recorded by': c.creator?.name ?? '',
    })), 'projects');

    return (
        <div className="space-y-5">
            {/* Summary */}
            <section aria-labelledby="cost-summary" className={cn(card, 'p-5')}>
                <h2 id="cost-summary" className="sr-only">Cost summary</h2>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-5">
                    <Figure label="Contract value" value={s.contract > 0 ? formatCurrency(s.contract) : 'Not set'} faint={s.contract === 0} />
                    <BudgetFigure project={project} canEdit={canManage && !project.baserow_id} />
                    <Figure label="Spent" value={formatCurrency(s.spent)} faint={s.spent === 0} />
                    <Figure label="Committed" value={formatCurrency(s.committed)} faint={s.committed === 0} sub="Ordered, not yet spent" />
                    <Figure
                        label="Budget left"
                        value={s.left === null ? 'No budget set' : formatCurrency(s.left)}
                        faint={s.left === null}
                        danger={s.overBudget}
                        sub={s.overBudget ? 'Over budget' : s.left !== null ? 'After commitments' : undefined}
                    />
                </dl>

                {s.budget !== null && (
                    <div className="mt-5">
                        <BudgetBar spent={s.spent} committed={s.committed} budget={s.budget} />
                        <p className={cn('mt-2 text-[12.5px] tabular-nums', tx.muted)}>
                            {Math.round(s.usedPct ?? 0)}% of the budget is spent or committed.
                        </p>
                    </div>
                )}

                <p className={cn('mt-4 border-t border-line pt-4 text-[13px] dark:border-slate-800', tx.muted)}>
                    {s.forecastMargin === null ? (
                        s.contract === 0 ? 'Set a contract value to see the margin.' : 'Set a budget or record a cost to see the expected margin.'
                    ) : (
                        <>
                            Expected margin{' '}
                            <span className={cn('font-semibold tabular-nums', s.forecastMargin < 0 ? 'text-blocked dark:text-red-300' : tx.ink)}>
                                {s.forecastMargin.toFixed(1)}%
                            </span>{' '}
                            ({formatCurrencyCompact(s.contract - s.forecast)}) if the job costs {formatCurrencyCompact(s.forecast)}
                            {s.overBudget ? ', which is what is already spent and committed' : s.budget !== null ? ', its budget' : ''}.
                            {s.marginToDate !== null && <> Margin on spending so far is <span className="tabular-nums">{s.marginToDate.toFixed(1)}%</span>.</>}
                        </>
                    )}
                </p>
            </section>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
                {/* Entries */}
                <section aria-labelledby="cost-entries" className={cn(card, 'lg:col-span-3')}>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5 dark:border-slate-800">
                        <div>
                            <h2 id="cost-entries" className={cn('text-[15px] font-semibold', tx.ink)}>Costs</h2>
                            <p className={cn('text-[13px]', tx.muted)}>
                                {canManage ? 'Everything that goes into this project, as it is ordered and paid.' : 'Admins, project leads and the project owner record costs.'}
                            </p>
                        </div>
                        <div className="flex gap-2">
                            {costs.length > 0 && (
                                <Button variant="outline" size="sm" onClick={exportCsv} className="gap-1.5" title="Download the costs as a spreadsheet">
                                    <Download className="h-4 w-4" aria-hidden /> Export
                                </Button>
                            )}
                            {canManage && (
                                <Button size="sm" onClick={() => setEditing('new')} className={cn('gap-1.5', primaryBtn)}>
                                    <Plus className="h-4 w-4" aria-hidden /> Add cost
                                </Button>
                            )}
                        </div>
                    </div>

                    {costs.length > 0 && (
                        <div className="flex gap-1 px-5 pt-4" role="group" aria-label="Show costs">
                            {(['all', 'spent', 'committed'] as Filter[]).map(f => {
                                const n = f === 'all' ? costs.length : costs.filter(c => c.status === f).length;
                                return (
                                    <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                                        className={cn('rounded-[7px] px-2.5 py-1 text-[12.5px] font-medium', focusRing,
                                            filter === f ? primaryBtn : cn(tx.muted, 'hover:bg-paper dark:hover:bg-slate-800'))}>
                                        {f === 'all' ? 'All' : COST_STATUS_LABEL[f]} <span className="tabular-nums opacity-70">{n}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}

                    {isLoading ? (
                        <p className={cn('p-5 text-[13px]', tx.muted)}>Loading costs…</p>
                    ) : costs.length === 0 ? (
                        <div className="m-5 rounded-[10px] border border-dashed border-line-strong px-4 py-10 text-center dark:border-slate-700">
                            <p className={cn('text-[14px] font-medium', tx.ink)}>No costs recorded yet</p>
                            <p className={cn('mx-auto mt-1 max-w-sm text-[13px]', tx.muted)}>
                                Record materials, labour, hire and other costs as they come in, so spending can be checked against the budget.
                            </p>
                            {canManage && (
                                <Button onClick={() => setEditing('new')} className={cn('mt-4 gap-1.5', primaryBtn)}>
                                    <Plus className="h-4 w-4" aria-hidden /> Add the first cost
                                </Button>
                            )}
                        </div>
                    ) : shown.length === 0 ? (
                        <p className={cn('p-5 text-[13px]', tx.muted)}>No {filter} costs.</p>
                    ) : (
                        <ul className="mt-2 divide-y divide-line dark:divide-slate-800">
                            {shown.map(c => (
                                <li key={c.id} className="px-5 py-3.5">
                                    <div className="flex items-start gap-3">
                                        <div className="min-w-0 flex-1">
                                            <p className={cn('text-[14px] font-medium', tx.ink)}>{c.title}</p>
                                            <p className={cn('mt-0.5 text-[12.5px]', tx.muted)}>
                                                {[CATEGORY_LABEL[c.category], c.supplier, c.reference && `Ref ${c.reference}`, formatDate(c.incurred_on), c.creator?.name && `by ${c.creator.name}`]
                                                    .filter(Boolean).join(' · ')}
                                            </p>
                                        </div>
                                        <div className="text-right">
                                            <p className={cn('text-[14px] font-semibold tabular-nums', tx.ink)}>{formatCurrency(c.amount)}</p>
                                            {c.status === 'committed' && (
                                                <span className={cn('mt-1 inline-block rounded-[6px] border border-line px-1.5 py-0.5 text-[11.5px] font-medium dark:border-slate-700', tx.muted)}>
                                                    Committed
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    {canManage && (confirmingId === c.id ? (
                                        <div role="alertdialog" aria-label={`Delete ${c.title}?`} className="mt-2 flex items-center justify-end gap-2">
                                            <span className={cn('text-[13px] font-medium', tx.ink)}>Delete this cost?</span>
                                            <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirmingId(null)} disabled={remove.isPending}>Cancel</Button>
                                            <Button size="sm" variant="destructive" className="h-8" onClick={() => del(c)} disabled={remove.isPending} autoFocus>
                                                {remove.isPending ? 'Deleting…' : 'Delete'}
                                            </Button>
                                        </div>
                                    ) : (
                                        <div className="mt-1.5 flex justify-end gap-1">
                                            {c.status === 'committed' && (
                                                <RowAction onClick={() => markSpent(c)} disabled={update.isPending} label={`Mark ${c.title} as spent`}>
                                                    <Check className="h-3.5 w-3.5" aria-hidden /> Mark spent
                                                </RowAction>
                                            )}
                                            <RowAction onClick={() => setEditing(c)} label={`Edit ${c.title}`}>
                                                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
                                            </RowAction>
                                            <RowAction onClick={() => setConfirmingId(c.id)} label={`Delete ${c.title}`}>
                                                <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
                                            </RowAction>
                                        </div>
                                    ))}
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                {/* By category */}
                <section aria-labelledby="cost-categories" className={cn(card, 'p-5 lg:col-span-2')}>
                    <h2 id="cost-categories" className={cn('text-[15px] font-semibold', tx.ink)}>Where the money goes</h2>
                    {byCategory.length === 0 ? (
                        <p className={cn('mt-3 text-[13px]', tx.muted)}>The breakdown by category appears once costs are recorded.</p>
                    ) : (
                        <ul className="mt-4 space-y-4">
                            {byCategory.map(row => {
                                const pct = grand > 0 ? (row.total / grand) * 100 : 0;
                                return (
                                    <li key={row.category}>
                                        <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                                            <span className={cn('font-medium', tx.ink)}>{CATEGORY_LABEL[row.category as keyof typeof CATEGORY_LABEL] ?? row.category}</span>
                                            <span className={cn('font-semibold tabular-nums', tx.ink)}>{formatCurrencyCompact(row.total)}</span>
                                        </div>
                                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line dark:bg-slate-800" role="img" aria-label={`${Math.round(pct)}% of all costs`}>
                                            <div className="h-full rounded-full bg-slate-600 dark:bg-slate-300" style={{ width: `${pct}%` }} />
                                        </div>
                                        <p className={cn('mt-1 text-[12px] tabular-nums', tx.muted)}>
                                            {Math.round(pct)}% of costs{row.committed > 0 ? ` · ${formatCurrencyCompact(row.committed)} committed` : ''}
                                        </p>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            </div>

            <CostDialog projectId={project.id} cost={editing === 'new' ? null : editing} open={editing !== null} onClose={() => setEditing(null)} />
        </div>
    );
}

// --- Pieces ---

function Figure({ label, value, sub, faint, danger }: { label: string; value: string; sub?: string; faint?: boolean; danger?: boolean }) {
    return (
        <div className="min-w-0">
            <dt className={cn('text-[12px]', tx.muted)}>{label}</dt>
            <dd className={cn('mt-0.5 break-words tabular-nums',
                faint ? cn('text-[14px]', tx.muted) : cn('text-[15px] font-semibold', danger ? 'text-blocked dark:text-red-300' : tx.ink))}>
                {value}
            </dd>
            {sub && <dd className={cn('mt-0.5 text-[12.5px]', danger ? 'font-medium text-blocked dark:text-red-300' : tx.muted)}>{sub}</dd>}
        </div>
    );
}

function RowAction({ onClick, label, disabled, children }: { onClick: () => void; label: string; disabled?: boolean; children: React.ReactNode }) {
    return (
        <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
            className={cn('inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12.5px] font-medium hover:bg-paper hover:text-ink disabled:opacity-60 dark:hover:bg-slate-800 dark:hover:text-slate-100', tx.muted, focusRing)}>
            {children}
        </button>
    );
}

/** Spent, then committed, against the budget. Turns red only past the budget. */
function BudgetBar({ spent, committed, budget }: { spent: number; committed: number; budget: number }) {
    const scale = Math.max(budget, spent + committed);
    const over = spent + committed > budget;
    return (
        <div>
            <div className="relative h-2.5 overflow-hidden rounded-full bg-line dark:bg-slate-800"
                role="img" aria-label={`${formatCurrencyCompact(spent)} spent and ${formatCurrencyCompact(committed)} committed of a ${formatCurrencyCompact(budget)} budget`}>
                <div className={cn('absolute inset-y-0 left-0', over ? 'bg-blocked dark:bg-red-400' : 'bg-slate-700 dark:bg-slate-200')} style={{ width: `${(spent / scale) * 100}%` }} />
                <div className={cn('absolute inset-y-0', over ? 'bg-blocked/45 dark:bg-red-400/50' : 'bg-slate-400 dark:bg-slate-500')}
                    style={{ left: `${(spent / scale) * 100}%`, width: `${(committed / scale) * 100}%` }} />
                {over && <div className="absolute inset-y-0 w-0.5 bg-surface dark:bg-slate-900" style={{ left: `${(budget / scale) * 100}%` }} aria-hidden />}
            </div>
            <div className={cn('mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]', tx.muted)} aria-hidden>
                <span className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', over ? 'bg-blocked' : 'bg-slate-700 dark:bg-slate-200')} />Spent</span>
                <span className="inline-flex items-center gap-1.5"><span className={cn('h-2 w-2 rounded-full', over ? 'bg-blocked/45' : 'bg-slate-400 dark:bg-slate-500')} />Committed</span>
                {over && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-0.5 bg-ink-muted" />Budget</span>}
            </div>
        </div>
    );
}

/** The budget, editable in place by people who manage the project's costs. */
function BudgetFigure({ project, canEdit }: { project: Project; canEdit: boolean }) {
    const updateProject = useUpdateProject(project.id);
    const budget = project.budget == null ? null : Number(project.budget);
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState('');

    const start = () => { setValue(budget ? String(budget) : ''); setEditing(true); };
    const save = async () => {
        const n = value.trim() === '' ? null : Number(value);
        if (n !== null && (!Number.isFinite(n) || n < 0)) { toast.error('Enter the budget in cedis, for example 950000.'); return; }
        try {
            await updateProject.mutateAsync({ budget: n });
            setEditing(false);
            toast.success(n === null ? 'Budget cleared' : 'Budget saved');
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Couldn't save the budget");
        }
    };

    if (editing) {
        return (
            <div className="min-w-0">
                <label htmlFor="budget-input" className={cn('text-[12px]', tx.muted)}>Budget (GHS)</label>
                <form onSubmit={e => { e.preventDefault(); void save(); }} className="mt-1 flex flex-col gap-1.5">
                    <input id="budget-input" type="number" inputMode="decimal" min={0} step="0.01" value={value} autoFocus
                        onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }}
                        className={cn(fieldCls, 'h-9')} />
                    <span className="flex gap-1.5">
                        <Button type="submit" size="sm" className={cn('h-8', primaryBtn)} disabled={updateProject.isPending}>
                            {updateProject.isPending ? 'Saving…' : 'Save'}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setEditing(false)}>Cancel</Button>
                    </span>
                </form>
            </div>
        );
    }

    return (
        <div className="min-w-0">
            <dt className={cn('text-[12px]', tx.muted)}>Budget</dt>
            <dd className={cn('mt-0.5 break-words tabular-nums', budget ? cn('text-[15px] font-semibold', tx.ink) : cn('text-[14px]', tx.muted))}>
                {budget ? formatCurrency(budget) : 'Not set'}
            </dd>
            {canEdit ? (
                <dd>
                    <button type="button" onClick={start} className={cn('mt-0.5 rounded-[4px] text-[12.5px] font-medium underline-offset-2 hover:underline', tx.ink, focusRing)}>
                        {budget ? 'Change' : 'Set budget'}
                    </button>
                </dd>
            ) : project.baserow_id ? (
                <dd className={cn('mt-0.5 text-[12.5px]', tx.muted)}>From Baserow</dd>
            ) : null}
        </div>
    );
}

// --- Add or edit a cost ---

const costSchema = z.object({
    title: z.string().trim().min(1, 'Say what the cost is for, for example "Cement, 200 bags".').max(200, 'Keep it under 200 characters.'),
    amount: z.number({ error: 'Enter the amount in cedis, for example 12500.' }).positive('The amount must be more than zero.'),
    category: z.enum(COST_CATEGORIES.map(c => c.value) as [string, ...string[]]),
    status: z.enum(['spent', 'committed']),
    incurred_on: z.string().min(1, 'Choose the date.'),
    supplier: z.string().max(200).optional(),
    reference: z.string().max(100).optional(),
});
type CostForm = z.infer<typeof costSchema>;

function CostDialog({ projectId, cost, open, onClose }: { projectId: string; cost: ProjectCost | null; open: boolean; onClose: () => void }) {
    const create = useCreateProjectCost(projectId);
    const update = useUpdateProjectCost(projectId);
    const [saveError, setSaveError] = useState<string | null>(null);
    const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<CostForm>({ resolver: zodResolver(costSchema) });

    // Fill the form each time it opens: blank for a new cost, the entry's values when editing.
    useEffect(() => {
        if (!open) return;
        reset(cost
            ? { title: cost.title, amount: cost.amount, category: cost.category, status: cost.status, incurred_on: cost.incurred_on, supplier: cost.supplier ?? '', reference: cost.reference ?? '' }
            : { title: '', amount: undefined as unknown as number, category: 'materials', status: 'spent', incurred_on: today(), supplier: '', reference: '' });
    }, [open, cost, reset]);

    const close = () => { setSaveError(null); onClose(); };

    const onSubmit = async (data: CostForm) => {
        setSaveError(null);
        const input: CostInput = {
            ...data,
            category: data.category as CostInput['category'],
            supplier: data.supplier?.trim() || null,
            reference: data.reference?.trim() || null,
        };
        try {
            if (cost) await update.mutateAsync({ id: cost.id, ...input });
            else await create.mutateAsync(input);
            toast.success(cost ? 'Cost updated' : 'Cost added');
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
                    <Field id="cost-amount" label="Amount (GHS)" required error={errors.amount?.message}>
                        <input id="cost-amount" type="number" inputMode="decimal" min={0} step="0.01" {...register('amount', { valueAsNumber: true })} aria-invalid={!!errors.amount} className={fieldCls} />
                    </Field>
                    <Field id="cost-category" label="Category" required>
                        <select id="cost-category" {...register('category')} className={fieldCls}>
                            {COST_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </select>
                    </Field>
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
