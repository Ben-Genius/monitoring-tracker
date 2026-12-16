import { supabase } from '@/lib/supabase';
import { useQuery } from '@tanstack/react-query';

export interface User {
    id: string;
    name: string;
    email: string;
    role: 'admin' | 'executive' | 'pa' | 'lead' | 'employee';
    company_id: string | null;
    /** Their home company first, then any others they also work for (shared services). */
    company_ids: string[];
    /** Who they report to; null when no one is set. */
    manager_id?: string | null;
    deactivated_at?: string | null;
}

type Row = Omit<User, 'company_ids'> & { extra?: { company_id: string }[] | null };

/** Adds company_ids from the embedded user_companies rows. */
export function withCompanies<T extends { company_id: string | null; extra?: { company_id: string }[] | null }>(rows: T[]): (Omit<T, 'extra'> & { company_ids: string[] })[] {
    return rows.map(({ extra, ...u }) => ({
        ...u,
        company_ids: [...(u.company_id ? [u.company_id] : []), ...(extra ?? []).map(e => e.company_id).filter(c => c !== u.company_id)],
    }));
}

/**
 * People, optionally those who work in one company: its own staff and
 * anyone from elsewhere who also works there.
 */
export function useUsers(companyId?: string) {
    return useQuery({
        queryKey: ['users', companyId],
        queryFn: async () => {
            let res = await supabase.from('users').select('*, extra:user_companies!user_companies_user_id_fkey(company_id)').order('name');
            // Before the migration is applied there is nothing to embed.
            if (res.error) res = await supabase.from('users').select('*').order('name');
            if (res.error) throw res.error;
            const people = withCompanies((res.data ?? []) as Row[]) as User[];
            return companyId && companyId !== 'all' ? people.filter(p => p.company_ids.includes(companyId)) : people;
        },
    });
}
