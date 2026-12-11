import { forwardRef } from 'react';
import { useSession } from '../auth/session';
import { LOGIN_PATH, Link } from '../router';
import { Chevron, CoffeeMark, UserIcon } from './icons';
import { UptcLogo } from './UptcLogo';

const WAVE = 'M0 35Q150 0 300 35T600 35T900 35T1200 35T1500 35T1800 35T2100 35T2400 35V70H0Z';

/** Preloader. El carrusel y la taza 3D los arma experience/loader.ts dentro de este marcado. */
export const Loader = forwardRef<HTMLDivElement>(function Loader(_, ref) {
  return (
    <div className="loader" ref={ref} aria-hidden="true">
      <div className="loader__top"><UptcLogo /><span>Preparando tu café</span></div>
      <div className="loader__name" data-loader-name>Café</div>
      <div className="loader__reel"><div className="loader__track" /></div>
      <div className="loader__stage" />
      <div className="loader__row"><span className="loader__hint">Tu café, tu momento</span><div className="loader__count"><span data-count>0</span>%</div></div>
      <div className="loader__bar"><span /></div>
      <div className="spill">
        <svg className="spill__wave spill__wave--back" viewBox="0 0 2400 70" preserveAspectRatio="none"><path d={WAVE} fill="#a0612b" /></svg>
        <svg className="spill__wave" viewBox="0 0 2400 70" preserveAspectRatio="none"><path d={WAVE} fill="#6b3412" /></svg>
        <div className="spill__body" />
      </div>
    </div>
  );
});

export function PillNav() {
  return (
    <nav className="pill-nav" aria-label="Accesos rápidos">
      <a className="pill-nav__mark" href="#inicio"><CoffeeMark size={30} /><span className="pill-nav__txt">Cafetería UPTC</span></a>
      <a href="#como">Cómo funciona</a>
      <a href="#menu">Menú</a>
      <a href="#pedido">Mi pedido</a>
      <a href="#ubicacion">Ubicación</a>
      <a className="btn btn--oro" href="#menu">Pedir</a>
    </nav>
  );
}

/** "Iniciar sesión" lleva a /ingresar; con sesión abierta muestra el nombre y la opción de salir. */
function AccountButton() {
  const { user, signOut } = useSession();
  if (!user) {
    return (
      <Link className="btn btn--oro btn--md btn--login magnetic" to={LOGIN_PATH} aria-label="Iniciar sesión">
        <UserIcon /><span className="lbl">Iniciar sesión</span><Chevron className="chev" size={16} strokeWidth="2.8" />
      </Link>
    );
  }
  const first = user.nombre.split(' ')[0];
  return (
    <div className="nav__user">
      <button type="button" className="nav__logout" onClick={signOut}>Salir</button>
      <span className="btn btn--oro btn--md btn--login" title={user.correo} aria-label={`Sesión de ${user.nombre}`}>
        <UserIcon /><span className="lbl">Hola, {first}</span>
      </span>
    </div>
  );
}

export function Nav() {
  return (
    <header className="nav">
      <div className="nav__inner">
        <a className="brand" href="#inicio" aria-label="Cafetería UPTC, inicio">
          <UptcLogo className="brand__uptc" title="Universidad Pedagógica y Tecnológica de Colombia" />
          <span className="brand__sep" aria-hidden="true" />
          <span className="brand__name"><CoffeeMark />Cafetería UPTC</span>
        </a>
        <nav className="links" aria-label="Principal">
          <a href="#inicio" aria-current="page">Inicio</a>
          <a href="#menu">Menú</a>
          <a href="#nosotros">Nosotros</a>
          <a href="#ubicacion">Ubicación</a>
          <a href="#pedido">Mi pedido</a>
        </nav>
        <AccountButton />
      </div>
      <svg className="nav__wave" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 0H1440V70C1310 92 1190 34 1010 40C770 50 560 90 360 74C200 60 90 44 0 62Z" fill="oklch(0.86 0.165 85)" />
        <path d="M0 0H1440V34C1310 70 1190 20 1010 28C770 40 560 82 360 66C200 52 90 32 0 52Z" fill="oklch(0.205 0.018 55)" />
      </svg>
    </header>
  );
}
