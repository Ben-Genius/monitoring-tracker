import type { ProjectCost } from '../hooks/useProjectCosts';

/**
 * A project's money in one place, so every screen does the same sums.
 *
 *   spent      paid or invoiced (projects.actual_cost is the same total)
 *   committed  ordered or agreed, not yet spent
 *   awaiting   above the sign-off limit and not approved yet: counted in
 *              neither of the above until it is
 *   left       budget still free once commitments are paid
 *   forecast   what the job will cost: at least the budget, more if spending
 *              and commitments already exceed it
 */
export interface CostSummary {
    contract: number;
    budget: number | null;
    spent: number;
    committed: number;
    awaiting: number;
    awaitingCount: number;
    left: number | null;
    /** Share of the budget spent or committed, 0–100+. Null without a budget. */
    usedPct: number | null;
    forecast: number;
    /** Margin if the forecast holds. Null without a contract value or any cost. */
    forecastMargin: number | null;
    /** Margin on what has been spent so far. Null until something is spent. */
    marginToDate: number | null;
    overBudget: boolean;
}

export function summariseCosts(
    project: { contract_value: number | string | null; budget: number | string | null; actual_cost: number | string | null },
    allCosts?: (Pick<ProjectCost, 'amount' | 'status'> & { approval_status?: ProjectCost['approval_status'] })[],
): CostSummary {
    const contract = Number(project.contract_value) || 0;
    const budget = project.budget == null || project.budget === '' ? null : Number(project.budget);
    // Only approved costs count, as in the database's actual_cost.
    const costs = allCosts?.filter(c => (c.approval_status ?? 'approved') === 'approved');
    const waiting = allCosts?.filter(c => c.approval_status === 'pending') ?? [];
    const spent = costs ? costs.filter(c => c.status === 'spent').reduce((s, c) => s + c.amount, 0) : Number(project.actual_cost) || 0;
    const committed = costs ? costs.filter(c => c.status === 'committed').reduce((s, c) => s + c.amount, 0) : 0;
    const exposure = spent + committed;
    const hasBudget = budget !== null && budget > 0;
    const forecast = hasBudget ? Math.max(budget, exposure) : exposure;
    return {
        contract,
        budget: hasBudget ? budget : null,
        spent,
        committed,
        awaiting: waiting.reduce((s, c) => s + c.amount, 0),
        awaitingCount: waiting.length,
        left: hasBudget ? budget - exposure : null,
        usedPct: hasBudget ? (exposure / budget) * 100 : null,
        forecast,
        forecastMargin: contract > 0 && forecast > 0 ? ((contract - forecast) / contract) * 100 : null,
        marginToDate: contract > 0 && spent > 0 ? ((contract - spent) / contract) * 100 : null,
        overBudget: hasBudget && exposure > budget,
    };
}
