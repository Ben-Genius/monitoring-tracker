import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { formatCurrencyCompact } from '@/lib/utils';
import { summariseCosts } from '../utils/costs';

/**
 * Is this project ready to close? Open and blocked tasks, milestones, unpaid
 * commitments and spending against the budget, read with the viewer's own
 * access. Used by the close-out request and by the reviewer.
 */

export interface Readiness {
    tasks: { total: number; open: number; blocked: number; openTitles: string[] };
    milestones: { total: number; open: number };
    money: ReturnType<typeof summariseCosts>;
    /** Things worth a second look before closing. Empty means nothing stands out. */
    gaps: string[];
    /** Money gaps, kept apart so they're shown only to people who may see the money. */
    moneyGaps: string[];
}

export function useProjectReadiness(projectId: string, enabled = true) {
    return useQuery({
        queryKey: ['project-readiness', projectId],
        enabled: enabled && !!projectId,
        staleTime: 15_000,
        queryFn: async (): Promise<Readiness> => {
            const [projectR, tasksR, msR, costsR] = await Promise.all([
                // No row when this person may not see the money: the money checks then read as clear (and aren't shown).
                supabase.from('project_money').select('contract_value, budget, actual_cost').eq('project_id', projectId).maybeSingle(),
                supabase.from('tasks').select('title, stage').eq('project_id', projectId).is('archived_at', null),
                supabase.from('milestones').select('status').eq('project_id', projectId),
                supabase.from('project_costs').select('amount, status, approval_status').eq('project_id', projectId),
            ]);
            if (projectR.error) throw projectR.error;
            const tasks = (tasksR.data ?? []) as { title: string; stage: string }[];
            const ms = (msR.data ?? []) as { status: string }[];
            const costs = (costsR.data ?? []).map(c => ({
                amount: Number(c.amount), status: c.status as 'spent' | 'committed',
                approval_status: (c.approval_status ?? 'approved') as 'pending' | 'approved' | 'rejected',
            }));
            const open = tasks.filter(t => t.stage !== 'completed');
            const blocked = open.filter(t => t.stage === 'blockers');
            const msOpen = ms.filter(m => m.status !== 'completed' && m.status !== 'cancelled').length;
            const money = summariseCosts(projectR.data ?? { contract_value: 0, budget: null, actual_cost: 0 }, costsR.error ? undefined : costs);

            const gaps: string[] = [];
            if (blocked.length) gaps.push(`${blocked.length} ${blocked.length === 1 ? 'task is' : 'tasks are'} blocked`);
            if (open.length - blocked.length > 0) gaps.push(`${open.length - blocked.length} ${open.length - blocked.length === 1 ? 'task is' : 'tasks are'} still open`);
            if (msOpen) gaps.push(`${msOpen} ${msOpen === 1 ? 'milestone isn’t' : 'milestones aren’t'} done`);
            const moneyGaps: string[] = [];
            if (money.committed > 0) moneyGaps.push(`${formatCurrencyCompact(money.committed)} of costs ordered but not yet marked spent`);
            if (money.overBudget) moneyGaps.push('Costs are over budget');
            if (money.awaitingCount) moneyGaps.push(`${money.awaitingCount} ${money.awaitingCount === 1 ? 'large cost is' : 'large costs are'} waiting for sign-off (${formatCurrencyCompact(money.awaiting)})`);

            return {
                tasks: { total: tasks.length, open: open.length, blocked: blocked.length, openTitles: [...blocked, ...open.filter(t => t.stage !== 'blockers')].map(t => t.title).slice(0, 5) },
                milestones: { total: ms.length, open: msOpen },
                money,
                gaps,
                moneyGaps,
            };
        },
    });
}
