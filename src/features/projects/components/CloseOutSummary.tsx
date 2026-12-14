import { AlertTriangle, CheckCircle2, CircleDashed } from 'lucide-react';
import { cn, formatCurrencyCompact } from '@/lib/utils';
import { useProjectReadiness } from '../hooks/useProjectReadiness';

/**
 * Is this project ready to close? The facts a lead checks before signing a
 * project off: open and blocked tasks, milestones, unpaid commitments and
 * spending against the budget. Shown to the person asking (so they can fix
 * gaps first) and to the person deciding. Read with the viewer's own access.
 */

function Check({ ok, warn, label, detail }: { ok: boolean; warn?: boolean; label: string; detail: string }) {
    const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : CircleDashed;
    return (
        <li className="flex items-start gap-2.5 py-2">
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', ok ? 'text-ink-muted dark:text-slate-400' : warn ? 'text-blocked dark:text-red-300' : 'text-ink-muted dark:text-slate-400')} aria-hidden />
            <span className="min-w-0">
                <span className="block text-[13.5px] font-medium text-ink dark:text-slate-100">{label}</span>
                <span className={cn('block text-[12.5px]', warn && !ok ? 'text-blocked dark:text-red-300' : 'text-ink-muted dark:text-slate-400')}>{detail}</span>
            </span>
        </li>
    );
}

export default function CloseOutSummary({ projectId, showMoney = true }: { projectId: string; showMoney?: boolean }) {
    const { data: r, isLoading, isError } = useProjectReadiness(projectId);

    if (isLoading) return <div className="h-40 animate-pulse rounded-[10px] bg-paper dark:bg-slate-800/50" aria-label="Checking the project" />;
    if (isError || !r) return <p className="text-[13px] text-ink-muted dark:text-slate-400">The project’s readiness couldn’t be checked.</p>;

    const { tasks, milestones, money } = r;
    return (
        <div>
            <ul className="divide-y divide-line dark:divide-slate-800">
                <Check
                    ok={tasks.open === 0}
                    warn={tasks.blocked > 0}
                    label="Tasks"
                    detail={tasks.total === 0 ? 'No tasks on this project' : tasks.open === 0 ? `All ${tasks.total} done` : `${tasks.total - tasks.open} of ${tasks.total} done${tasks.blocked ? `, ${tasks.blocked} blocked` : ''}`}
                />
                {tasks.openTitles.length > 0 && (
                    <li className="pb-2">
                        <ul className="ml-[26px] list-disc space-y-0.5 pl-4 text-[12.5px] text-ink-muted dark:text-slate-400">
                            {tasks.openTitles.map(t => <li key={t} className="truncate">{t}</li>)}
                            {tasks.open > tasks.openTitles.length && <li className="list-none -ml-4">and {tasks.open - tasks.openTitles.length} more</li>}
                        </ul>
                    </li>
                )}
                <Check
                    ok={milestones.open === 0}
                    label="Milestones"
                    detail={milestones.total === 0 ? 'No milestones on this project' : milestones.open === 0 ? `All ${milestones.total} done` : `${milestones.total - milestones.open} of ${milestones.total} done`}
                />
                {showMoney && <>
                <Check
                    ok={money.committed === 0}
                    label="Outstanding costs"
                    detail={money.committed === 0 ? 'Nothing ordered and waiting to be paid' : `${formatCurrencyCompact(money.committed)} ordered but not yet marked spent`}
                />
                <Check
                    ok={!money.overBudget}
                    warn={money.overBudget}
                    label="Budget"
                    detail={money.budget === null
                        ? `No budget set${money.spent ? ` · ${formatCurrencyCompact(money.spent)} spent` : ''}`
                        : `${formatCurrencyCompact(money.spent + money.committed)} of ${formatCurrencyCompact(money.budget)}${money.overBudget ? ' — over budget' : ''}${money.marginToDate !== null ? ` · ${money.marginToDate.toFixed(1)}% margin so far` : ''}`}
                />
                </>}
            </ul>
        </div>
    );
}
