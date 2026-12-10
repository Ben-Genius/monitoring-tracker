import type { VercelRequest, VercelResponse } from '@vercel/node';
import health from '../_lib/baserowSync/health.js';
import syncEngineers from '../_lib/baserowSync/sync-engineers.js';
import syncPhases from '../_lib/baserowSync/sync-phases.js';
import syncProjects from '../_lib/baserowSync/sync-projects.js';
import syncSubtasks from '../_lib/baserowSync/sync-subtasks.js';
import syncTasks from '../_lib/baserowSync/sync-tasks.js';
import { authorizeSync } from '../_lib/authorizeSync.js';

/**
 * Every /api/baserow/* endpoint in one serverless function, so the project
 * stays within Vercel Hobby's 12-function limit. The addresses are unchanged
 * (/api/baserow/health, /api/baserow/sync-tasks, …); each handler lives in
 * api/_lib/baserowSync/ and keeps its own checks and authorisation.
 *
 * On/off switch, no code change needed:
 *   BASEROW_SYNC_ENABLED=true   the sync-* endpoints run
 *   unset, or any other value   they're paused: nothing is read or written
 *
 * A paused call still checks the caller's secret, then answers 200
 * { paused: true }, so the external scheduler keeps its jobs (a failing
 * job can get switched off) and the sync resumes by itself when turned on.
 * /api/baserow/health works either way.
 */
export const baserowSyncEnabled = () => process.env.BASEROW_SYNC_ENABLED?.trim().toLowerCase() === 'true';
const HANDLERS: Record<string, (req: VercelRequest, res: VercelResponse) => unknown> = {
    'health': health,
    'sync-engineers': syncEngineers,
    'sync-phases': syncPhases,
    'sync-projects': syncProjects,
    'sync-subtasks': syncSubtasks,
    'sync-tasks': syncTasks,
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
    const action = String(req.query.action ?? '');
    const run = Object.prototype.hasOwnProperty.call(HANDLERS, action) ? HANDLERS[action] : undefined;
    if (!run) return res.status(404).json({ error: `Unknown Baserow endpoint: ${action || '(none)'}` });
    if (action.startsWith('sync-') && !baserowSyncEnabled()) {
        const auth = authorizeSync(req);
        if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
        return res.status(200).json({ paused: true, action, reason: 'Baserow sync is off. Set BASEROW_SYNC_ENABLED=true to turn it on.' });
    }
    // The route parameter isn't one of the handler's own query options.
    delete req.query.action;
    return run(req, res);
}
