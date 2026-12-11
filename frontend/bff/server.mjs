// BFF (backend for frontend) de la Cafetería UPTC, equipo D.
//
// Sigue el patrón que pide la plataforma (gateway/README.md, sección 2): el navegador nunca ve el JWT.
//   GET  /auth/login      → arma state, nonce y PKCE y manda al usuario a la pantalla de Keycloak
//                           (?mode=register abre directo el formulario de registro).
//   GET  /auth/callback   → valida state y nonce, canjea el código y guarda los tokens en el servidor;
//                           al navegador solo le entrega una cookie HttpOnly.
//   GET  /auth/session    → datos del usuario que inició sesión (o 401).
//   POST /auth/logout     → borra la sesión y devuelve la URL para cerrar también la sesión de Keycloak.
//   /api/v1/*             → reenvía al gateway con Authorization: Bearer, renovando el token si vence pronto.
// En producción también sirve la aplicación (carpeta dist/).
//
// Sin dependencias: solo Node 20 o superior.
import http from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const env = process.env;
const trimSlash = s => s.replace(/\/+$/, '');
const PORT = Number(env.PORT ?? 8787);
const ISSUER = trimSlash(env.OIDC_ISSUER ?? 'https://cafe-login.yung-accountant.com/realms/cafeteria');
const CLIENT_ID = env.OIDC_CLIENT_ID ?? 'group-d-bff';
const CLIENT_SECRET = env.OIDC_CLIENT_SECRET ?? '';
const API_BASE = trimSlash(env.API_BASE ?? 'https://cafe-api.yung-accountant.com');
const ORIGIN = trimSlash(env.PUBLIC_ORIGIN ?? 'http://localhost:5173');
const STATIC_DIR = env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : null;
const SECURE = ORIGIN.startsWith('https://');
// el prefijo __Host- obliga a Secure, Path=/ y sin Domain; en http://localhost no se puede usar
const SESSION_COOKIE = SECURE ? '__Host-session' : 'bff-session';
const LOGIN_COOKIE = SECURE ? '__Host-login' : 'bff-login';
const REDIRECT_URI = `${ORIGIN}/auth/callback`;
const LOGIN_TTL = 10 * 60_000;        // tiempo para completar el login en Keycloak
const SESSION_MAX = 24 * 3600_000;    // igual que el máximo de la sesión SSO del realm
const MAX_BODY = 1_000_000;

if (!CLIENT_SECRET) {
  console.error('Falta OIDC_CLIENT_SECRET (secreto del cliente group-d-bff). Copia bff/.env.example a bff/.env y complétalo.');
  process.exit(1);
}

// ---------- utilidades ----------
const b64url = buf => Buffer.from(buf).toString('base64url');
const token = () => b64url(randomBytes(32));
const log = (o) => console.log(JSON.stringify({ time: new Date().toISOString(), service: 'cafeteria-bff', ...o }));

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookie(name, value, maxAgeMs) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (SECURE) parts.push('Secure');
  parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`);
  return parts.join('; ');
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY'
};

function send(res, status, body, headers = {}) {
  const isJson = body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    ...(isJson ? { 'Content-Type': 'application/json' } : {}),
    ...headers
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

const problem = (res, status, code, message, headers) => send(res, status, { status, code, message }, { 'Content-Type': 'application/problem+json', ...headers });
const redirect = (res, location, cookies = []) => send(res, 302, undefined, { Location: location, ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });

/** Solo rutas internas de la aplicación: evita usar el login como redirección abierta. */
function safeNext(v) {
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') && !v.startsWith('/auth/') ? v : '/';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { tooLarge: true })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function decodeJwt(jwt) {
  try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

// ---------- OpenID Connect ----------
let discovery = null;
async function oidc() {
  if (discovery) return discovery;
  const r = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`discovery ${r.status}`);
  discovery = await r.json();
  return discovery;
}

async function tokenRequest(params) {
  const { token_endpoint } = await oidc();
  const r = await fetch(token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
    signal: AbortSignal.timeout(10_000)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error_description ?? body.error ?? `token ${r.status}`), { status: r.status, oauth: body.error });
  return body;
}

// ---------- almacenes en memoria (una sola instancia del BFF) ----------
const logins = new Map();   // id de la cookie de login → { state, nonce, verifier, next, exp }
const sessions = new Map(); // id de la cookie de sesión → { access, refresh, idToken, accessExp, refreshExp, user, exp, refreshing }

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of logins) if (v.exp < now) logins.delete(k);
  for (const [k, s] of sessions) if (s.exp < now || s.refreshExp < now) sessions.delete(k);
}, 60_000).unref();

function storeTokens(s, t) {
  const now = Date.now();
  s.access = t.access_token;
  s.accessExp = now + (t.expires_in ?? 300) * 1000;
  if (t.refresh_token) s.refresh = t.refresh_token; // el refresh token rota en cada uso: siempre el último
  s.refreshExp = now + (t.refresh_expires_in ?? 7200) * 1000;
  if (t.id_token) s.idToken = t.id_token;
}

/** Access token vigente; lo renueva si le quedan menos de 60 s. Una sola renovación a la vez por sesión. */
async function accessToken(s) {
  if (s.accessExp - Date.now() > 60_000) return s.access;
  if (!s.refreshing) {
    s.refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refresh })
      .then(t => { storeTokens(s, t); })
      .finally(() => { s.refreshing = null; });
  }
  await s.refreshing;
  return s.access;
}

function currentSession(req) {
  const id = parseCookies(req)[SESSION_COOKIE];
  const s = id ? sessions.get(id) : null;
  if (!s) return null;
  if (s.exp < Date.now() || s.refreshExp < Date.now()) { sessions.delete(id); return null; }
  return { id, s };
}

/** Datos del usuario desde el gateway; si no responde, desde el id_token. */
async function loadUser(access, claims) {
  try {
    const r = await fetch(`${API_BASE}/api/v1/users/me`, { headers: { Authorization: `Bearer ${access}`, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    if (r.ok) return await r.json();
  } catch { /* se usa el id_token */ }
  return { id: claims.sub, email: claims.email ?? '', fullName: claims.name ?? claims.preferred_username ?? '', role: 'CUSTOMER' };
}

// ---------- rutas /auth ----------
async function login(req, res, url) {
  const { authorization_endpoint } = await oidc();
  const id = token(), state = token(), nonce = token(), verifier = token();
  logins.set(id, { state, nonce, verifier, next: safeNext(url.searchParams.get('next')), exp: Date.now() + LOGIN_TTL });
  const q = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', scope: 'openid profile email', redirect_uri: REDIRECT_URI,
    state, nonce, code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', ui_locales: 'es'
  });
  if (url.searchParams.get('mode') === 'register') q.set('prompt', 'create');
  redirect(res, `${authorization_endpoint}?${q}`, [cookie(LOGIN_COOKIE, id, LOGIN_TTL)]);
}

async function callback(req, res, url) {
  const id = parseCookies(req)[LOGIN_COOKIE];
  const tx = id ? logins.get(id) : null;
  if (id) logins.delete(id); // un solo uso
  const clear = cookie(LOGIN_COOKIE, '', 0);
  const fail = (motivo) => redirect(res, `/ingresar?error=${motivo}`, [clear]);

  if (!tx || tx.exp < Date.now() || url.searchParams.get('state') !== tx.state) return fail('vencido');
  const err = url.searchParams.get('error');
  if (err) return fail(err === 'access_denied' ? 'cancelado' : 'servicio');
  const code = url.searchParams.get('code');
  if (!code) return fail('vencido');

  let t;
  try {
    t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI, code_verifier: tx.verifier });
  } catch (e) {
    log({ event: 'login_failed', reason: e.message });
    return fail(e.status && e.status < 500 ? 'vencido' : 'servicio');
  }
  // el id_token llega directo del token endpoint por TLS (OIDC Core 3.1.3.7): basta revisar sus claims
  const claims = decodeJwt(t.id_token ?? '');
  const aud = claims && (Array.isArray(claims.aud) ? claims.aud : [claims.aud]);
  if (!claims || claims.iss !== ISSUER || !aud.includes(CLIENT_ID) || claims.nonce !== tx.nonce || claims.exp * 1000 < Date.now()) {
    log({ event: 'login_failed', reason: 'invalid id_token' });
    return fail('servicio');
  }
  const s = { exp: Date.now() + SESSION_MAX, refreshing: null };
  storeTokens(s, t);
  s.user = await loadUser(s.access, claims);
  const sid = token(); // id nuevo en cada login: evita fijación de sesión
  sessions.set(sid, s);
  log({ event: 'login', user: s.user.id });
  redirect(res, tx.next, [clear, cookie(SESSION_COOKIE, sid, SESSION_MAX)]);
}

async function logout(req, res) {
  const cur = currentSession(req);
  const clear = cookie(SESSION_COOKIE, '', 0);
  if (!cur) return send(res, 200, { redirect: '/' }, { 'Set-Cookie': clear });
  sessions.delete(cur.id);
  let to = '/';
  try {
    const { end_session_endpoint } = await oidc();
    if (end_session_endpoint) {
      const q = new URLSearchParams({ client_id: CLIENT_ID, post_logout_redirect_uri: `${ORIGIN}/` });
      if (cur.s.idToken) q.set('id_token_hint', cur.s.idToken);
      to = `${end_session_endpoint}?${q}`;
    }
  } catch { /* si Keycloak no responde, al menos se cierra la sesión local */ }
  send(res, 200, { redirect: to }, { 'Set-Cookie': clear });
}

// ---------- /api: reenvío al gateway ----------
const FORWARD_RES = ['content-type', 'retry-after', 'location', 'x-correlation-id', 'etag', 'last-modified'];

async function proxy(req, res, url) {
  const cur = currentSession(req);
  if (!cur) return problem(res, 401, 'UNAUTHORIZED', 'Inicia sesión para continuar.');
  let access;
  try {
    access = await accessToken(cur.s);
  } catch (e) {
    if (e.status && e.status < 500) { sessions.delete(cur.id); return problem(res, 401, 'UNAUTHORIZED', 'Tu sesión venció. Ingresa de nuevo.', { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0) }); }
    return problem(res, 503, 'IDP_UNAVAILABLE', 'El servicio de acceso no responde. Intenta en un momento.');
  }
  const headers = {
    Authorization: `Bearer ${access}`,
    Accept: req.headers.accept ?? 'application/json',
    'X-Correlation-ID': typeof req.headers['x-correlation-id'] === 'string' ? req.headers['x-correlation-id'] : randomUUID()
  };
  if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const body = hasBody ? await readBody(req) : undefined;
  let r;
  try {
    r = await fetch(`${API_BASE}${url.pathname}${url.search}`, { method: req.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
  } catch {
    return problem(res, 503, 'UPSTREAM_UNAVAILABLE', 'No pudimos conectar con el servidor.');
  }
  const out = {};
  for (const h of FORWARD_RES) { const v = r.headers.get(h); if (v) out[h] = v; }
  send(res, r.status, Buffer.from(await r.arrayBuffer()), out);
}

// ---------- archivos de la aplicación (producción) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.txt': 'text/plain' };

async function serveStatic(req, res, url) {
  if (!STATIC_DIR || !['GET', 'HEAD'].includes(req.method)) return problem(res, 404, 'ROUTE_NOT_FOUND', 'Ruta no encontrada.');
  let file = path.resolve(STATIC_DIR, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(STATIC_DIR + path.sep) && file !== STATIC_DIR) return problem(res, 404, 'ROUTE_NOT_FOUND', 'Ruta no encontrada.');
  const isFile = await stat(file).then(s => s.isFile(), () => false);
  if (!isFile) file = path.join(STATIC_DIR, 'index.html'); // rutas de la SPA (/ingresar, …)
  const ext = path.extname(file);
  // /assets/ lleva hash en el nombre (no cambia nunca); las fuentes cambian casi nunca: 30 días en caché
  const immutable = isFile && url.pathname.startsWith('/assets/');
  const longLived = isFile && url.pathname.startsWith('/fonts/');
  send(res, 200, req.method === 'HEAD' ? undefined : await readFile(file), {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : longLived ? 'public, max-age=2592000' : 'no-cache'
  });
}

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  const url = new URL(req.url ?? '/', ORIGIN);
  const p = url.pathname;
  if (!p.startsWith('/assets/')) res.on('finish', () => log({ method: req.method, path: p, status: res.statusCode, ms: Date.now() - t0 }));
  try {
    // protección CSRF: las peticiones que cambian algo deben traer la cabecera que solo pone nuestro fetch
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (unsafe && (p.startsWith('/api/') || p.startsWith('/auth/')) && req.headers['x-requested-with'] !== 'cafeteria-web') {
      return problem(res, 403, 'FORBIDDEN', 'Petición no permitida.');
    }
    if (p === '/auth/login' && req.method === 'GET') return await login(req, res, url);
    if (p === '/auth/callback' && req.method === 'GET') return await callback(req, res, url);
    if (p === '/auth/session' && req.method === 'GET') {
      const cur = currentSession(req);
      return cur ? send(res, 200, { user: cur.s.user }) : problem(res, 401, 'UNAUTHORIZED', 'No hay sesión.');
    }
    if (p === '/auth/logout' && req.method === 'POST') return await logout(req, res);
    if (p === '/health') return send(res, 200, { service: 'cafeteria-bff', status: 'UP', sessions: sessions.size });
    if (p.startsWith('/api/v1/')) return await proxy(req, res, url);
    if (p.startsWith('/auth/') || p.startsWith('/api/')) return problem(res, 404, 'ROUTE_NOT_FOUND', 'Ruta no encontrada.');
    return await serveStatic(req, res, url);
  } catch (e) {
    if (e.tooLarge) return problem(res, 413, 'PAYLOAD_TOO_LARGE', 'La petición es demasiado grande.');
    log({ event: 'error', path: p, error: e.message });
    if (p === '/auth/login') return redirect(res, '/ingresar?error=servicio');
    if (!res.headersSent) problem(res, 503, 'SERVICE_UNAVAILABLE', 'El servicio no está disponible ahora.');
  }
});

server.listen(PORT, () => log({ event: 'listening', port: PORT, origin: ORIGIN, issuer: ISSUER, api: API_BASE, static: STATIC_DIR }));
