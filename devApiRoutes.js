var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __generator = (this && this.__generator) || function (thisArg, body) {
    var _ = { label: 0, sent: function() { if (t[0] & 1) throw t[1]; return t[1]; }, trys: [], ops: [] }, f, y, t, g = Object.create((typeof Iterator === "function" ? Iterator : Object).prototype);
    return g.next = verb(0), g["throw"] = verb(1), g["return"] = verb(2), typeof Symbol === "function" && (g[Symbol.iterator] = function() { return this; }), g;
    function verb(n) { return function (v) { return step([n, v]); }; }
    function step(op) {
        if (f) throw new TypeError("Generator is already executing.");
        while (g && (g = 0, op[0] && (_ = 0)), _) try {
            if (f = 1, y && (t = op[0] & 2 ? y["return"] : op[0] ? y["throw"] || ((t = y["return"]) && t.call(y), 0) : y.next) && !(t = t.call(y, op[1])).done) return t;
            if (y = 0, t) op = [op[0] & 2, t.value];
            switch (op[0]) {
                case 0: case 1: t = op; break;
                case 4: _.label++; return { value: op[1], done: false };
                case 5: _.label++; y = op[1]; op = [0]; continue;
                case 7: op = _.ops.pop(); _.trys.pop(); continue;
                default:
                    if (!(t = _.trys, t = t.length > 0 && t[t.length - 1]) && (op[0] === 6 || op[0] === 2)) { _ = 0; continue; }
                    if (op[0] === 3 && (!t || (op[1] > t[0] && op[1] < t[3]))) { _.label = op[1]; break; }
                    if (op[0] === 6 && _.label < t[1]) { _.label = t[1]; t = op; break; }
                    if (t && _.label < t[2]) { _.label = t[2]; _.ops.push(op); break; }
                    if (t[2]) _.ops.pop();
                    _.trys.pop(); continue;
            }
            op = body.call(thisArg, _);
        } catch (e) { op = [6, e]; y = 0; } finally { f = t = 0; }
        if (op[0] & 5) throw op[1]; return { value: op[0] ? op[1] : void 0, done: true };
    }
};
var __asyncValues = (this && this.__asyncValues) || function (o) {
    if (!Symbol.asyncIterator) throw new TypeError("Symbol.asyncIterator is not defined.");
    var m = o[Symbol.asyncIterator], i;
    return m ? m.call(o) : (o = typeof __values === "function" ? __values(o) : o[Symbol.iterator](), i = {}, verb("next"), verb("throw"), verb("return"), i[Symbol.asyncIterator] = function () { return this; }, i);
    function verb(n) { i[n] = o[n] && function (v) { return new Promise(function (resolve, reject) { v = o[n](v), settle(resolve, reject, v.done, v.value); }); }; }
    function settle(resolve, reject, d, v) { Promise.resolve(v).then(function(v) { resolve({ value: v, done: d }); }, reject); }
};
var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from 'vite';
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
export function devApiRoutes(server) {
    var _this = this;
    var root = server.config.root;
    var env = loadEnv(server.config.mode, root, '');
    for (var _i = 0, _a = Object.entries(env); _i < _a.length; _i++) {
        var _b = _a[_i], k = _b[0], v = _b[1];
        if (process.env[k] === undefined)
            process.env[k] = v;
    }
    return function (req, res, next) { return __awaiter(_this, void 0, void 0, function () {
        var url, match, vreq, _a, vres, mod, err_1;
        var _b, _c;
        return __generator(this, function (_d) {
            switch (_d.label) {
                case 0:
                    url = new URL((_b = req.url) !== null && _b !== void 0 ? _b : '/', 'http://localhost');
                    if (!url.pathname.startsWith('/api/'))
                        return [2 /*return*/, next()];
                    match = resolveHandler(root, url.pathname);
                    if (!match)
                        return [2 /*return*/, next()];
                    vreq = req;
                    vreq.query = __assign(__assign({}, searchToQuery(url.searchParams)), match.params);
                    vreq.cookies = {};
                    _a = vreq;
                    return [4 /*yield*/, readBody(req)];
                case 1:
                    _a.body = _d.sent();
                    vres = withHelpers(res);
                    _d.label = 2;
                case 2:
                    _d.trys.push([2, 5, , 6]);
                    return [4 /*yield*/, server.ssrLoadModule(match.file)];
                case 3:
                    mod = _d.sent();
                    return [4 /*yield*/, mod.default(vreq, vres)];
                case 4:
                    _d.sent();
                    return [3 /*break*/, 6];
                case 5:
                    err_1 = _d.sent();
                    server.config.logger.error("[api] ".concat(url.pathname, ": ").concat((_c = err_1.stack) !== null && _c !== void 0 ? _c : err_1));
                    if (!res.headersSent)
                        vres.status(500).json({ error: err_1.message });
                    return [3 /*break*/, 6];
                case 6: return [2 /*return*/];
            }
        });
    }); };
}
function resolveHandler(root, pathname) {
    var _a;
    var segs = pathname.replace(/^\/api\//, '').replace(/\/$/, '').split('/').filter(Boolean);
    if (!segs.length || segs.some(function (s) { return s.startsWith('_') || s.includes('..'); }))
        return null;
    var exact = path.join.apply(path, __spreadArray([root, 'api'], segs, false)) + '.ts';
    if (fs.existsSync(exact))
        return { file: exact, params: {} };
    var dir = path.join.apply(path, __spreadArray([root, 'api'], segs.slice(0, -1), false));
    var dynamic = fs.existsSync(dir) ? fs.readdirSync(dir).find(function (f) { return /^\[\w+\]\.ts$/.test(f); }) : undefined;
    if (!dynamic)
        return null;
    return { file: path.join(dir, dynamic), params: (_a = {}, _a[dynamic.slice(1, -4)] = decodeURIComponent(segs[segs.length - 1]), _a) };
}
function searchToQuery(params) {
    var query = {};
    params.forEach(function (v, k) {
        var prev = query[k];
        query[k] = prev === undefined ? v : Array.isArray(prev) ? prev.concat(v) : [prev, v];
    });
    return query;
}
function readBody(req) {
    return __awaiter(this, void 0, void 0, function () {
        var chunks, c, e_1_1, raw, type;
        var _a, req_1, req_1_1;
        var _b, e_1, _c, _d;
        var _e;
        return __generator(this, function (_f) {
            switch (_f.label) {
                case 0:
                    if (req.method === 'GET' || req.method === 'HEAD')
                        return [2 /*return*/, undefined];
                    chunks = [];
                    _f.label = 1;
                case 1:
                    _f.trys.push([1, 6, 7, 12]);
                    _a = true, req_1 = __asyncValues(req);
                    _f.label = 2;
                case 2: return [4 /*yield*/, req_1.next()];
                case 3:
                    if (!(req_1_1 = _f.sent(), _b = req_1_1.done, !_b)) return [3 /*break*/, 5];
                    _d = req_1_1.value;
                    _a = false;
                    c = _d;
                    chunks.push(c);
                    _f.label = 4;
                case 4:
                    _a = true;
                    return [3 /*break*/, 2];
                case 5: return [3 /*break*/, 12];
                case 6:
                    e_1_1 = _f.sent();
                    e_1 = { error: e_1_1 };
                    return [3 /*break*/, 12];
                case 7:
                    _f.trys.push([7, , 10, 11]);
                    if (!(!_a && !_b && (_c = req_1.return))) return [3 /*break*/, 9];
                    return [4 /*yield*/, _c.call(req_1)];
                case 8:
                    _f.sent();
                    _f.label = 9;
                case 9: return [3 /*break*/, 11];
                case 10:
                    if (e_1) throw e_1.error;
                    return [7 /*endfinally*/];
                case 11: return [7 /*endfinally*/];
                case 12:
                    raw = Buffer.concat(chunks);
                    if (!raw.length)
                        return [2 /*return*/, undefined];
                    type = (_e = req.headers['content-type']) !== null && _e !== void 0 ? _e : '';
                    try {
                        if (type.includes('application/json'))
                            return [2 /*return*/, JSON.parse(raw.toString('utf8'))];
                        if (type.includes('application/x-www-form-urlencoded'))
                            return [2 /*return*/, Object.fromEntries(new URLSearchParams(raw.toString('utf8')))];
                    }
                    catch ( /* malformed: hand the raw bytes over, as Vercel would fail to parse */_g) { /* malformed: hand the raw bytes over, as Vercel would fail to parse */ }
                    return [2 /*return*/, raw];
            }
        });
    });
}
function withHelpers(res) {
    var r = res;
    r.status = function (code) { r.statusCode = code; return r; };
    r.json = function (body) {
        if (!r.getHeader('Content-Type'))
            r.setHeader('Content-Type', 'application/json; charset=utf-8');
        r.end(JSON.stringify(body));
        return r;
    };
    r.send = function (body) {
        if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body))
            return r.json(body);
        r.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : String(body));
        return r;
    };
    r.redirect = function (a, b) {
        r.statusCode = typeof a === 'number' ? a : 307;
        r.setHeader('Location', typeof a === 'number' ? b !== null && b !== void 0 ? b : '/' : a);
        r.end();
        return r;
    };
    return r;
}
