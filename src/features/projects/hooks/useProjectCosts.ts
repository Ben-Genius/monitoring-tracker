import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/hooks/useAuth';

/**
 * A project's cost ledger (supabase/migrations/20261214120000_project_owner_and_costs.sql),
 * with costs recorded against tasks and sign-off for large amounts
 * (20261215200000_task_costs.sql). Approved, spent entries add up to
 * projects.actual_cost in the database, so the project's own figures are
 * refreshed after every change here.
 */

export const COST_CATEGORIES = [
    { value: 'materials', label: 'Materials' },
    { value: 'labour', label: 'Labour' },
    { value: 'equipment', label: 'Equipment and hire' },
    { value: 'subcontractor', label: 'Subcontractors' },
    { value: 'transport', label: 'Transport and logistics' },
    { value: 'permits', label: 'Permits and fees' },
    { value: 'overheads', label: 'Overheads' },
    { value: 'other', label: 'Other' },
] as const;

export type CostCategory = typeof COST_CATEGORIES[number]['value'];
export type CostStatus = 'spent' | 'committed';

export const CATEGORY_LABEL = Object.fromEntries(COST_CATEGORIES.map(c => [c.value, c.label])) as Record<CostCategory, string>;
export const COST_STATUS_LABEL: Record<CostStatus, string> = { spent: 'Spent', committed: 'Committed' };

/** Set by the database: above the sign-off limit, a cost waits for approval before it counts. */
export type CostApproval = 'pending' | 'approved' | 'rejected';

export interface ProjectCost {
    id: string;
    project_id: string;
    title: string;
    category: CostCategory;
    amount: number;
    status: CostStatus;
    incurred_on: string;
    supplier: string | null;
    reference: string | null;
    created_by: string | null;
    created_at: string;
    task_id: string | null;
    approval_status: CostApproval;
    creator?: { name: string } | null;
    task?: { title: string } | null;
    /** Why it was sent back, from its latest sign-off decision. */
    decision_note?: string | null;
}

export type CostInput = Pick<ProjectCost, 'title' | 'category' | 'amount' | 'status' | 'incurred_on' | 'supplier' | 'reference'>
    & { task_id?: string | null };

const COST_SELECT = '*, creator:users!project_costs_created_by_fkey(name), task:tasks!project_costs_task_id_fkey(title)';

/** numeric arrives as a string from PostgREST; sent-back costs get the note that came with the decision. */
async function finish(rows: Record<string, unknown>[]): Promise<ProjectCost[]> {
    const costs = rows.map(c => ({ ...c, amount: Number(c.amount), approval_status: (c.approval_status as CostApproval) ?? 'approved' })) as ProjectCost[];
    const sentBack = costs.filter(c => c.approval_status === 'rejected').map(c => c.id);
    if (sentBack.length) {
        const { data } = await supabase.from('approvals').select('entity_id, comments, updated_at')
            .eq('entity_type', 'cost').eq('status', 'rejected').in('entity_id', sentBack)
            .order('updated_at', { ascending: true });
        const notes = new Map((data ?? []).map(a => [a.entity_id as string, a.comments as string | null]));
        for (const c of costs) if (notes.has(c.id)) c.decision_note = notes.get(c.id) ?? null;
    }
    return costs;
}

export function useProjectCosts(projectId: string, opts: { enabled?: boolean } = {}) {
    return useQuery({
        queryKey: ['project-costs', projectId],
        enabled: !!projectId && opts.enabled !== false,
        queryFn: async () => {
            const { data, error } = await supabase
                .from('project_costs')
                .select(COST_SELECT)
                .eq('project_id', projectId)
                .order('incurred_on', { ascending: false })
                .order('created_at', { ascending: false });
            if (error) throw error;
            return finish(data ?? []);
        },
    });
}

/** The costs recorded against one task: what its assignees see of the project's money. */
export function useTaskCosts(taskId: string | undefined) {
    return useQuery({
        queryKey: ['task-costs', taskId],
        enabled: !!taskId,
        queryFn: async () => {
            const { data, error } = await supabase
                .from('project_costs')
                .select(COST_SELECT)
                .eq('task_id', taskId!)
                .order('incurred_on', { ascending: false })
                .order('created_at', { ascending: false });
            if (error) throw error;
            return finish(data ?? []);
        },
    });
}

/** The database's refusal, said the way someone on the page needs to hear it. */
function friendly(message: string): string {
    if (/row-level security|permission denied/i.test(message)) {
        return 'You don’t have permission to change this cost. An admin can change who records costs in Settings, under Roles and permissions.';
    }
    return message;
}

function useRefresh(projectId: string) {
    const qc = useQueryClient();
    return () => {
        qc.invalidateQueries({ queryKey: ['project-costs', projectId] });
        qc.invalidateQueries({ queryKey: ['task-costs'] });
        // actual_cost on the project changes with the ledger, and large costs ask for sign-off.
        qc.invalidateQueries({ queryKey: ['project', projectId] });
        qc.invalidateQueries({ queryKey: ['projects'] });
        qc.invalidateQueries({ queryKey: ['approvals'] });
    };
}

/** Returns whether the new cost is waiting for sign-off. */
export function useCreateProjectCost(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (input: CostInput): Promise<{ pending: boolean }> => {
            const { data, error } = await supabase.from('project_costs').insert({ ...input, project_id: projectId }).select('approval_status');
            if (error) throw new Error(friendly(error.message));
            return { pending: data?.[0]?.approval_status === 'pending' };
        },
        onSuccess: refresh,
    });
}

export function useUpdateProjectCost(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async ({ id, ...input }: Partial<CostInput> & { id: string }): Promise<{ pending: boolean }> => {
            const { data, error } = await supabase.from('project_costs').update(input).eq('id', id).select('id, approval_status');
            if (error) throw new Error(friendly(error.message));
            // A row the rules hide is "updated" zero times rather than refused.
            if (!data?.length) throw new Error(friendly('permission denied'));
            return { pending: data[0].approval_status === 'pending' };
        },
        onSuccess: refresh,
    });
}

export function useDeleteProjectCost(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (id: string) => {
            const { data, error } = await supabase.from('project_costs').delete().eq('id', id).select('id');
            if (error) throw new Error(friendly(error.message));
            if (!data?.length) throw new Error(friendly('permission denied'));
        },
        onSuccess: refresh,
    });
}

/**
 * The organisation's sign-off limit: costs above it wait for approval unless
 * recorded by someone who may approve them. Null means no sign-off.
 */
export function useCostSignoffLimit() {
    const { user } = useAuth();
    return useQuery({
        queryKey: ['cost-signoff-limit', user?.organization_id ?? null],
        enabled: !!user?.organization_id,
        staleTime: 5 * 60_000,
        queryFn: async (): Promise<number | null> => {
            const { data, error } = await supabase.from('organizations').select('cost_signoff_limit').eq('id', user!.organization_id!).maybeSingle();
            // Before the migration is applied the column doesn't exist: no sign-off.
            if (error) return null;
            return data?.cost_signoff_limit == null ? null : Number(data.cost_signoff_limit);
        },
    });
}

export function useSetCostSignoffLimit() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (limit: number | null) => {
            const { error } = await supabase.rpc('set_cost_signoff_limit', { p_limit: limit });
            if (error) throw error;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['cost-signoff-limit'] });
            qc.invalidateQueries({ queryKey: ['audit'] });
        },
    });
}
