// Simulador del BFF y de Keycloak SOLO para desarrollo (npm run dev:mock). No se incluye en el build.
// Imita el mismo recorrido que el BFF real (bff/server.mjs):
//   GET  /auth/login      → en vez de Keycloak muestra una pantalla sencilla de «Keycloak simulado»
//   POST /auth/mock-login → revisa el usuario de prueba, crea la sesión (cookie) y vuelve a `next`
//   GET  /auth/session, POST /auth/logout, GET /api/v1/users/me y GET /api/v1/products
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';

interface MockUser { id: string; fullName: string; email: string; role: 'CUSTOMER' | 'CAFETERIA' | 'ADMIN'; password: string }
interface MockProduct {
  id: string;
  name: string;
  description: string;
  category: 'BREAKFAST' | 'LUNCH' | 'DRINK' | 'SNACK';
  price: number;
  isAvailable: boolean;
  isRetired: boolean;
  createdAt: string;
  updatedAt: string;
  retiredAt: string | null;
}

// Usuarios de prueba (datos semilla del simulador, no son cuentas reales)
const users: MockUser[] = [
  { id: 'u-1', fullName: 'Ana Gómez', email: 'ana@uptc.edu.co', role: 'CUSTOMER', password: 'cafe-2026' },
  { id: 'u-2', fullName: 'Personal Cafetería', email: 'cafeteria@uptc.edu.co', role: 'CAFETERIA', password: 'cafe-2026' },
  { id: 'u-3', fullName: 'Administrador', email: 'admin@uptc.edu.co', role: 'ADMIN', password: 'cafe-2026' }
];
const products: MockProduct[] = [
  {
    id: '94e4c10e-1332-48f9-b50f-d8eeae97d2e0',
    name: 'Almuerzo ejecutivo',
    description: 'Plato principal acompañado de sopa, arroz, ensalada y bebida.',
    category: 'LUNCH',
    price: 12000,
    isAvailable: true,
    isRetired: false,
    createdAt: '2026-11-18T14:00:00Z',
    updatedAt: '2026-11-18T14:00:00Z',
    retiredAt: null
  },
  {
    id: '54363db5-b4cc-4191-b85f-08ed768d5a2b',
    name: 'Jugo natural',
    description: 'Jugo fresco preparado con fruta de temporada.',
    category: 'DRINK',
    price: 4000,
    isAvailable: true,
    isRetired: false,
    createdAt: '2026-11-18T14:05:00Z',
    updatedAt: '2026-11-18T14:05:00Z',
    retiredAt: null
  }
];
const sessions = new Map<string, string>(); // id de sesión → id de usuario
const COOKIE = 'bff-session';

type Req = { method?: string; url?: string; headers: Record<string, string | string[] | undefined>; on: (ev: string, cb: (chunk?: Uint8Array) => void) => void };
type Res = { statusCode: number; setHeader: (k: string, v: string | string[]) => void; end: (body?: string) => void };

const readBody = (req: Req) => new Promise<string>(resolve => {
  const chunks: Uint8Array[] = [];
  req.on('data', c => { if (c) chunks.push(c); });
  req.on('end', () => {
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0; chunks.forEach(c => { all.set(c, o); o += c.length; });
    resolve(new TextDecoder().decode(all));
  });
});

const send = (res: Res, status: number, body?: unknown, type = 'application/json') => {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
};
const problem = (res: Res, status: number, code: string, message: string) => send(res, status, { status, code, message }, 'application/problem+json');
const go = (res: Res, to: string, cookie?: string) => {
  res.statusCode = 302;
  res.setHeader('Location', to);
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.end();
};

const cookieOf = (req: Req) => {
  const raw = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
  return raw.split(';').map(p => p.trim().split('=')).find(([k]) => k === COOKIE)?.[1];
};
const userOf = (req: Req) => {
  const sid = cookieOf(req);
  return sid ? users.find(u => u.id === sessions.get(sid)) : undefined;
};
const publicUser = ({ password: _omit, ...u }: MockUser) => u;
const safeNext = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') ? v : '/');
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** Pantalla que reemplaza a Keycloak en el simulador. */
function page(next: string, register: boolean, error = '') {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Keycloak simulado · Cafetería UPTC</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2a1c12;font:16px system-ui,sans-serif;color:#2a1c12}
form{width:min(360px,calc(100vw - 32px));background:#fbf6ec;border-radius:20px;padding:28px;display:grid;gap:12px}
h1{margin:0;font-size:22px}p{margin:0;font-size:13px;color:#6b5a4a}label{font-weight:700;font-size:13px;display:grid;gap:6px}
input{height:44px;border-radius:12px;border:2px solid #e8dcc6;padding:0 12px;font:inherit}button{height:48px;border:0;border-radius:999px;background:#2a1c12;color:#fbf6ec;font:inherit;font-weight:800;cursor:pointer}
.err{color:#b3261e;font-weight:700}</style></head><body>
<form method="post" action="/auth/mock-login"><h1>${register ? 'Crear cuenta' : 'Ingresar'}</h1>
<p>Simulador: en el sistema real aquí aparece la pantalla de Keycloak de la Cafetería.</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<input type="hidden" name="next" value="${esc(next)}"><input type="hidden" name="register" value="${register ? '1' : ''}">
${register ? '<label>Nombre completo<input name="fullName" autocomplete="name" required minlength="3"></label>' : ''}
<label>Correo<input name="email" type="email" autocomplete="username" required></label>
<label>Contraseña<input name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" required></label>
<button>${register ? 'Crear cuenta' : 'Ingresar'}</button></form></body></html>`;
}

async function handle(req: Req, res: Res, next: () => void) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = url.pathname;
  if (!p.startsWith('/auth/') && !p.startsWith('/api/')) return next();

  if (p === '/auth/login' && req.method === 'GET') {
    return send(res, 200, page(safeNext(url.searchParams.get('next')), url.searchParams.get('mode') === 'register'), 'text/html; charset=utf-8');
  }

  if (p === '/auth/mock-login' && req.method === 'POST') {
    await new Promise(r => setTimeout(r, 350)); // latencia para ver la transición
    const f = new URLSearchParams(await readBody(req));
    const to = safeNext(f.get('next')), register = f.get('register') === '1';
    const email = (f.get('email') ?? '').trim().toLowerCase(), password = f.get('password') ?? '';
    let u = users.find(x => x.email === email);
    if (register) {
      const fullName = (f.get('fullName') ?? '').trim();
      if (u) return send(res, 200, page(to, true, 'Ya existe una cuenta con ese correo.'), 'text/html; charset=utf-8');
      if (password.length < 8) return send(res, 200, page(to, true, 'La contraseña debe tener al menos 8 caracteres.'), 'text/html; charset=utf-8');
      u = { id: `u-${users.length + 1}`, fullName, email, role: 'CUSTOMER', password };
      users.push(u);
    } else if (!u || u.password !== password) {
      return send(res, 200, page(to, false, 'Correo o contraseña incorrectos.'), 'text/html; charset=utf-8');
    }
    const sid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessions.set(sid, u.id);
    return go(res, to, `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Lax`);
  }

  if (p === '/auth/session' && req.method === 'GET') {
    const u = userOf(req);
    return u ? send(res, 200, { user: publicUser(u) }) : problem(res, 401, 'UNAUTHORIZED', 'No hay sesión.');
  }

  if (p === '/auth/logout' && req.method === 'POST') {
    const sid = cookieOf(req);
    if (sid) sessions.delete(sid);
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return send(res, 200, { redirect: '/' });
  }

  if (p === '/api/v1/users/me' && req.method === 'GET') {
    const u = userOf(req);
    return u ? send(res, 200, publicUser(u)) : problem(res, 401, 'UNAUTHORIZED', 'Inicia sesión para continuar.');
  }

  if (p === '/api/v1/products' && req.method === 'GET') {
    if (!userOf(req)) return problem(res, 401, 'UNAUTHORIZED', 'Inicia sesión para consultar el menú.');
    const category = url.searchParams.get('category');
    const availability = url.searchParams.get('isAvailable');
    const result = products.filter(product => !product.isRetired)
      .filter(product => !category || product.category === category)
      .filter(product => availability === null || product.isAvailable === (availability === 'true'));
    return send(res, 200, result);
  }

  return problem(res, 404, 'ROUTE_NOT_FOUND', 'Ruta no simulada.');
}

export function authMock(): Plugin {
  // sin @types/node, las peticiones se tratan con los tipos mínimos Req/Res de arriba
  const use = (s: ViteDevServer | PreviewServer) => {
    s.middlewares.use((req, res, next) => {
      handle(req as unknown as Req, res as unknown as Res, next).catch(() => problem(res as unknown as Res, 500, 'INTERNAL_ERROR', 'Error del simulador'));
    });
  };
  return { name: 'uptc-auth-mock', configureServer: use, configurePreviewServer: use };
}
