import type { Role } from './permissions';
import { canAdminister, canReadAudit, canReadBrief, canReportWork, canSeeWorkload } from './permissions';
import type { PermissionKey } from './rolePermissions';

/**
 * Which pages each person may open. The sidebar shows only these, and the
 * route guard (PageGuard) sends anyone who types another page's address to
 * their home page, so a hidden page is closed as well as hidden.
 *
 *                 Admin  Executive  PA  Lead  Staff
 *   Brief           ✓        ✓      ✓
 *   Dashboard       ✓        ✓      ✓    ✓     ✓
 *   Projects        ✓        ✓      ✓    ✓     ✓    (leads: their company; staff: projects they're on)
 *   My work         ✓               ✓    ✓     ✓    (executives have no tasks)
 *   Tasks           ✓        ✓      ✓    ✓     ✓    (staff: their own, and all on projects they own)
 *   Workload        ✓        ✓      ✓    ✓
 *   Analytics       ✓        ✓      ✓    ✓          (follows "See contract values…")
 *   Approvals       ✓                    ✓          (follows the sign-off permissions)
 *   People          ✓
 *   Audit trail     ✓        ✓      ✓
 *   Permissions     ✓
 *   Settings        ✓        ✓      ✓    ✓     ✓    (organisation settings: admins)
 *
 * The data behind each page is limited by the database as well; this decides
 * what is offered.
 */

type Actor = { role: Role } | null | undefined;
interface Perms {
    /** The person's role allows it (not via owning or being on a project). */
    can: (perm: PermissionKey) => boolean;
    /** Allowed on at least some project. */
    mightDo: (perm: PermissionKey) => boolean;
}

const RULES: Record<string, (user: Actor, p: Perms) => boolean> = {
    '/brief': user => canReadBrief(user),
    '/my-work': user => canReportWork(user),
    '/workload': user => canSeeWorkload(user),
    '/analytics': (_u, p) => p.can('money.view'),
    '/approvals': (_u, p) => p.mightDo('approvals.decide') || p.mightDo('project.complete') || p.mightDo('costs.approve'),
    '/users': user => canAdminister(user),
    '/audit': user => canReadAudit(user),
    '/permissions': user => canAdminister(user),
};

/** May this person open the page at `path`? Pages without a rule are open to everyone signed in. */
export function canOpenPage(path: string, user: Actor, perms: Perms): boolean {
    if (!user) return false;
    const rule = RULES[path];
    return !rule || rule(user, perms);
}
