import { useState } from 'react';
import {
    ArrowRight, Archive, ChevronDown, Clock, GitBranch, MessageSquare, Pencil, PlusCircle, RotateCcw,
    ShieldCheck, Trash2, Upload, UserMinus, UserPlus, type LucideIcon,
} from 'lucide-react';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import { cn } from '@/lib/utils';
import { useAuditLog, type AuditAction, type AuditEntry } from '../hooks/useAuditLog';
import { ACTION_LABEL, fieldName, SOURCE_LABEL, valueText, when } from './auditText';

const ICON: Record<AuditAction, LucideIcon> = {
    created: PlusCircle,
    updated: Pencil,
    deleted: Trash2,
    stage_changed: GitBranch,
    status_changed: ShieldCheck,
    imported: Upload,
    archived: Archive,
    restored: RotateCcw,
    commented: MessageSquare,
    assigned: UserPlus,
    unassigned: UserMinus,
};

/** One audit entry: what happened, who, when, from where, and what changed. */
export function AuditEntryRow({ entry, last, showEntity = false }: { entry: AuditEntry; last?: boolean; showEntity?: boolean }) {
    const [open, setOpen] = useState(false);
    const Icon = ICON[entry.action] ?? Clock;
    const changes = entry.changes ? Object.entries(entry.changes) : [];
    const canExpand = changes.length > 0;
    const destructive = entry.action === 'deleted';
    const who = entry.user?.name ?? (entry.source === 'sync' ? 'Baserow sync' : entry.source === 'system' ? 'Commit (automatic)' : 'Someone');

    return (
        <li className="relative flex gap-3.5">
            {!last && <span className="absolute left-[15px] top-9 bottom-0 w-px bg-line dark:bg-slate-800" aria-hidden />}
            <span className={cn(
                'z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-4 ring-surface dark:ring-slate-900',
                destructive ? 'bg-red-50 text-blocked dark:bg-red-500/10 dark:text-red-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
            )}>
                <Icon className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pb-5">
                <p className="text-sm font-medium leading-snug text-slate-900 dark:text-slate-50">{entry.summary}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px] text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">{who}</span>
                    <span aria-hidden>·</span>
                    <time dateTime={entry.created_at}>{when(entry.created_at)}</time>
                    {entry.source !== 'app' && <><span aria-hidden>·</span><span>{SOURCE_LABEL[entry.source]}</span></>}
                    {showEntity && <><span aria-hidden>·</span><span>{ACTION_LABEL[entry.action]}</span></>}
                </p>
                {canExpand && (
                    <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
                        className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                        {open ? 'Hide details' : entry.action === 'deleted' ? 'What was deleted' : `What changed (${changes.length})`}
                        <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
                    </button>
                )}
                {open && (
                    <dl className="mt-2 divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-paper/60 text-[13px] dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/30">
                        {changes.map(([key, c]) => (
                            <div key={key} className="grid gap-1 px-3 py-2 sm:grid-cols-[9rem_1fr]">
                                <dt className="font-medium text-slate-500 dark:text-slate-400">{fieldName(key)}</dt>
                                <dd className="flex min-w-0 flex-wrap items-center gap-1.5 text-slate-900 dark:text-slate-100">
                                    {c.old !== undefined || c.old_label ? <span className="break-words text-slate-500 line-through decoration-slate-300 dark:text-slate-400">{valueText(key, c, 'old')}</span> : null}
                                    {c.new !== undefined || c.new_label ? (
                                        <>
                                            {(c.old !== undefined || c.old_label) && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-label="to" />}
                                            <span className="break-words font-medium">{valueText(key, c, 'new')}</span>
                                        </>
                                    ) : null}
                                </dd>
                            </div>
                        ))}
                    </dl>
                )}
            </div>
        </li>
    );
}

export function AuditList({ entries, showEntity }: { entries: AuditEntry[]; showEntity?: boolean }) {
    return (
        <ol className="space-y-0">
            {entries.map((e, i) => <AuditEntryRow key={e.id} entry={e} last={i === entries.length - 1} showEntity={showEntity} />)}
        </ol>
    );
}

/** The history of one task, project or milestone. */
const MONEY_FIELDS = ['contract_value', 'budget', 'actual_cost'];

/** Takes contract value, budget and cost changes out of a history, for people who may not see the money. */
function withoutMoney(entries: AuditEntry[]): AuditEntry[] {
    return entries.flatMap(e => {
        if (/^Cost "/.test(e.summary) || (e.field && MONEY_FIELDS.includes(e.field))) return [];
        if (!e.changes || !MONEY_FIELDS.some(f => f in e.changes!)) return [e];
        const changes = Object.fromEntries(Object.entries(e.changes).filter(([k]) => !MONEY_FIELDS.includes(k)));
        if (!Object.keys(changes).length && e.action === 'updated') return [];
        return [{ ...e, changes }];
    });
}

export function AuditFeed({ entityType, entityId, emptyText, hideMoney }: { entityType: string; entityId: string; emptyText?: string; hideMoney?: boolean }) {
    const { data: raw, isLoading, isError } = useAuditLog(entityType, entityId);
    const entries = raw && hideMoney ? withoutMoney(raw) : raw;

    if (isLoading) return <div className="flex items-center justify-center py-10"><LoadingSpinner size="md" /></div>;
    if (isError) return <p className="py-6 text-sm text-slate-500 dark:text-slate-400">The history couldn’t be loaded. Try again in a moment.</p>;
    if (!entries?.length) {
        return (
            <div className="flex flex-col items-center justify-center py-12 text-center">
                <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800">
                    <Clock className="h-5 w-5 text-slate-400" aria-hidden />
                </span>
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">No history yet</p>
                <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">{emptyText ?? 'Every change is recorded here automatically.'}</p>
            </div>
        );
    }
    return <AuditList entries={entries} />;
}
