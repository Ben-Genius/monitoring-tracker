import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/**
 * A project's cost ledger (supabase/migrations/20261214120000_project_owner_and_costs.sql).
 * Spent entries add up to projects.actual_cost in the database, so the
 * project's own figures are refreshed after every change here.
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
    creator?: { name: string } | null;
}

export type CostInput = Pick<ProjectCost, 'title' | 'category' | 'amount' | 'status' | 'incurred_on' | 'supplier' | 'reference'>;

export function useProjectCosts(projectId: string) {
    return useQuery({
        queryKey: ['project-costs', projectId],
        enabled: !!projectId,
        queryFn: async () => {
            const { data, error } = await supabase
                .from('project_costs')
                .select('*, creator:users!project_costs_created_by_fkey(name)')
                .eq('project_id', projectId)
                .order('incurred_on', { ascending: false })
                .order('created_at', { ascending: false });
            if (error) throw error;
            // numeric arrives as a string from PostgREST.
            return (data ?? []).map(c => ({ ...c, amount: Number(c.amount) })) as ProjectCost[];
        },
    });
}

/** The database's refusal, said the way someone on the page needs to hear it. */
function friendly(message: string): string {
    if (/row-level security|permission denied/i.test(message)) {
        return 'Only admins, project leads and the project owner can change costs.';
    }
    return message;
}

function useRefresh(projectId: string) {
    const qc = useQueryClient();
    return () => {
        qc.invalidateQueries({ queryKey: ['project-costs', projectId] });
        // actual_cost on the project changes with the ledger.
        qc.invalidateQueries({ queryKey: ['project', projectId] });
        qc.invalidateQueries({ queryKey: ['projects'] });
    };
}

export function useCreateProjectCost(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (input: CostInput) => {
            const { error } = await supabase.from('project_costs').insert({ ...input, project_id: projectId });
            if (error) throw new Error(friendly(error.message));
        },
        onSuccess: refresh,
    });
}

export function useUpdateProjectCost(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async ({ id, ...input }: Partial<CostInput> & { id: string }) => {
            const { data, error } = await supabase.from('project_costs').update(input).eq('id', id).select('id');
            if (error) throw new Error(friendly(error.message));
            // A row the rules hide is "updated" zero times rather than refused.
            if (!data?.length) throw new Error(friendly('permission denied'));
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
