import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { EAGLE_MASK } from '../assets/uptcEagle';
import { LOGIN_ERRORS } from '../api/auth';
import { useSession } from '../auth/session';
import type { LoginScene } from '../experience/loginScene';
import { loadEngine } from '../experience/loadEngine';
import { markIntroSeen } from '../experience/context';
import { startMarquees } from '../experience/marquee';
import { Link } from '../router';
import { Marquee } from './Marquee';
import { UptcLogo } from './UptcLogo';
import { AlertIcon, BoltIcon, CardIcon, Chevron, CoffeeMark, CupIcon, LockIcon } from './icons';

const RIBBON_ICONS = { taza: <CupIcon size={22} />, tarjeta: <CardIcon />, rayo: <BoltIcon /> };


type Mode = 'ingresar' | 'registro';

const COPY: Record<Mode, { title: string; sub: string; cta: string }> = {
  ingresar: { title: 'Ingresa', sub: 'Ingresa con tu cuenta para pedir, pagar con tu saldo y ver el estado de tus pedidos.', cta: 'Ingresar' },
  registro: { title: 'Regístrate', sub: 'Regístrate una vez y pide desde el celular sin hacer fila. Tu monedero arranca con $50.000.', cta: 'Crear cuenta' }
};

/** Motivo que manda el BFF en ?error= cuando el ingreso no se completa; se lee una vez y se quita de la URL. */
function initialError() {
  const q = new URLSearchParams(location.search), code = q.get('error');
  if (!code) return null;
  q.delete('error');
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : ''));
  return LOGIN_ERRORS[code] ?? LOGIN_ERRORS.servicio;
}

/**
 * Salida hacia la pantalla de ingreso: la página se acerca, el capuchino cruza volando y una cortina de café
 * la cubre; con la pantalla cubierta se abre Keycloak. Si el usuario vuelve con «Atrás», la cortina se retira.
 */
function exitTo(go: () => void, from: DOMRect, cupShot: string | null) {
  const veil = document.createElement('div'); veil.className = 'exit';
  veil.innerHTML = '<div class="exit__wipe"></div>';
  document.body.appendChild(veil);
  const wipe = veil.firstElementChild as HTMLElement;
  const tl = gsap.timeline();
  tl.to('.auth', { scale: 1.035, duration: .8, ease: 'power2.inOut' }, 0)
    .fromTo(wipe, { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: .95, ease: 'power3.inOut' }, .25);
  if (cupShot) {
    const cup = new Image(); cup.src = cupShot; cup.alt = ''; cup.className = 'exit__cup';
    veil.appendChild(cup);
    const size = Math.min(from.width * .8, 520);
    gsap.set(cup, { width: size, height: size, left: from.left + from.width / 2 - size / 2, top: from.top + from.height * .32 - size / 2 });
    tl.fromTo(cup, { x: 0, y: 0, rotate: 0, scale: .9 }, { x: innerWidth + size, y: -innerHeight * .12, rotate: 28, scale: 1.25, duration: 1.25, ease: 'power2.in' }, .1);
  }
  tl.add(go);
  addEventListener('pageshow', e => {
    if (!e.persisted) return;
    tl.kill(); veil.remove(); gsap.set('.auth', { clearProps: 'scale' });
  }, { once: true });
}

export function LoginPage() {
  const { signIn, signUp, user } = useSession();
  const [mode, setMode] = useState<Mode>(() => (new URLSearchParams(location.search).get('modo') === 'registro' ? 'registro' : 'ingresar'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const root = useRef<HTMLDivElement>(null), artRef = useRef<HTMLElement>(null), stage = useRef<HTMLDivElement>(null), titleRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null), submitRef = useRef<HTMLButtonElement>(null), actionsRef = useRef<HTMLDivElement>(null);
  const story = {
    intro: useRef<HTMLDivElement>(null), introEagle: useRef<HTMLSpanElement>(null), introText: useRef<HTMLSpanElement>(null), introName: useRef<HTMLSpanElement>(null),
    shine: useRef<HTMLSpanElement>(null),
    title: useRef<HTMLParagraphElement>(null), label: useRef<HTMLDivElement>(null),
    labelName: useRef<HTMLSpanElement>(null), labelPrice: useRef<HTMLSpanElement>(null), swoosh: useRef<SVGPathElement>(null)
  };
  const scene = useRef<LoginScene | null>(null);
  const c = COPY[mode];

  useEffect(() => { document.title = mode === 'ingresar' ? 'Ingresar · Cafetería UPTC' : 'Crear cuenta · Cafetería UPTC'; }, [mode]);
  useEffect(() => () => { document.title = 'Cafetería UPTC · Tu café, tu momento'; }, []);

  // la historia del panel izquierdo (el logo de la banda de la taza se carga antes de armarla)
  useEffect(() => {
    let alive = true;
    const ready = new Promise(ok => setTimeout(ok, 1500)); // primero se ve el logo; después se arma el 3D
    // el motor 3D se descarga aparte: la página se pinta primero y la escena llega después
    Promise.all([loadEngine().then(async e => { await e.loadLogo(); return e; }), ready]).then(([engine]) => {
      if (!alive || !stage.current) return;
      scene.current = engine.createLoginScene(stage.current, {
        intro: story.intro.current!, introEagle: story.introEagle.current!, introRest: [story.introText.current!, story.introName.current!], shine: story.shine.current!,
        title: story.title.current!, label: story.label.current!,
        labelName: story.labelName.current!, labelPrice: story.labelPrice.current!, swoosh: story.swoosh.current!, art: artRef.current!
      });
    });
    return () => { alive = false; scene.current?.dispose(); scene.current = null; };
  }, []);

  useEffect(() => startMarquees(root.current!), []);

  // entrada: el panel se abre, la marca baja con un brillo y el formulario aparece por partes
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.timeline({ defaults: { ease: 'expo.out' } })
        .from('.auth__art', { clipPath: 'inset(0 100% 0 0)', duration: 1.2, ease: 'power4.inOut' })
        .fromTo('.auth__intro', { autoAlpha: 0, scale: .9, y: 20 }, { autoAlpha: 1, scale: 1, y: 0, duration: 1.2, ease: 'power3.out' }, .45)
        .from('.auth__back', { x: -16, opacity: 0, duration: .8 }, '-=.6')
        .from('.auth__brand', { y: -26, opacity: 0, duration: .9 }, '<.05')
        .fromTo('.auth__brand-shine', { xPercent: -140, opacity: 1 }, { xPercent: 140, duration: 1, ease: 'power2.inOut' }, '<.3')
        .set('.auth__brand-shine', { opacity: 0 })
        .from('.auth__title .line__in', { yPercent: 140, duration: 1 }, 1.1) // el botón queda listo antes de 2,5 s
        .from('.auth__sub', { y: 18, opacity: 0, duration: .9 }, '<.25')
        .from('.auth__switch, .auth__actions, .auth__fine', { y: 22, opacity: 0, duration: .8, stagger: .08 }, '<.1'); // el bloque entero: el botón tiene su propia transición CSS de transform
    }, root);
    return () => ctx.revert();
  }, []);

  // al cambiar de modo, el título vuelve a subir
  const firstMode = useRef(true);
  useLayoutEffect(() => {
    if (firstMode.current) { firstMode.current = false; return; }
    if (!titleRef.current) return;
    const t = gsap.fromTo(titleRef.current.querySelectorAll('.line__in'), { yPercent: 140 }, { yPercent: 0, duration: .8, ease: 'expo.out' });
    return () => { t.kill(); };
  }, [mode]);

  useEffect(() => {
    if (!error || !errorRef.current) return;
    gsap.fromTo(errorRef.current, { autoAlpha: 0, y: -6, height: 0 }, { autoAlpha: 1, y: 0, height: 'auto', duration: .45, ease: 'power3.out' });
    gsap.fromTo(actionsRef.current, { x: 0 }, { keyframes: { x: [0, -9, 8, -6, 4, -2, 0] }, duration: .5, ease: 'power1.out' });
  }, [error]);

  const switchMode = (m: Mode) => {
    if (m === mode) return;
    setMode(m); setError(null);
    scene.current?.puff();
    history.replaceState(null, '', m === 'registro' ? '?modo=registro' : location.pathname);
  };

  /** Lleva a la pantalla de ingreso o de registro de Keycloak, con la transición de salida. */
  const go = () => {
    if (busy) return;
    gsap.fromTo(submitRef.current, { scale: .95 }, { scale: 1, duration: .6, ease: 'elastic.out(1, .4)' });
    setError(null); setBusy(true);
    markIntroSeen(); // al volver a la portada no se repite el preloader
    const from = stage.current!.getBoundingClientRect(), shot = scene.current?.cupShot ?? null;
    exitTo(() => (mode === 'ingresar' ? signIn('/') : signUp('/')), from, shot);
    addEventListener('pageshow', e => { if (e.persisted) setBusy(false); }, { once: true });
  };

  return (
    <div className="auth" ref={root}>
      <aside className="auth__art" ref={artRef} aria-hidden="true">
        <Link className="auth__logo" to="/" tabIndex={-1} aria-hidden="true"><UptcLogo /></Link>
        <div className="stage auth__stage" ref={stage} aria-hidden="true" />

        <div className="auth__intro" ref={story.intro}>
          <UptcLogo className="auth__intro-logo" eagleRef={story.introEagle} textRef={story.introText}>
            <span className="auth__intro-gloss" style={{ WebkitMaskImage: EAGLE_MASK, maskImage: EAGLE_MASK }}>
              <span className="auth__intro-shine" ref={story.shine} />
            </span>
          </UptcLogo>
          <span className="auth__intro-name" ref={story.introName}><CoffeeMark size={26} /><span>Cafetería</span></span>
        </div>

        <p className="auth__art-title" ref={story.title} aria-hidden="true">
          <span className="line"><span className="line__in">Tu café</span></span>
          <span className="line"><span className="line__in"><em>te espera</em></span></span>
        </p>
        <div className="auth__product" ref={story.label} aria-live="polite">
          <span className="auth__product-tag">En el menú</span>
          <span className="line"><span className="line__in auth__product-name" ref={story.labelName}>Capuchino</span></span>
          <span className="line auth__product-price-line">
            <span className="line__in auth__product-price" ref={story.labelPrice}>$5.500</span>
          </span>
          <svg className="auth__swoosh" viewBox="0 0 220 24" aria-hidden="true">
            <path ref={story.swoosh} d="M4 17C60 8 140 6 216 12" pathLength={1} />
          </svg>
        </div>


        <svg className="auth__curve" viewBox="0 0 120 1000" preserveAspectRatio="none" aria-hidden="true">
          <path d="M120 0H64C20 120 6 260 34 420C60 570 98 700 70 840C58 900 40 960 30 1000H120Z" />
        </svg>
        <div className="auth__ribbon" aria-hidden="true">
          <Marquee words={['#taza', 'Pide desde el celular', '•', '#tarjeta', 'Paga con tu saldo', '•', '#rayo', 'Sin filas', '•']} icons={RIBBON_ICONS} dir={-1} speed={40} />
        </div>
      </aside>

      <main className="auth__panel">
        <Link className="auth__back" to="/"><Chevron size={16} strokeWidth="2.6" style={{ transform: 'rotate(180deg)' }} />Volver al inicio</Link>

        <div className="auth__brand">
          <span className="auth__brand-mark"><CoffeeMark size={36} /><span className="auth__brand-shine" /></span>
          <span>Cafetería UPTC</span>
        </div>

        {user ? (
          <div className="auth__done">
            <h1 className="auth__title"><span className="line"><span className="line__in">Ya ingresaste</span></span></h1>
            <p className="auth__sub">Tienes la sesión abierta como {user.nombre}.</p>
            <Link className="btn btn--dark btn--lg auth__submit" to="/">Ir al menú <Chevron className="arrow" /></Link>
          </div>
        ) : (
          <>
            <h1 className="auth__title" ref={titleRef}><span className="line"><span className="line__in">{c.title}</span></span></h1>
            <p className="auth__sub">{c.sub}</p>

            <div className="auth__switch" role="group" aria-label="Tipo de acceso" data-mode={mode}>
              <span className="auth__switch-bg" aria-hidden="true" />
              <button type="button" aria-pressed={mode === 'ingresar'} onClick={() => switchMode('ingresar')}>Ingresar</button>
              <button type="button" aria-pressed={mode === 'registro'} onClick={() => switchMode('registro')}>Crear cuenta</button>
            </div>

            <div className="auth__actions" ref={actionsRef}>
              <p className="auth__error" id="auth-error" role="alert" ref={errorRef} hidden={!error}><AlertIcon /><span>{error}</span></p>

              <button
                className="btn btn--dark btn--lg auth__submit" type="button" onClick={go} disabled={busy} aria-busy={busy} ref={submitRef}
                onPointerEnter={() => scene.current?.nudge()} onFocus={() => scene.current?.nudge()} aria-describedby="auth-secure"
              >
                {busy ? 'Abriendo…' : c.cta}{!busy && <Chevron className="arrow" />}
              </button>

              <p className="auth__secure" id="auth-secure">
                <i aria-hidden="true"><LockIcon /></i>
                <span>Te llevamos a la página segura de la Cafetería UPTC para {mode === 'ingresar' ? 'escribir tu correo y contraseña' : 'crear tu cuenta'}. Tu contraseña nunca pasa por esta página.</span>
              </p>
            </div>

            <p className="auth__fine">
              {mode === 'ingresar'
                ? <span>¿Primera vez? <button type="button" onClick={() => switchMode('registro')}>Crea tu cuenta</button></span>
                : <span>¿Ya tienes cuenta? <button type="button" onClick={() => switchMode('ingresar')}>Ingresa</button></span>}
              <span>Tu sesión sigue abierta mientras uses la app, hasta 24 horas.</span>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
