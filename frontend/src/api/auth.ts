// Acceso con el BFF (bff/server.mjs). El correo y la contraseña se escriben en la pantalla de Keycloak de la
// plataforma (tema «cafeteria»); al volver, el BFF guarda los tokens y deja una cookie de sesión.
import { BFF_HEADER, readError } from './client';

export type Rol = 'CUSTOMER' | 'CAFETERIA' | 'ADMIN';

export interface Usuario { id: string; nombre: string; correo: string; rol: Rol }

/** Respuesta de GET /api/v1/users/me del servicio de Autenticación. */
interface UsuarioApi { id: string; email: string; fullName?: string; role?: string }

const toUsuario = (u: UsuarioApi): Usuario => ({
  id: u.id,
  correo: u.email,
  nombre: u.fullName || u.email.split('@')[0],
  rol: (u.role === 'ADMIN' || u.role === 'CAFETERIA' ? u.role : 'CUSTOMER')
});

/** URL del BFF que inicia el login (o el registro) en Keycloak y luego vuelve a `next`. */
export function loginUrl(mode: 'login' | 'register', next = '/') {
  const q = new URLSearchParams({ next });
  if (mode === 'register') q.set('mode', 'register');
  return `/auth/login?${q}`;
}

/** Usuario de la sesión actual, o null si no hay sesión. */
export async function sesion(): Promise<Usuario | null> {
  const res = await fetch('/auth/session', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (res.status === 401) return null;
  if (!res.ok) throw await readError(res);
  const { user } = await res.json() as { user: UsuarioApi };
  return toUsuario(user);
}

/** Cierra la sesión en el BFF; devuelve la URL de Keycloak para cerrar también la sesión SSO. */
export async function cerrarSesion(): Promise<string> {
  try {
    const res = await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { ...BFF_HEADER, Accept: 'application/json' } });
    const body = await res.json() as { redirect?: string };
    return body.redirect ?? '/';
  } catch {
    return '/';
  }
}

/** Motivos con los que el BFF devuelve a /ingresar cuando el login no se completa. */
export const LOGIN_ERRORS: Record<string, string> = {
  cancelado: 'Cancelaste el ingreso. Cuando quieras, intenta de nuevo.',
  vencido: 'El ingreso tardó demasiado o ya se había usado. Intenta de nuevo.',
  servicio: 'El servicio de acceso no está disponible ahora. Intenta en un momento.'
};
