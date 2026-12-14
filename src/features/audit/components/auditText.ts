import type { AuditAction, AuditChange, AuditEntity, AuditSource } from '../hooks/useAuditLog';

/** Plain words for the audit trail's codes. */

export const ACTION_LABEL: Record<AuditAction, string> = {
    created: 'Created',
    updated: 'Changed',
    deleted: 'Deleted',
    stage_changed: 'Moved',
    status_changed: 'Status',
    imported: 'Imported',
    archived: 'Archived',
    restored: 'Restored',
    commented: 'Comment',
    assigned: 'Assigned',
    unassigned: 'Unassigned',
};

export const ENTITY_LABEL: Record<AuditEntity, string> = {
    task: 'Task',
    project: 'Project',
    milestone: 'Milestone',
    approval: 'Approval',
    import: 'Import',
    user: 'Person',
    invite: 'Invite',
    company: 'Company',
    organization: 'Organisation',
    template: 'Template',
};

export const SOURCE_LABEL: Record<AuditSource, string> = {
    app: 'Commit app',
    whatsapp: 'WhatsApp',
    sync: 'Baserow sync',
    system: 'Automatic',
};

const FIELD_NAMES: Record<string, string> = {
    assignee_id: 'Owner',
    due_date: 'Due date',
    progress_percent: 'Progress',
    is_urgent: 'Urgent',
    blocker_description: 'Blocker',
    acknowledged_at: 'Accepted',
    acknowledged_by: 'Accepted by',
    completed_at: 'Completed',
    started_at: 'Started',
    archived_at: 'Archived',
    deactivated_at: 'Deactivated',
    contract_value: 'Contract value',
    actual_cost: 'Actual cost',
    engineer_id: 'Project owner',
    budget: 'Budget',
    incurred_on: 'Date',
    expected_handover: 'Expected handover',
    brand_primary: 'Brand colour',
    brand_secondary: 'Brand colour (dark)',
    brand_accent: 'Brand colour (light)',
    logo_path: 'Logo',
    manager_id: 'Reports to',
    company_id: 'Company',
    project_id: 'Project',
    is_completed: 'Done',
    ai_summary: 'AI summary',
};

export function fieldName(key: string): string {
    if (FIELD_NAMES[key]) return FIELD_NAMES[key];
    const words = key.replace(/_id$/, '').replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A value as people read it: names for references, dates as dates, yes/no for flags. */
export function valueText(key: string, change: AuditChange, side: 'old' | 'new'): string {
    const label = side === 'old' ? change.old_label : change.new_label;
    if (label) return label;
    const v = side === 'old' ? change.old : change.new;
    if (v == null || v === '') return '—';
    if (v === 'true') return 'Yes';
    if (v === 'false') return 'No';
    if (key === 'progress_percent') return `${v}%`;
    if (ISO_DATE.test(v)) return new Date(`${v}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    if (ISO_TIME.test(v)) return new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (/^[0-9a-f-]{36}$/i.test(v)) return 'another record';
    if (key === 'stage' || key === 'status' || key === 'role') return v.replace(/_/g, ' ');
    return v;
}

export function when(iso: string): string {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
