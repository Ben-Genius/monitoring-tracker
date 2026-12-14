import { type Connect, type ViteDevServer } from 'vite';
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
export declare function devApiRoutes(server: ViteDevServer): Connect.NextHandleFunction;
