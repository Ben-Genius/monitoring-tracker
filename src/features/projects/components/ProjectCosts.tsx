import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { Check, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn, formatCurrency, formatCurrencyCompact, formatDate } from '@/lib/utils';
import { day, downloadCsv } from '@/lib/exportCsv';
import { tx } from '@/features/dashboard/components/tokens';
import { useUpdateProject, type Project } from '../hooks/useProjects';
import {
    CATEGORY_LABEL, COST_STATUS_LABEL, useCostSignoffLimit, useDeleteProjectCost, useProjectCosts,
    useUpdateProjectCost, type CostStatus, type ProjectCost,
} from '../hooks/useProjectCosts';
import { summariseCosts } from '../utils/costs';
import CostDialog, { CostApprovalBadge } from './CostDialog';

const card = 'rounded-[14px] border border-line bg-surface dark:border-slate-800 dark:bg-slate-900';
const primaryBtn = 'bg-ink text-white hover:bg-ink/90 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white';
const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-progress';
const fieldCls = 'h-11 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-progress focus:ring-2 focus:ring-progress/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

type Filter = 'all' | CostStatus | 'pending';

/**
 * `canManage`: may record and change any cost on the project. `canApprove`:
 * may approve large costs, so theirs count straight away. `tasks`: the
 * project's tasks, for recording a cost against one.
 */
export default function ProjectCosts({ project, canManage, canApprove, tasks }: {
    project: Project; canManage: boolean; canApprove: boolean; tasks: { id: string; title: string }[];
}) {
    const { data: costs = [], isLoading } = useProjectCosts(project.id);
    const { data: limit = null } = useCostSignoffLimit();
    const remove = useDeleteProjectCost(project.id);
    const update = useUpdateProjectCost(project.id);
    const [filter, setFilter] = useState<Filter>('all');
    const [editing, setEditing] = useState<ProjectCost | 'new' | null>(null);
    const [confirmingId, setConfirmingId] = useState<string | null>(null);

    const s = useMemo(() => summariseCosts(project, costs), [project, costs]);
    const shown = filter === 'all' ? costs
        : filter === 'pending' ? costs.filter(c => c.approval_status === 'pending')
            : costs.filter(c => c.status === filter);
    const sentBack = costs.filter(c => c.approval_status === 'rejected').length;

    // Largest category first; each shows spent and committed. Only costs that count.
    const byCategory = useMemo(() => {
        const m = new Map<string, { spent: number; committed: number }>();
        for (const c of costs) {
            if (c.approval_status !== 'approved') continue;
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
        'Amount (GHS)': c.amount, Supplier: c.supplier ?? '', Reference: c.reference ?? '', Task: c.task?.title ?? '',
        'Recorded by': c.creator?.name ?? '',
        'Sign-off': c.approval_status === 'pending' ? 'Waiting' : c.approval_status === 'rejected' ? 'Sent back' : '',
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

                {(s.awaitingCount > 0 || sentBack > 0) && (
                    <p className={cn('mt-4 text-[13px]', tx.muted)}>
                        {s.awaitingCount > 0 && <>
                            <span className={cn('font-semibold tabular-nums', tx.ink)}>{formatCurrency(s.awaiting)}</span> in{' '}
                            {s.awaitingCount === 1 ? 'one large cost is' : `${s.awaitingCount} large costs are`} waiting for sign-off and not counted yet.{' '}
                            {canApprove && <Link to="/approvals" className={cn('font-medium underline underline-offset-2', tx.ink, focusRing)}>Review in Approvals</Link>}
                        </>}
                        {sentBack > 0 && <> {sentBack === 1 ? 'One cost was' : `${sentBack} costs were`} sent back and {sentBack === 1 ? 'isn’t' : 'aren’t'} counted.</>}
                    </p>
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
                                {canManage
                                    ? `Everything that goes into this project, as it is ordered and paid.${limit !== null ? ` Costs above ${formatCurrencyCompact(limit)} need sign-off before they count.` : ''}`
                                    : 'People assigned to a task record its costs from the task.'}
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
                            {(['all', 'spent', 'committed', ...(s.awaitingCount > 0 ? ['pending'] : [])] as Filter[]).map(f => {
                                const n = f === 'all' ? costs.length : f === 'pending' ? s.awaitingCount : costs.filter(c => c.status === f).length;
                                return (
                                    <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                                        className={cn('rounded-[7px] px-2.5 py-1 text-[12.5px] font-medium', focusRing,
                                            filter === f ? primaryBtn : cn(tx.muted, 'hover:bg-paper dark:hover:bg-slate-800'))}>
                                        {f === 'all' ? 'All' : f === 'pending' ? 'Waiting for sign-off' : COST_STATUS_LABEL[f]} <span className="tabular-nums opacity-70">{n}</span>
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
                        <p className={cn('p-5 text-[13px]', tx.muted)}>No {filter === 'pending' ? 'costs waiting for sign-off' : `${filter} costs`}.</p>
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
                                            {c.task_id && (
                                                <p className={cn('mt-0.5 text-[12.5px]', tx.muted)}>For task: <span className={tx.ink}>{c.task?.title ?? 'a task you can’t see'}</span></p>
                                            )}
                                            {c.approval_status === 'rejected' && c.decision_note && (
                                                <p className={cn('mt-0.5 text-[12.5px]', tx.muted)}>Sent back: “{c.decision_note}”</p>
                                            )}
                                        </div>
                                        <div className="text-right">
                                            <p className={cn('text-[14px] font-semibold tabular-nums', c.approval_status === 'approved' ? tx.ink : cn(tx.muted, 'line-through decoration-1'))}
                                                title={c.approval_status === 'approved' ? undefined : 'Not counted until approved'}>
                                                {formatCurrency(c.amount)}
                                            </p>
                                            <CostApprovalBadge status={c.approval_status} />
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

            <CostDialog projectId={project.id} cost={editing === 'new' ? null : editing} open={editing !== null} onClose={() => setEditing(null)}
                tasks={tasks} signoffLimit={canApprove ? null : limit} />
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
