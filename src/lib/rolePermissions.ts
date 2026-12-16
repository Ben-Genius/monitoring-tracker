import { worksFor, type Role } from './permissions';

/**
 * Permissions an admin can change in Settings → Roles and permissions.
 *
 * The database is the authority (permission_catalogue, role_permissions and
 * private.can() in 20261215130000_configurable_permissions.sql); `decide`
 * below asks the same question the same way, so the app only offers what the
 * database will allow.
 */

export type PermissionKey =
    | 'project.create' | 'project.edit' | 'project.delete' | 'project.move_company'
    | 'project.assign_owner' | 'project.manage_team' | 'costs.record' | 'costs.approve' | 'money.view'
    | 'project.request_close_out' | 'project.complete' | 'approvals.decide';

/** Who a permission is granted to: a role, or a relationship to the project or task. */
export type Grantee = Exclude<Role, 'admin'> | 'owner' | 'member' | 'assignee';

export const GRANTEES: Grantee[] = ['executive', 'pa', 'lead', 'employee', 'owner', 'member', 'assignee'];

export const GRANTEE_LABEL: Record<Grantee, string> = {
    executive: 'Executive',
    pa: 'Executive PA',
    lead: 'Project lead',
    employee: 'Staff',
    owner: 'Project owner',
    member: 'Team member',
    assignee: 'Task assignee',
};

export const GRANTEE_HINT: Record<Grantee, string> = {
    executive: 'Sees every company',
    pa: 'Sees every company',
    lead: 'Their own company',
    employee: 'Their own work',
    owner: 'On projects they own',
    member: 'On projects they’re on',
    assignee: 'On tasks they’re assigned',
};

export interface CatalogueEntry {
    key: PermissionKey;
    area: string;
    label: string;
    description: string;
    sort: number;
    applies_to: Grantee[];
    default_roles: Grantee[];
}

export interface RoleOverride {
    role: Grantee;
    permission: PermissionKey;
    allowed: boolean;
}

export interface PermissionSettings {
    catalogue: CatalogueEntry[];
    overrides: RoleOverride[];
}

/**
 * The catalogue as shipped. Used until the organisation's settings load (and
 * if the migration isn't applied yet), so nothing flickers on or off.
 */
export const DEFAULT_CATALOGUE: CatalogueEntry[] = [
    { key: 'project.create', area: 'Projects', label: 'Create projects', description: '', sort: 10, applies_to: ['executive', 'pa', 'lead', 'employee'], default_roles: ['lead'] },
    { key: 'project.edit', area: 'Projects', label: 'Edit project details', description: '', sort: 20, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner', 'member'], default_roles: ['pa', 'lead', 'owner'] },
    { key: 'project.delete', area: 'Projects', label: 'Delete projects', description: '', sort: 30, applies_to: ['executive', 'pa', 'lead', 'employee'], default_roles: ['lead'] },
    { key: 'project.move_company', area: 'Projects', label: 'Move projects between companies', description: '', sort: 40, applies_to: ['executive', 'pa', 'lead'], default_roles: [] },
    { key: 'project.assign_owner', area: 'People on projects', label: 'Choose the project owner', description: '', sort: 50, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner'], default_roles: ['pa', 'lead'] },
    { key: 'project.manage_team', area: 'People on projects', label: 'Add and remove team members', description: '', sort: 60, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner'], default_roles: ['pa', 'lead', 'owner'] },
    { key: 'money.view', area: 'Costs', label: 'See contract values, budgets and costs', description: '', sort: 65, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner', 'member'], default_roles: ['executive', 'pa', 'lead', 'owner', 'member'] },
    { key: 'costs.record', area: 'Costs', label: 'Record and edit costs', description: '', sort: 70, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner', 'member', 'assignee'], default_roles: ['lead', 'owner', 'member', 'assignee'] },
    { key: 'costs.approve', area: 'Costs', label: 'Approve large costs', description: '', sort: 75, applies_to: ['executive', 'pa', 'lead', 'owner'], default_roles: ['lead'] },
    { key: 'project.request_close_out', area: 'Sign-off', label: 'Ask to close out a project', description: '', sort: 80, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner', 'member'], default_roles: ['lead', 'owner', 'member'] },
    { key: 'project.complete', area: 'Sign-off', label: 'Close out and reopen projects', description: '', sort: 90, applies_to: ['executive', 'pa', 'lead', 'owner'], default_roles: ['lead'] },
    { key: 'approvals.decide', area: 'Sign-off', label: 'Sign off finished tasks', description: '', sort: 100, applies_to: ['executive', 'pa', 'lead', 'employee', 'owner'], default_roles: ['lead'] },
];

export const DEFAULT_SETTINGS: PermissionSettings = { catalogue: DEFAULT_CATALOGUE, overrides: [] };

/** Does this role or relationship have the permission? Mirrors private.role_allows(). */
export function roleAllows(settings: PermissionSettings, role: Role | Grantee, perm: PermissionKey): boolean {
    if (role === 'admin') return true;
    const override = settings.overrides.find(o => o.role === role && o.permission === perm);
    if (override) return override.allowed;
    // A permission newer than the database's catalogue falls back to the shipped default.
    const entry = settings.catalogue.find(c => c.key === perm) ?? DEFAULT_CATALOGUE.find(c => c.key === perm);
    return !!entry && entry.default_roles.includes(role) && entry.applies_to.includes(role);
}

export type PermissionActor = { id: string; role: Role; company_id?: string | null; company_ids?: string[]; deactivated_at?: string | null } | null | undefined;
export type PermissionProject = {
    engineer_id?: string | null;
    company_id?: string | null;
    members?: { user_id: string }[] | null;
} | null | undefined;

const SEES_ALL: Role[] = ['admin', 'executive', 'pa'];

/**
 * May this person do `perm`, on `project` if given? Mirrors private.can(): the
 * role's permission counts on projects the role can see; the owner and team
 * member permissions count on that project only.
 */
export function decide(settings: PermissionSettings, user: PermissionActor, perm: PermissionKey, project?: PermissionProject): boolean {
    if (!user || user.deactivated_at) return false;
    if (roleAllows(settings, user.role, perm)
        && (!project || SEES_ALL.includes(user.role) || worksFor(user, project.company_id))) {
        return true;
    }
    if (!project) return false;
    if (project.engineer_id && project.engineer_id === user.id && roleAllows(settings, 'owner', perm)) return true;
    if (project.members?.some(m => m.user_id === user.id) && roleAllows(settings, 'member', perm)) return true;
    return false;
}

export type PermissionTask = {
    assignee_id?: string | null;
    assignees?: { user_id: string }[] | null;
} | null | undefined;

/** Is this person assigned to the task, as its lead or a helper? Mirrors private.assigned_to(). */
export function isAssigned(user: PermissionActor, task: PermissionTask): boolean {
    if (!user || !task) return false;
    return task.assignee_id === user.id || !!task.assignees?.some(a => a.user_id === user.id);
}

/**
 * May this person do `perm` on something tied to `task` (on `project`)?
 * Their project-level permission, or the task assignee one if they're on the
 * task. Mirrors the costs rules (private.can() or private.assignee_can()).
 */
export function decideOnTask(settings: PermissionSettings, user: PermissionActor, perm: PermissionKey, project: PermissionProject, task: PermissionTask): boolean {
    if (decide(settings, user, perm, project)) return true;
    return !!user && !user.deactivated_at && isAssigned(user, task) && roleAllows(settings, 'assignee', perm);
}

/**
 * Could this person do `perm` on at least some project? For deciding whether to
 * show a page or menu entry before a particular project is in view.
 */
export function mightDo(settings: PermissionSettings, user: PermissionActor, perm: PermissionKey): boolean {
    if (!user || user.deactivated_at) return false;
    return roleAllows(settings, user.role, perm) || roleAllows(settings, 'owner', perm) || roleAllows(settings, 'member', perm)
        || roleAllows(settings, 'assignee', perm);
}
