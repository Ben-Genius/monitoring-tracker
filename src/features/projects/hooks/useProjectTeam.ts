import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useUsers } from '@/features/users/hooks/useUsers';
import { supabase } from '@/lib/supabase';

/**
 * A project's people: one owner (projects.engineer_id) and its team
 * (project_members). See supabase/migrations/20261215120000_project_team_and_editing.sql.
 */

function friendly(message: string): string {
    if (/row-level security|permission denied/i.test(message)) return 'You can’t change this project’s team.';
    return message;
}

function useRefresh(projectId: string) {
    const qc = useQueryClient();
    return () => {
        qc.invalidateQueries({ queryKey: ['project', projectId] });
        qc.invalidateQueries({ queryKey: ['projects'] });
        qc.invalidateQueries({ queryKey: ['tasks'] });
        qc.invalidateQueries({ queryKey: ['open-tasks-for', projectId] });
    };
}

export function useAddProjectMembers(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (userIds: string[]) => {
            if (!userIds.length) return;
            const { error } = await supabase.from('project_members').insert(userIds.map(user_id => ({ project_id: projectId, user_id })));
            if (error) throw new Error(friendly(error.message));
        },
        onSuccess: refresh,
    });
}

export function useRemoveProjectMember(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (userId: string) => {
            const { data, error } = await supabase.from('project_members').delete()
                .eq('project_id', projectId).eq('user_id', userId).select('user_id');
            if (error) throw new Error(friendly(error.message));
            if (!data?.length) throw new Error(friendly('permission denied'));
        },
        onSuccess: refresh,
    });
}

/** Hands the project to someone else in one step. Resolves to the number of open tasks moved. */
export function useChangeProjectOwner(projectId: string) {
    const refresh = useRefresh(projectId);
    return useMutation({
        mutationFn: async (input: { ownerId: string | null; moveTasks: boolean; keepPrevious: boolean }) => {
            const { data, error } = await supabase.rpc('change_project_owner', {
                p_project: projectId, p_owner: input.ownerId, p_move_tasks: input.moveTasks, p_keep_previous: input.keepPrevious,
            });
            if (error) throw new Error(friendly(error.message));
            return (data as number) ?? 0;
        },
        onSuccess: refresh,
    });
}

/** Open tasks on a project that a person owns or helps on: what a hand-over would move. */
export function useOpenTasksFor(projectId: string, userId: string | null | undefined) {
    return useQuery({
        queryKey: ['open-tasks-for', projectId, userId],
        enabled: !!projectId && !!userId,
        queryFn: async () => {
            const { data, error } = await supabase.from('tasks')
                .select('id, assignee_id, task_assignees(user_id)')
                .eq('project_id', projectId).neq('stage', 'completed').is('archived_at', null);
            if (error) throw error;
            return (data ?? []).filter(t => t.assignee_id === userId || (t.task_assignees as { user_id: string }[] | null)?.some(a => a.user_id === userId)).length;
        },
    });
}

/** Active people who work in the project's company (home or shared services) and can own it or join its team. */
export function useProjectCandidates(companyId: string | undefined) {
    const { data: people = [] } = useUsers(companyId);
    return useMemo(
        () => people.filter(p => !p.deactivated_at && p.role !== 'executive' && !!companyId && p.company_ids.includes(companyId)),
        [people, companyId],
    );
}
