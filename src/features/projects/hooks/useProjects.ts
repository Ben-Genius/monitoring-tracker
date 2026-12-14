import { supabase } from '@/lib/supabase';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { registerCompanyThemes } from '@/lib/utils';

export interface Project {
    id: string;
    name: string;
    description: string | null;
    company_id: string;
    // 'scheduled' and 'bidding' arrive from the Baserow sync.
    status: 'active' | 'completed' | 'on_hold' | 'scheduled' | 'bidding';
    service_type: string | null;
    /** Who the work is for. Synced from Baserow for mirrored projects. */
    client: string | null;
    contract_value: number;
    /** Total of the project's spent costs, kept by the database from project_costs. */
    actual_cost: number;
    /** Planned cost. Null when no budget has been set. */
    budget: number | null;
    expected_handover: string;
    start_date: string | null;
    created_by: string;
    created_at: string;
    updated_at: string;
    /** Project owner: the person who runs it day to day. Leads oversee every project. */
    engineer_id: string | null;
    /** Set for projects mirrored from Baserow, which owns their owner and budget. */
    baserow_id: number | null;
    owner?: { id: string; name: string; deactivated_at?: string | null } | null;
    /** People working on it alongside the owner. */
    members?: ProjectMember[];
    company?: {
        name: string;
    };
    creator?: {
        name: string;
        email: string;
    };
    tasks?: { id: string; title: string; stage: string }[];
}

export interface ProjectMember {
    user_id: string;
    user: { id: string; name: string; role: string; deactivated_at: string | null } | null;
}

export interface CreateProjectInput {
    name: string;
    description?: string;
    company_id: string;
    service_type?: string;
    contract_value: number;
    expected_handover: string;
    start_date?: string;
    status?: Project['status'];
    engineer_id?: string | null;
    budget?: number | null;
    client?: string | null;
}

/**
 * @param includeArchived show rows whose Baserow source was deleted. Off by
 *        default; the archived view is for reviewing or restoring them.
 */
export function useProjects(companyId?: string, includeArchived = false) {
    return useQuery({
        queryKey: ['projects', companyId, includeArchived],
        queryFn: async () => {
            let query = supabase
                .from('projects')
                .select(`
          *,
          company:companies(name),
          creator:users!projects_created_by_fkey(name),
          owner:users!projects_engineer_id_fkey(id, name, deactivated_at),
          members:project_members(user_id, user:users!project_members_user_id_fkey(id, name, role, deactivated_at)),
          tasks!tasks_project_id_fkey(id, title, stage)
        `)
                .order('created_at', { ascending: false });

            if (!includeArchived) {
                query = query
                    .is('archived_at', null)
                    // The embedded tasks need their own filter: a top-level
                    // condition does not touch embedded rows, so progress
                    // counts would keep counting deleted tasks.
                    .is('tasks.archived_at', null);
            }

            if (companyId) {
                query = query.eq('company_id', companyId);
            }

            const { data, error } = await query;
            if (error) throw error;
            return data as Project[];
        },
    });
}

// Fetch single project
export function useProject(id: string) {
    return useQuery({
        queryKey: ['project', id],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('projects')
                .select(`
          *,
          company:companies(name),
          creator:users!projects_created_by_fkey(name, email),
          owner:users!projects_engineer_id_fkey(id, name, deactivated_at),
          members:project_members(user_id, user:users!project_members_user_id_fkey(id, name, role, deactivated_at)),
          tasks!tasks_project_id_fkey(id, title, stage)
        `)
                .eq('id', id)
                .single();

            if (error) throw error;
            return data as Project;
        },
        enabled: !!id,
    });
}

// Create project
export function useCreateProject() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (input: CreateProjectInput) => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            const { data, error } = await supabase
                .from('projects')
                .insert({
                    ...input,
                    created_by: user.id,
                })
                .select()
                .single();

            if (error) throw error;
            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['projects'] });
        },
    });
}

// Update project
export function useUpdateProject(id: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (input: Partial<CreateProjectInput>) => {
            const { data, error } = await supabase
                .from('projects')
                .update(input)
                .eq('id', id)
                .select()
                .single();

            if (error) throw error;


            return data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['projects'] });
            queryClient.invalidateQueries({ queryKey: ['project', id] });
        },
    });
}

// Fetch all companies
export function useCompanies() {
    return useQuery({
        queryKey: ['companies'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('companies')
                .select('*')
                .order('name');
            if (error) throw error;
            registerCompanyThemes(data ?? []);
            return data;
        },
    });
}

/**
 * The organisation's company when it has exactly one, else null. Most
 * organisations are one business: the company layer (switcher, pickers,
 * "all companies" views) only appears once a second company is added.
 */
export function useOnlyCompany() {
    const { data: companies = [] } = useCompanies();
    return companies.length === 1 ? companies[0] as { id: string; name: string } : null;
}

// Fetch all leads
export function useLeads(companyId?: string) {
    return useQuery({
        queryKey: ['leads', companyId],
        queryFn: async () => {
            let query = supabase
                .from('users')
                .select('*')
                .eq('role', 'lead')
                .order('name');

            if (companyId) {
                query = query.eq('company_id', companyId);
            }

            const { data, error } = await query;
            if (error) throw error;
            return data;
        },
    });
}
