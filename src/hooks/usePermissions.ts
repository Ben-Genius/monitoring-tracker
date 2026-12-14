import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/hooks/useAuth';
import {
    DEFAULT_SETTINGS, decide, decideOnTask, mightDo,
    type CatalogueEntry, type Grantee, type PermissionKey, type PermissionProject, type PermissionSettings, type PermissionTask, type RoleOverride,
} from '@/lib/rolePermissions';

const KEY = ['role-permissions'] as const;

/** The permission catalogue and this organisation's changes to it. */
export function usePermissionSettings() {
    const { user } = useAuth();
    return useQuery({
        queryKey: [...KEY, user?.organization_id ?? null],
        enabled: !!user,
        staleTime: 5 * 60_000,
        queryFn: async (): Promise<PermissionSettings & { updated: { at: string; by: string | null } | null }> => {
            const [cat, over] = await Promise.all([
                supabase.from('permission_catalogue').select('key, area, label, description, sort, applies_to, default_roles').order('sort'),
                supabase.from('role_permissions')
                    .select('role, permission, allowed, updated_at, updater:users!role_permissions_updated_by_fkey(name)')
                    .order('updated_at', { ascending: false }),
            ]);
            if (cat.error) throw cat.error;
            if (over.error) throw over.error;
            const rows = (over.data ?? []) as unknown as (RoleOverride & { updated_at: string; updater: { name: string } | null })[];
            return {
                catalogue: (cat.data ?? []) as CatalogueEntry[],
                overrides: rows.map(({ role, permission, allowed }) => ({ role, permission, allowed })),
                updated: rows[0] ? { at: rows[0].updated_at, by: rows[0].updater?.name ?? null } : null,
            };
        },
    });
}

/**
 * `can('costs.record', project)`: whether the signed-in person may do it, by
 * the same rule the database applies. Uses the shipped defaults until the
 * organisation's settings arrive.
 */
export function useCan() {
    const { user } = useAuth();
    const { data, isPending, isError } = usePermissionSettings();
    const settings: PermissionSettings = data && data.catalogue.length ? data : DEFAULT_SETTINGS;

    const can = useCallback(
        (perm: PermissionKey, project?: PermissionProject) => decide(settings, user, perm, project),
        [settings, user],
    );
    const canOnTask = useCallback(
        (perm: PermissionKey, project: PermissionProject, task: PermissionTask) => decideOnTask(settings, user, perm, project, task),
        [settings, user],
    );
    const might = useCallback((perm: PermissionKey) => mightDo(settings, user, perm), [settings, user]);
    // False until the organisation's settings arrive (or fail, leaving the defaults).
    const ready = !!user && (!isPending || isError);
    return useMemo(() => ({ can, canOnTask, mightDo: might, ready }), [can, canOnTask, might, ready]);
}

export interface PermissionChange { role: Grantee; permission: PermissionKey; allowed: boolean }

export function useSavePermissions() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (changes: PermissionChange[]) => {
            const { data, error } = await supabase.rpc('set_role_permissions', { p_changes: changes });
            if (error) throw error;
            return data as number;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: KEY });
            qc.invalidateQueries({ queryKey: ['audit'] });
        },
    });
}

export function useResetPermissions() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async () => {
            const { data, error } = await supabase.rpc('reset_role_permissions');
            if (error) throw error;
            return data as number;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: KEY });
            qc.invalidateQueries({ queryKey: ['audit'] });
        },
    });
}
