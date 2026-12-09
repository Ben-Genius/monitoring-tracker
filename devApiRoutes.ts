import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadEnv, type Connect, type ViteDevServer } from 'vite';

/**
 * Serves the Vercel functions in api/ from `vite` dev, so flows that call
 * them (invite sign-up, invite emails, calendar feed) work on localhost.
 * Production is unaffected: Vercel serves api/ itself and this only runs in
 * the dev server.
 *
 * It resolves /api/<name> to api/<name>.ts, or to a [param].ts file in that
 * folder (api/calendar/[token].ts), loads it through Vite so edits apply on
 * the next request, and passes a minimal VercelRequest/VercelResponse:
 * req.query, req.body (JSON, form or raw Buffer), res.status/json/send/redirect.
 *
 * The handlers read server-side settings (SUPABASE_SERVICE_ROLE_KEY,
 * RESEND_API_KEY, ...) from process.env, so every variable in the .env files
 * is copied there for this dev process only. None of it reaches the browser:
 * Vite still exposes only VITE_ variables to client code.
 */
export function devApiRoutes(server: ViteDevServer): Connect.NextHandleFunction {
    const root = server.config.root;
    const env = loadEnv(server.config.mode, root, '');
    for (const [k, v] of Object.entries(env)) if (process.env[k] === undefined) process.env[k] = v;

    return async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!url.pathname.startsWith('/api/')) return next();

        const match = resolveHandler(root, url.pathname);
        if (!match) return next();

        const vreq = req as IncomingMessage & { query: Record<string, string | string[]>; body: unknown; cookies: Record<string, string> };
        vreq.query = { ...searchToQuery(url.searchParams), ...match.params };
        vreq.cookies = {};
        vreq.body = await readBody(req);

        const vres = withHelpers(res);
        try {
            const mod = await server.ssrLoadModule(match.file);
            await mod.default(vreq, vres);
        } catch (err) {
            server.config.logger.error(`[api] ${url.pathname}: ${(err as Error).stack ?? err}`);
            if (!res.headersSent) vres.status(500).json({ error: (err as Error).message });
        }
    };
}

function resolveHandler(root: string, pathname: string): { file: string; params: Record<string, string> } | null {
    const segs = pathname.replace(/^\/api\//, '').replace(/\/$/, '').split('/').filter(Boolean);
    if (!segs.length || segs.some(s => s.startsWith('_') || s.includes('..'))) return null;

    const exact = path.join(root, 'api', ...segs) + '.ts';
    if (fs.existsSync(exact)) return { file: exact, params: {} };

    const dir = path.join(root, 'api', ...segs.slice(0, -1));
    const dynamic = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => /^\[\w+\]\.ts$/.test(f)) : undefined;
    if (!dynamic) return null;
    return { file: path.join(dir, dynamic), params: { [dynamic.slice(1, -4)]: decodeURIComponent(segs[segs.length - 1]) } };
}

function searchToQuery(params: URLSearchParams) {
    const query: Record<string, string | string[]> = {};
    params.forEach((v, k) => {
        const prev = query[k];
        query[k] = prev === undefined ? v : Array.isArray(prev) ? prev.concat(v) : [prev, v];
    });
    return query;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
    if (req.method === 'GET' || req.method === 'HEAD') return undefined;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    if (!raw.length) return undefined;
    const type = req.headers['content-type'] ?? '';
    try {
        if (type.includes('application/json')) return JSON.parse(raw.toString('utf8'));
        if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
    } catch { /* malformed: hand the raw bytes over, as Vercel would fail to parse */ }
    return raw;
}

type VercelLikeResponse = ServerResponse & {
    status(code: number): VercelLikeResponse;
    json(body: unknown): VercelLikeResponse;
    send(body: unknown): VercelLikeResponse;
    redirect(statusOrUrl: number | string, url?: string): VercelLikeResponse;
};

function withHelpers(res: ServerResponse): VercelLikeResponse {
    const r = res as VercelLikeResponse;
    r.status = code => { r.statusCode = code; return r; };
    r.json = body => {
        if (!r.getHeader('Content-Type')) r.setHeader('Content-Type', 'application/json; charset=utf-8');
        r.end(JSON.stringify(body));
        return r;
    };
    r.send = body => {
        if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) return r.json(body);
        r.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : String(body));
        return r;
    };
    r.redirect = (a, b) => {
        r.statusCode = typeof a === 'number' ? a : 307;
        r.setHeader('Location', typeof a === 'number' ? b ?? '/' : a);
        r.end();
        return r;
    };
    return r;
}
