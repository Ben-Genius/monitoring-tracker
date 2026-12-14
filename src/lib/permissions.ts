/**
 * Role capabilities.
 *
 * The app asked `user.role === 'admin'` in a dozen places, which conflated two
 * different questions: "can this person see every company?" and "can this
 * person administer the system?". Mr Blay and his PA need the first and must
 * not have the second, so the questions are now asked separately.
 */

export type Role = 'admin' | 'executive' | 'pa' | 'lead' | 'employee';

type Actor = { role: Role } | null | undefined;

const GLOBAL_VIEW: Role[] = ['admin', 'executive', 'pa'];

/** Sees all three companies rather than only their own. */
export function canViewAllCompanies(user: Actor): boolean {
    return !!user && GLOBAL_VIEW.includes(user.role);
}

/** The companies someone works for: their home company and any added by an admin. */
export function companiesOf(user: { company_id?: string | null; company_ids?: string[] } | null | undefined): string[] {
    if (!user) return [];
    return user.company_ids?.length ? user.company_ids : user.company_id ? [user.company_id] : [];
}

/** Do they work in this company? Mirrors private.works_for() in the database. */
export function worksFor(user: { company_id?: string | null; company_ids?: string[] } | null | undefined, companyId: string | null | undefined): boolean {
    return !!companyId && companiesOf(user).includes(companyId);
}

/** Creates and chases commitments on someone else's behalf. */
export function canCoordinate(user: Actor): boolean {
    return user?.role === 'admin' || user?.role === 'pa';
}

/** Reads the organisation's audit trail (matches private.has_global_access() in the database). */
export function canReadAudit(user: Actor): boolean {
    return canViewAllCompanies(user);
}

/** Manages users, companies and system settings. */
export function canAdminister(user: Actor): boolean {
    return user?.role === 'admin';
}

/*
 * Creating, editing and deleting projects, choosing owners and teams, costs,
 * close-out and sign-off are set by admins in Roles and permissions: ask
 * `useCan()` (src/hooks/usePermissions.ts), which follows the same rule as the
 * database. What each role can see stays fixed here.
 */

/** Roles that can be someone's manager. */
export const MANAGER_ROLES: Role[] = ['lead', 'admin', 'executive'];

/**
 * Sets who someone reports to. Admins: anyone. Leads: staff in their own
 * company. Mirrors public.set_manager(), which has the final say.
 */
export function canSetManager(user: { role: Role; company_id?: string | null } | null | undefined, target: { role: Role; company_id: string | null }): boolean {
    if (!user) return false;
    if (user.role === 'admin') return true;
    return user.role === 'lead' && target.role === 'employee' && !!user.company_id && target.company_id === user.company_id;
}

/** Has tasks of their own to report on (executives oversee; they don't move tasks). */
export function canReportWork(user: Actor): boolean {
    return !!user && user.role !== 'executive';
}

/** Sees everyone's workload (leads, PAs, admins, executives; not staff). */
export function canSeeWorkload(user: Actor): boolean {
    return !!user && user.role !== 'employee';
}

/** Reads the morning brief. */
export function canReadBrief(user: Actor): boolean {
    return !!user && GLOBAL_VIEW.includes(user.role);
}

/** Where a user lands after signing in: the executive and PA start on the brief. */
export function homePath(user: Actor): string {
    if (user?.role === 'executive' || user?.role === 'pa') return '/brief';
    // Staff mostly come in to report on their own tasks, often from a phone.
    if (user?.role === 'employee') return '/my-work';
    return '/dashboard';
}
