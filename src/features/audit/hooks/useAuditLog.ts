import { supabase } from '@/lib/supabase';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

/**
 * The audit trail. Rows are written only by the database (triggers in
 * supabase/migrations/20261210130000_audit_trail.sql); the app just reads.
 * Row-level security decides what each person sees: admins, executives and
 * PAs see their organisation, everyone else the work they can see.
 */

export type AuditAction =
    | 'created' | 'updated' | 'deleted' | 'stage_changed' | 'status_changed' | 'imported'
    | 'archived' | 'restored' | 'commented' | 'assigned' | 'unassigned';

export type AuditEntity =
    | 'project' | 'task' | 'milestone' | 'approval' | 'import' | 'user' | 'invite' | 'company' | 'organization' | 'template';

export type AuditSource = 'app' | 'whatsapp' | 'sync' | 'system';

export interface AuditChange { old?: string; new?: string; old_label?: string; new_label?: string }

export interface AuditEntry {
    id: string;
    entity_type: AuditEntity;
    entity_id: string;
    entity_label: string | null;
    action: AuditAction;
    field: string | null;
    old_value: string | null;
    new_value: string | null;
    changes: Record<string, AuditChange> | null;
    summary: string;
    user_id: string | null;
    source: AuditSource;
    created_at: string;
    user?: { name: string } | null;
}

const COLUMNS = 'id, entity_type, entity_id, entity_label, action, field, old_value, new_value, changes, summary, user_id, source, created_at, user:users(name)';

/** The history of one task, project or milestone. */
export function useAuditLog(entityType: string, entityId: string, limit = 100) {
    return useQuery({
        queryKey: ['audit_log', entityType, entityId, limit],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('audit_log')
                .select(COLUMNS)
                .eq('entity_type', entityType)
                .eq('entity_id', entityId)
                .order('created_at', { ascending: false })
                .limit(limit);
            if (error) throw error;
            return (data ?? []) as unknown as AuditEntry[];
        },
        enabled: !!entityId,
    });
}

/** The latest entries, for the dashboard. */
export function useRecentAuditLogs(limit = 20) {
    return useQuery({
        queryKey: ['audit_log', 'recent', limit],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('audit_log')
                .select(COLUMNS)
                .order('created_at', { ascending: false })
                .limit(limit);
            if (error) throw error;
            return (data ?? []) as unknown as AuditEntry[];
        },
    });
}

export interface AuditFilters {
    entity?: AuditEntity | '';
    action?: AuditAction | '';
    userId?: string;
    source?: AuditSource | '';
    /** yyyy-mm-dd, inclusive, in the viewer's time zone. */
    from?: string;
    to?: string;
    search?: string;
}

export const AUDIT_PAGE_SIZE = 50;

function filtered(f: AuditFilters) {
    let q = supabase.from('audit_log').select(COLUMNS);
    if (f.entity) q = q.eq('entity_type', f.entity);
    if (f.action) q = q.eq('action', f.action);
    if (f.userId) q = q.eq('user_id', f.userId);
    if (f.source) q = q.eq('source', f.source);
    if (f.from) q = q.gte('created_at', new Date(`${f.from}T00:00:00`).toISOString());
    if (f.to) q = q.lt('created_at', new Date(new Date(`${f.to}T00:00:00`).getTime() + 86_400_000).toISOString());
    const term = f.search?.trim().replace(/[%,()]/g, ' ');
    if (term) q = q.or(`summary.ilike.%${term}%,entity_label.ilike.%${term}%`);
    return q.order('created_at', { ascending: false }).order('id', { ascending: false });
}

/** The whole log with filters, a page at a time (the Audit page). */
export function useAuditSearch(f: AuditFilters) {
    return useInfiniteQuery({
        queryKey: ['audit_log', 'search', f],
        initialPageParam: 0,
        queryFn: async ({ pageParam }) => {
            const { data, error } = await filtered(f).range(pageParam, pageParam + AUDIT_PAGE_SIZE - 1);
            if (error) throw error;
            return (data ?? []) as unknown as AuditEntry[];
        },
        getNextPageParam: (last, all) => (last.length === AUDIT_PAGE_SIZE ? all.length * AUDIT_PAGE_SIZE : undefined),
    });
}

/** Every entry matching the filters, up to `max`, for export. */
export async function fetchAuditForExport(f: AuditFilters, max = 10_000): Promise<AuditEntry[]> {
    const out: AuditEntry[] = [];
    for (let from = 0; from < max; from += 1000) {
        const { data, error } = await filtered(f).range(from, Math.min(from + 999, max - 1));
        if (error) throw error;
        out.push(...((data ?? []) as unknown as AuditEntry[]));
        if (!data || data.length < 1000) break;
    }
    return out;
}
