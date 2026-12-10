import { supabase } from '@/lib/supabase';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

export interface ProjectComment {
    id: string;
    project_id: string;
    user_id: string;
    content: string;
    created_at: string;
    updated_at: string;
    user?: {
        name: string;
        avatar_url: string | null;
    };
}

export interface ProjectAttachment {
    id: string;
    project_id: string;
    file_name: string;
    file_type: string;
    file_size: number;
    url: string;
    uploaded_by: string;
    created_at: string;
}

// Comments Hooks
export function useProjectComments(projectId: string) {
    return useQuery({
        queryKey: ['project_comments', projectId],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('project_comments')
                .select(`
                    *,
                    user:users(name)
                `)
                .eq('project_id', projectId)
                .order('created_at', { ascending: false });

            if (error) throw error;
            return data as ProjectComment[];
        },
        enabled: !!projectId,
    });
}

export function useCreateProjectComment() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ project_id, content }: { project_id: string; content: string }) => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('Not authenticated');

            const { data, error } = await supabase
                .from('project_comments')
                .insert({
                    project_id,
                    content,
                    user_id: user.id
                })
                .select()
                .single();

            if (error) throw error;
            return data;
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['project_comments', variables.project_id] });
        },
    });
}

// Attachments Hooks
export function useProjectAttachments(projectId: string) {
    return useQuery({
        queryKey: ['project_attachments', projectId],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('project_attachments')
                .select('*')
                .eq('project_id', projectId)
                .order('created_at', { ascending: false });

            if (error) throw error;
            return data as ProjectAttachment[];
        },
        enabled: !!projectId,
    });
}

export function useCreateProjectAttachment() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (payload: Omit<ProjectAttachment, 'id' | 'created_at'>) => {
            const { data, error } = await supabase
                .from('project_attachments')
                .insert(payload)
                .select()
                .single();

            if (error) throw error;
            return data;
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['project_attachments', variables.project_id] });
        },
    });
}

/**
 * Deletes a project file: the stored file first, then its entry in the list,
 * so the list never points at a missing file. Allowed for the uploader and for
 * admins and leads (supabase/migrations/20261210160000_delete_project_files.sql).
 */
export function useDeleteProjectAttachment() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (asset: Pick<ProjectAttachment, 'id' | 'project_id' | 'url' | 'file_name'>) => {
            if (asset.url?.startsWith('storage://project-files/')) {
                const path = asset.url.slice('storage://project-files/'.length);
                const { data, error } = await supabase.storage.from('project-files').remove([path]);
                if (error) throw new Error(`Couldn’t delete ${asset.file_name}: ${error.message}`);
                // An empty result means the file wasn't removed: not allowed, or already gone.
                if (!data?.length) {
                    const { data: still } = await supabase.storage.from('project-files').list(path.split('/')[0], { search: path.split('/').slice(1).join('/') });
                    if (still?.length) throw new Error(`You can’t delete ${asset.file_name}. Only the person who uploaded it, an admin or a lead can.`);
                }
            }
            const { data, error } = await supabase.from('project_attachments').delete().eq('id', asset.id).select('id');
            if (error) throw new Error(`Couldn’t delete ${asset.file_name}: ${error.message}`);
            if (!data?.length) throw new Error(`You can’t delete ${asset.file_name}. Only the person who uploaded it, an admin or a lead can.`);
        },
        onSuccess: (_, asset) => {
            queryClient.invalidateQueries({ queryKey: ['project_attachments', asset.project_id] });
        },
    });
}
