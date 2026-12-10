import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, Download, FilterX, History, Search, Trash2, Users, CalendarDays, ScrollText } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { canReadAudit } from '@/lib/permissions';
import { Kpi, KpiRow, PAGE_WIDTH, PageHeader, Panel } from '@/components/ui/page-kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import LoadingSpinner from '@/components/common/LoadingSpinner';
import { fetchAuditForExport, useAuditSearch, type AuditAction, type AuditEntity, type AuditEntry, type AuditFilters, type AuditSource } from '../hooks/useAuditLog';
import { AuditList } from '../components/AuditFeed';
import { ACTION_LABEL, ENTITY_LABEL, fieldName, SOURCE_LABEL, valueText } from '../components/auditText';

/**
 * The organisation's full audit trail, for admins, executives and PAs: every
 * change the database recorded, filterable and exportable. Entries are
 * written by database triggers (supabase/migrations/20261210130000_audit_trail.sql)
 * and can't be edited or deleted.
 */

const SELECT = 'h-10 rounded-[8px] border border-line bg-surface px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-ring dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const EMPTY: AuditFilters = { entity: '', action: '', userId: '', source: '', from: '', to: '', search: '' };

function useAuditStats() {
    return useQuery({
        queryKey: ['audit_log', 'stats'],
        queryFn: async () => {
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const week = new Date(today.getTime() - 6 * 86_400_000);
            const count = async (since: Date, action?: AuditAction) => {
                let q = supabase.from('audit_log').select('id', { count: 'exact', head: true }).gte('created_at', since.toISOString());
                if (action) q = q.eq('action', action);
                const { count: n, error } = await q;
                if (error) throw error;
                return n ?? 0;
            };
            const { data: actors, error } = await supabase.from('audit_log').select('user_id').gte('created_at', week.toISOString()).not('user_id', 'is', null).limit(5000);
            if (error) throw error;
            const [todayN, weekN, deletedN] = await Promise.all([count(today), count(week), count(week, 'deleted')]);
            return { today: todayN, week: weekN, deleted: deletedN, people: new Set((actors ?? []).map(a => a.user_id)).size };
        },
        staleTime: 60_000,
    });
}

function usePeopleOptions() {
    return useQuery({
        queryKey: ['audit_log', 'people'],
        queryFn: async () => {
            const { data, error } = await supabase.from('users').select('id, name').order('name');
            if (error) throw error;
            return (data ?? []) as { id: string; name: string }[];
        },
        staleTime: 5 * 60_000,
    });
}

function toCsv(rows: AuditEntry[]): string {
    const cell = (v: unknown) => {
        const s = String(v ?? '');
        // Quote, and stop spreadsheets from running formulas in exported text.
        const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['When', 'Who', 'Source', 'Type', 'Item', 'Action', 'Summary', 'Changes'];
    const lines = rows.map(r => [
        new Date(r.created_at).toISOString(),
        r.user?.name ?? (r.source === 'sync' ? 'Baserow sync' : r.source === 'system' ? 'Automatic' : ''),
        SOURCE_LABEL[r.source],
        ENTITY_LABEL[r.entity_type],
        r.entity_label ?? '',
        ACTION_LABEL[r.action],
        r.summary,
        Object.entries(r.changes ?? {}).map(([k, c]) => `${fieldName(k)}: ${valueText(k, c, 'old')} -> ${valueText(k, c, 'new')}`).join('; '),
    ].map(cell).join(','));
    return [header.map(cell).join(','), ...lines].join('\r\n');
}

export default function AuditPage() {
    const { user } = useAuth();
    const [draftSearch, setDraftSearch] = useState('');
    const [filters, setFilters] = useState<AuditFilters>(EMPTY);
    const [exporting, setExporting] = useState(false);
    const allowed = canReadAudit(user);

    const { data: stats } = useAuditStats();
    const { data: people = [] } = usePeopleOptions();
    const { data, isLoading, isError, fetchNextPage, hasNextPage, isFetchingNextPage } = useAuditSearch(filters);
    const entries = useMemo(() => data?.pages.flat() ?? [], [data]);
    const filtering = Object.values(filters).some(Boolean);

    if (user && !allowed) return <Navigate to="/dashboard" replace />;

    const set = <K extends keyof AuditFilters>(k: K, v: AuditFilters[K]) => setFilters(f => ({ ...f, [k]: v }));

    const exportCsv = async () => {
        setExporting(true);
        try {
            const rows = await fetchAuditForExport(filters);
            const blob = new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `commit-audit-${new Date().toISOString().slice(0, 10)}.csv`;
            a.click();
            URL.revokeObjectURL(a.href);
            toast.success(`Exported ${rows.length.toLocaleString()} ${rows.length === 1 ? 'entry' : 'entries'}.`);
        } catch {
            toast.error('The export failed. Try again, or narrow the filters.');
        } finally {
            setExporting(false);
        }
    };

    return (
        <div className={cn(PAGE_WIDTH, 'space-y-6 pb-16')}>
            <PageHeader
                icon={ScrollText}
                title="Audit trail"
                subtitle="Every change in your organisation: who made it, when, from where, and what it was before. Entries can’t be edited or deleted."
                actions={
                    <Button type="button" variant="outline" onClick={exportCsv} disabled={exporting || !entries.length} className="gap-1.5">
                        <Download className="h-4 w-4" aria-hidden />
                        {exporting ? 'Exporting…' : 'Export CSV'}
                    </Button>
                }
            />

            <KpiRow>
                <Kpi label="Today" icon={Activity} value={stats?.today ?? '–'} caption="changes recorded" />
                <Kpi label="Last 7 days" icon={CalendarDays} value={stats?.week ?? '–'} caption="changes recorded" />
                <Kpi label="People active" icon={Users} value={stats?.people ?? '–'} caption="in the last 7 days" />
                <Kpi label="Deletions" icon={Trash2} value={stats?.deleted ?? '–'} caption="in the last 7 days" attention={!!stats?.deleted} />
            </KpiRow>

            <Panel icon={History} title="Activity" note={entries.length ? `${entries.length}${hasNextPage ? '+' : ''} shown` : undefined}>
                {/* Filters */}
                <form
                    className="flex flex-wrap items-end gap-2 border-b border-line px-5 py-4 dark:border-slate-800"
                    onSubmit={e => { e.preventDefault(); set('search', draftSearch); }}
                    role="search"
                    aria-label="Filter the audit trail"
                >
                    <label className="relative min-w-[14rem] flex-1">
                        <span className="sr-only">Search</span>
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
                        <Input value={draftSearch} onChange={e => setDraftSearch(e.target.value)} onBlur={() => set('search', draftSearch)}
                            placeholder="Search by task, project or wording" className="pl-9" />
                    </label>
                    <label>
                        <span className="sr-only">Type</span>
                        <select className={SELECT} value={filters.entity} onChange={e => set('entity', e.target.value as AuditEntity | '')}>
                            <option value="">All types</option>
                            {(Object.keys(ENTITY_LABEL) as AuditEntity[]).filter(k => k !== 'import').map(k => <option key={k} value={k}>{ENTITY_LABEL[k]}</option>)}
                        </select>
                    </label>
                    <label>
                        <span className="sr-only">Action</span>
                        <select className={SELECT} value={filters.action} onChange={e => set('action', e.target.value as AuditAction | '')}>
                            <option value="">All actions</option>
                            {(Object.keys(ACTION_LABEL) as AuditAction[]).filter(k => k !== 'imported').map(k => <option key={k} value={k}>{ACTION_LABEL[k]}</option>)}
                        </select>
                    </label>
                    <label>
                        <span className="sr-only">Person</span>
                        <select className={cn(SELECT, 'max-w-[12rem]')} value={filters.userId} onChange={e => set('userId', e.target.value)}>
                            <option value="">Everyone</option>
                            {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                    </label>
                    <label>
                        <span className="sr-only">Source</span>
                        <select className={SELECT} value={filters.source} onChange={e => set('source', e.target.value as AuditSource | '')}>
                            <option value="">All sources</option>
                            {(Object.keys(SOURCE_LABEL) as AuditSource[]).map(k => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}
                        </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                        From
                        <input type="date" className={SELECT} value={filters.from} max={filters.to || undefined} onChange={e => set('from', e.target.value)} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                        To
                        <input type="date" className={SELECT} value={filters.to} min={filters.from || undefined} onChange={e => set('to', e.target.value)} />
                    </label>
                    {filtering && (
                        <Button type="button" variant="ghost" className="gap-1.5" onClick={() => { setFilters(EMPTY); setDraftSearch(''); }}>
                            <FilterX className="h-4 w-4" aria-hidden />
                            Clear
                        </Button>
                    )}
                </form>

                <div className="px-5 pt-5">
                    {isLoading ? (
                        <div className="flex justify-center py-12"><LoadingSpinner size="md" /></div>
                    ) : isError ? (
                        <p className="pb-6 text-sm text-slate-500 dark:text-slate-400">The audit trail couldn’t be loaded. Try again in a moment.</p>
                    ) : !entries.length ? (
                        <div className="pb-12 pt-6 text-center">
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{filtering ? 'Nothing matches these filters' : 'Nothing recorded yet'}</p>
                            <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
                                {filtering ? 'Try a wider date range or clear the filters.' : 'Changes to tasks, projects, people and settings appear here as they happen.'}
                            </p>
                        </div>
                    ) : (
                        <>
                            <AuditList entries={entries} showEntity />
                            {hasNextPage && (
                                <div className="flex justify-center pb-6">
                                    <Button type="button" variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                                        {isFetchingNextPage ? 'Loading…' : 'Load older entries'}
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </Panel>
        </div>
    );
}
