import type { Project } from '../hooks/useProjects';
import { summariseCosts } from './costs';

export const SERVICE_TYPES = [
    { label: 'Construction', value: 'construction' },
    { label: 'Logistics', value: 'logistics' },
    { label: 'Technical', value: 'technical' },
    { label: 'Manpower', value: 'manpower' },
    { label: 'Energy', value: 'energy' },
    { label: 'Mining', value: 'mining' },
];

export const STATUS_LABEL: Record<Project['status'], string> = {
    bidding: 'Bidding',
    scheduled: 'Scheduled',
    active: 'Active',
    on_hold: 'On hold',
    completed: 'Completed',
};

/** A project plus the figures the list sorts and searches on. */
export interface ProjectRow extends Project {
    company_name: string;
    /** Empty when nobody owns the project yet. */
    owner_name: string;
    /** For filtering and display: the owner's name, "(has left)" when deactivated, or "No owner". */
    owner_label: string;
    /** Owner and team, for search. */
    team_names: string;
    open_tasks: number;
    blocked_tasks: number;
    done_tasks: number;
    total_tasks: number;
    progress: number;
    /** Open work weighted by blockers, so the default sort surfaces trouble first. */
    attention: number;
    /** Null when no cost is recorded: a margin would be meaningless, not 100%. */
    margin: number | null;
    /** Share of the budget spent so far; null without a budget. */
    budget_used: number | null;
    /** False when this person may not see the project's money (Roles and permissions); the figures are then blanked. */
    money_visible: boolean;
}

export function toProjectRow(p: Project, moneyVisible = true): ProjectRow {
    const tasks = p.tasks ?? [];
    const done = tasks.filter(t => t.stage === 'completed').length;
    const blocked = tasks.filter(t => t.stage === 'blockers').length;
    const open = tasks.length - done;
    const money = summariseCosts(p);
    const hidden = moneyVisible ? {} : { contract_value: 0, budget: null, actual_cost: 0 };
    return {
        ...p,
        ...hidden,
        money_visible: moneyVisible,
        company_name: p.company?.name ?? '',
        owner_name: p.owner?.name ?? '',
        owner_label: p.owner ? `${p.owner.name}${p.owner.deactivated_at ? ' (has left)' : ''}` : 'No owner',
        team_names: [p.owner?.name, ...(p.members ?? []).map(m => m.user?.name)].filter(Boolean).join(', '),
        open_tasks: open,
        blocked_tasks: blocked,
        done_tasks: done,
        total_tasks: tasks.length,
        progress: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
        attention: blocked * 1000 + open,
        margin: moneyVisible ? money.marginToDate : null,
        budget_used: moneyVisible && money.budget !== null ? (money.spent / money.budget) * 100 : null,
    };
}
