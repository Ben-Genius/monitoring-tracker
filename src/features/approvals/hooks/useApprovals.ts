import { supabase } from '@/lib/supabase';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

export interface Approval {
    id: string;
    project_id: string;
    requester_id: string;
    lead_id?: string | null;
    approved_by?: string | null;
    type: string;
    title?: string;
    content: string;
    entity_type: string;
    entity_id: string;
    status: 'pending' | 'approved' | 'rejected';
    comments: string | null;
    created_at: string;
    updated_at?: string;
    requester?: {
        name: string;
        email: string;
    };
    approver?: {
        name: string;
        email: string;
    };
    lead?: {
        name: string;
        email: string;
    };
    project?: {
        name: string;
        company_id: string;
        /** For deciding who may sign it off (Roles and permissions). */
        engineer_id?: string | null;
        members?: { user_id: string }[] | null;
    };
}

/** What a request is about, as people say it. */
export type ApprovalKind = 'task' | 'project_completion' | 'cost' | 'other';
export const approvalKind = (a: Pick<Approval, 'entity_type'>): ApprovalKind =>
    a.entity_type === 'task' || a.entity_type === 'project_completion' || a.entity_type === 'cost' ? a.entity_type : 'other';
export const KIND_LABEL: Record<ApprovalKind, string> = {
    task: 'Task sign-off',
    project_completion: 'Project close-out',
    cost: 'Large cost',
    other: 'Other request',
};

/** The permission that decides a request of this kind (Roles and permissions). */
export const DECIDE_PERMISSION = {
    task: 'approvals.decide',
    project_completion: 'project.complete',
    cost: 'costs.approve',
    other: 'approvals.decide',
} as const satisfies Record<ApprovalKind, string>;

const LIST_SELECT = `
    id, project_id, requester_id, approved_by, type, title, content, entity_type, entity_id, status, comments, created_at, updated_at,
    requester:users!approvals_requester_id_fkey(name, email),
    approver:users!approvals_approved_by_fkey(name, email),
    project:projects!inner(name, company_id, engineer_id, members:project_members(user_id))
`;

/**
 * Requests waiting for a decision, oldest first so nothing is left to rot.
 * The waiting queue stays small in practice, so it is loaded whole and
 * filtered on the page.
 */
export function useApprovalQueue(companyId?: string) {
    return useQuery({
        queryKey: ['approvals', 'queue', companyId],
        queryFn: async () => {
            let q = supabase.from('approvals').select(LIST_SELECT).eq('status', 'pending').order('created_at', { ascending: true });
            if (companyId && companyId !== 'all') q = q.eq('project.company_id', companyId);
            const { data, error } = await q;
            if (error) throw error;
            return (data ?? []) as unknown as Approval[];
        },
    });
}

export const HISTORY_PAGE = 20;

/** Decided requests, newest first, a page at a time with the filters applied in the database. */
export function useApprovalHistory(opts: { companyId?: string; status: 'all' | 'approved' | 'rejected'; kind: 'all' | ApprovalKind; search: string; page: number }) {
    const { companyId, status, kind, search, page } = opts;
    return useQuery({
        queryKey: ['approvals', 'history', companyId, status, kind, search, page],
        placeholderData: prev => prev,
        queryFn: async () => {
            let q = supabase.from('approvals').select(LIST_SELECT, { count: 'exact' })
                .neq('status', 'pending')
                .order('updated_at', { ascending: false, nullsFirst: false })
                .order('created_at', { ascending: false })
                .range(page * HISTORY_PAGE, page * HISTORY_PAGE + HISTORY_PAGE - 1);
            if (companyId && companyId !== 'all') q = q.eq('project.company_id', companyId);
            if (status !== 'all') q = q.eq('status', status);
            if (kind === 'task') q = q.eq('entity_type', 'task');
            else if (kind === 'project_completion') q = q.eq('entity_type', 'project_completion');
            else if (kind === 'cost') q = q.eq('entity_type', 'cost');
            else if (kind === 'other') q = q.not('entity_type', 'in', '(task,project_completion,cost)');
            // Characters PostgREST treats as syntax inside or() are dropped.
            const term = search.trim().replace(/[,()*%\\]/g, ' ').trim();
            if (term) q = q.or(`title.ilike.*${term}*,content.ilike.*${term}*,comments.ilike.*${term}*`);
            const { data, error, count } = await q;
            if (error) throw error;
            return { rows: (data ?? []) as unknown as Approval[], total: count ?? 0 };
        },
    });
}

/** Decisions in the last 30 days, for the page's summary. */
export function useApprovalStats(companyId?: string) {
    return useQuery({
        queryKey: ['approvals', 'stats', companyId],
        queryFn: async () => {
            const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
            const count = async (status: 'approved' | 'rejected') => {
                let q = supabase.from('approvals').select('id, project:projects!inner(company_id)', { count: 'exact', head: true })
                    .eq('status', status).gte('updated_at', since);
                if (companyId && companyId !== 'all') q = q.eq('project.company_id', companyId);
                const { count: n, error } = await q;
                if (error) throw error;
                return n ?? 0;
            };
            const [approved, rejected] = await Promise.all([count('approved'), count('rejected')]);
            return { approved, rejected };
        },
    });
}

/** The latest request to close a project, so its page can say where it stands. */
export function useProjectCloseOutRequest(projectId: string) {
    return useQuery({
        queryKey: ['approvals', 'close-out', projectId],
        enabled: !!projectId,
        queryFn: async () => {
            const { data, error } = await supabase.from('approvals')
                .select('id, status, comments, content, created_at, updated_at, requester:users!approvals_requester_id_fkey(name, email), approver:users!approvals_approved_by_fkey(name, email)')
                .eq('project_id', projectId).eq('entity_type', 'project_completion')
                .order('created_at', { ascending: false }).limit(1).maybeSingle();
            if (error) throw error;
            return data as unknown as Pick<Approval, 'id' | 'status' | 'comments' | 'content' | 'created_at' | 'updated_at' | 'requester' | 'approver'> | null;
        },
    });
}

export interface CreateApprovalInput {
    project_id: string;
    requester_id: string;
    lead_id?: string | null;
    type: string;
    title?: string;
    content: string;
    entity_type: string;
    entity_id: string;
    comments: string;
    status?: 'pending' | 'approved' | 'rejected';
}

export function useApprovals(companyId?: string) {
    return useQuery({
        queryKey: ['approvals', companyId],
        queryFn: async () => {
            const query = supabase
                .from('approvals')
                .select(`
                    *,
                    requester:users!approvals_requester_id_fkey(name, email),
                    project:projects!approvals_project_id_fkey(name, company_id)
                `)
                .order('created_at', { ascending: false });

            const { data, error } = await query;
            if (error) throw error;
            // Filter here: .eq('project.company_id') on a non-inner embed never removed rows.
            const rows = (data ?? []) as (Approval & { project?: { company_id?: string } | null })[];
            return (companyId && companyId !== 'all' ? rows.filter(a => a.project?.company_id === companyId) : rows) as Approval[];
        },
    });
}

export function usePendingApprovals() {
    return useQuery({
        queryKey: ['approvals', 'pending'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('approvals')
                .select(`
                    *,
                    requester:users!approvals_requester_id_fkey(name, email),
                    project:projects!approvals_project_id_fkey(name)
                `)
                .eq('status', 'pending')
                .order('created_at', { ascending: false });

            if (error) throw error;
            return data as Approval[];
        },
    });
}

export function useCreateApproval() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (input: CreateApprovalInput) => {
            const { data, error } = await supabase
                .from('approvals')
                .insert([input])
                .select(`
                    *,
                    requester:users!approvals_requester_id_fkey(name, email),
                    project:projects!approvals_project_id_fkey(name)
                `)
                .single();

            if (error) throw error;
            return data as Approval;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['approvals'] });
        },
    });
}

export function useProcessApproval() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, status, comments }: {
            id: string,
            status: 'approved' | 'rejected',
            comments?: string
        }) => {
            // First, get the approval details to know what to update
            const { data: approval, error: fetchError } = await supabase
                .from('approvals')
                .select('*, project:projects!approvals_project_id_fkey(id, status)')
                .eq('id', id)
                .single();

            if (fetchError) throw fetchError;

            // Update the approval status, and record who decided and when.
            const { data: { user: decider } } = await supabase.auth.getUser();
            const updateData: Record<string, unknown> = { status, approved_by: decider?.id ?? null, updated_at: new Date().toISOString() };
            if (comments !== undefined) updateData.comments = comments;

            const { data, error } = await supabase
                .from('approvals')
                .update(updateData)
                .eq('id', id)
                .select(`
                    *,
                    requester:users!approvals_requester_id_fkey(name, email),
                    project:projects!approvals_project_id_fkey(name, company_id)
                `)
                .single();

            if (error) throw error;

            // An approved close-out completes the project, whatever its status
            // became while the request waited (active, on hold, …).
            if (status === 'approved' && approval.entity_type === 'project_completion' && approval.project?.status !== 'completed') {
                const { error: projectError } = await supabase
                    .from('projects')
                    .update({ status: 'completed' })
                    .eq('id', approval.project_id);
                if (projectError) throw new Error(`The approval was saved, but the project couldn’t be marked completed: ${projectError.message}`);
            }

            // A finished task: tell the owner on the task itself, and if it was
            // sent back, reopen it so it shows as work in progress again.
            if (approval.entity_type === 'task' && approval.entity_id) {
                const { data: { user } } = await supabase.auth.getUser();
                const note = comments?.trim();
                if (status === 'rejected') {
                    const { error: reopenError } = await supabase
                        .from('tasks')
                        .update({ stage: 'in_progress', completed_at: null })
                        .eq('id', approval.entity_id);
                    if (reopenError) throw new Error(`The decision was saved, but the task couldn’t be reopened: ${reopenError.message}`);
                }
                if (user) {
                    await supabase.from('task_comments').insert({
                        task_id: approval.entity_id,
                        user_id: user.id,
                        kind: 'comment',
                        comment: status === 'approved'
                            ? `Approved.${note ? ` ${note}` : ''}`
                            : `Sent back for more work: ${note || 'see the lead for details.'}`,
                        evidence: [],
                    });
                }
            }

            return data as Approval;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['approvals'] });
            queryClient.invalidateQueries({ queryKey: ['projects'] });
            queryClient.invalidateQueries({ queryKey: ['project'] });
            queryClient.invalidateQueries({ queryKey: ['tasks'] });
            queryClient.invalidateQueries({ queryKey: ['completion-review'] });
            queryClient.invalidateQueries({ queryKey: ['project-costs'] });
            queryClient.invalidateQueries({ queryKey: ['task-costs'] });
        },
    });
}
