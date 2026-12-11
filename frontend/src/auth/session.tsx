// Sesión del usuario. La sesión real vive en el BFF (cookie HttpOnly); aquí solo se guarda quién es el
// usuario para mostrarlo. Al cargar la página se pregunta al BFF; ante un 401 la sesión se da por cerrada.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { configureApi } from '../api/client';
import { cerrarSesion, loginUrl, sesion, type Usuario } from '../api/auth';

interface Session {
  user: Usuario | null;
  /** true cuando ya se sabe si hay sesión o no */
  ready: boolean;
  /** lleva a la pantalla de ingreso (o de registro) de Keycloak y vuelve a `next` */
  signIn: (next?: string) => void;
  signUp: (next?: string) => void;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Usuario | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    sesion().catch(() => null).then(u => { if (alive) { setUser(u); setReady(true); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => { configureApi({ unauthorized: () => setUser(null) }); }, []);

  const signIn = useCallback((next = '/') => { location.assign(loginUrl('login', next)); }, []);
  const signUp = useCallback((next = '/') => { location.assign(loginUrl('register', next)); }, []);
  const signOut = useCallback(async () => {
    const to = await cerrarSesion();
    setUser(null);
    location.assign(to);
  }, []);

  const value = useMemo<Session>(() => ({ user, ready, signIn, signUp, signOut }), [user, ready, signIn, signUp, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession fuera de SessionProvider');
  return s;
}
