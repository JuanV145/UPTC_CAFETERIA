// Cliente HTTP. Todas las llamadas van al BFF (mismo origen) con el prefijo /api/v1; el BFF agrega el
// token y las reenvía al gateway. El navegador nunca tiene el JWT: solo la cookie HttpOnly de la sesión.

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

let onUnauthorized: () => void = () => {};

/** Lo llama la sesión para saber qué hacer cuando el BFF responde 401 (la sesión venció). */
export function configureApi(opts: { unauthorized: () => void }) {
  onUnauthorized = opts.unauthorized;
}

/** Cabecera que el BFF exige en las peticiones que cambian datos (protección CSRF). */
export const BFF_HEADER = { 'X-Requested-With': 'cafeteria-web' };

/** Lee el error con el formato común de la plataforma (application/problem+json). */
export async function readError(res: Response) {
  let body: Record<string, unknown> = {};
  try { body = await res.json(); } catch { /* cuerpo vacío o no JSON */ }
  const text = (k: string) => (typeof body[k] === 'string' ? (body[k] as string) : undefined);
  return new ApiError(res.status, text('message') ?? text('error') ?? res.statusText, text('code'));
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const h = new Headers(headers);
  h.set('Accept', 'application/json');
  Object.entries(BFF_HEADER).forEach(([k, v]) => h.set(k, v));
  if (json !== undefined) h.set('Content-Type', 'application/json');
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { ...rest, headers: h, credentials: 'same-origin', body: json !== undefined ? JSON.stringify(json) : rest.body });
  } catch {
    throw new ApiError(0, 'No pudimos conectar con el servidor');
  }
  if (res.status === 401) onUnauthorized();
  if (!res.ok) throw await readError(res);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}
