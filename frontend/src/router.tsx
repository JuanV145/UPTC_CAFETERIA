// Dos rutas: la landing (/) y el acceso (/ingresar). No hace falta una librería de rutas para esto.
import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from 'react';

export const LOGIN_PATH = '/ingresar';

export function navigate(to: string) {
  if (to === location.pathname + location.search + location.hash) return;
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  return path;
}

/** Enlace interno: cambia de ruta sin recargar (con Ctrl o clic central abre otra pestaña como siempre). */
export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handle} {...rest} />;
}
