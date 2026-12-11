import { useSession } from '../auth/session';
import { LOGIN_PATH, Link } from '../router';
import { Marquee } from './Marquee';
import { UptcLogo } from './UptcLogo';
import { ArrowUp, Chevron, CoinIcon, CupIcon, GlassIcon, Sticker } from './icons';

/** Texto que se ilumina palabra por palabra con el scroll. */
function Words({ parts }: { parts: (string | { mark: string })[] }) {
  const split = (t: string, key: string) =>
    t.split(/(\s+)/).map((w, i) => (/^\s*$/.test(w) ? w : <span className="w" key={key + i}>{w}</span>));
  return <>{parts.map((p, i) => (typeof p === 'string' ? split(p, 't' + i) : <mark key={i}>{split(p.mark, 'm' + i)}</mark>))}</>;
}

export function About() {
  const values = [
    { icon: <CupIcon steam />, title: 'Café colombiano', text: 'Tinto, capuchino y latte preparados al momento, como te gustan.' },
    { icon: <GlassIcon />, title: 'Frías para la tarde', text: 'Jugo natural y limonada con hielo para cuando el café ya fue suficiente.' },
    { icon: <CoinIcon />, title: 'Precio de estudiante', text: 'Precios claros en el menú, sin sorpresas al pagar.' }
  ];
  return (
    <section className="about" id="nosotros" aria-labelledby="about-title">
      <div className="about__inner">
        <p className="eyebrow" id="about-title" style={{ color: 'var(--oro)' }}>Nosotros</p>
        <p className="about__text" data-words data-skew>
          <Words parts={['En la cafetería de la UPTC el ', { mark: 'café se cuela cada mañana' }, ', la leche se espuma al momento y el chocolate sale espeso, como en casa. Ahora también lo ', { mark: 'pides desde el celular' }, ' y lo recoges cuando esté listo.']} />
        </p>
        <div className="values">
          {values.map(v => <div className="value" data-reveal key={v.title}><i>{v.icon}</i><h3>{v.title}</h3><p>{v.text}</p></div>)}
        </div>
      </div>
    </section>
  );
}

export function CrossRibbons() {
  return (
    <div className="cross" aria-hidden="true" data-skew>
      <div className="ribbon ribbon--cafe"><Marquee words={['Pide', '@cap', 'Paga', '@jugo', 'Recoge', '@limonada', 'Disfruta', '@latte']} dir={1} speed={50} /></div>
      <div className="ribbon ribbon--oro"><Marquee words={['Café UPTC', '•', 'Calidad que inspira', '•']} dir={-1} speed={60} /></div>
    </div>
  );
}

export function Place() {
  return (
    <section className="place" id="ubicacion" aria-labelledby="place-title">
      <div className="place__inner">
        <div className="place__info">
          <p className="eyebrow">Ubicación</p>
          <h2 className="display" id="place-title" data-skew><span className="line"><span className="line__in">Te</span></span><span className="line"><span className="line__in">esperamos</span></span></h2>
          <ul className="place__list">
            <li data-reveal><span>Dónde</span>UPTC Seccional Sogamoso<br />Calle 4 Sur # 15-134, Sogamoso, Boyacá</li>
            <li data-reveal><span>Horario</span>Lunes a viernes · 6:30 a. m. – 7:00 p. m.<br />Sábados · 7:00 a. m. – 1:00 p. m.</li>
            <li data-reveal><span>Recogida</span>Barra de pedidos web, junto a la caja</li>
          </ul>
          <div><a className="btn btn--dark btn--md magnetic" href="https://www.google.com/maps/search/?api=1&query=UPTC+Seccional+Sogamoso" target="_blank" rel="noopener noreferrer">Cómo llegar <Chevron className="arrow" /></a></div>
        </div>
        <div className="place__map" aria-hidden="true">
          <svg viewBox="0 0 700 560" preserveAspectRatio="xMidYMid slice">
            <rect width="700" height="560" fill="oklch(0.92 0.1 90)" />
            <g fill="oklch(0.86 0.12 120 / .45)"><path d="M40 330c60-40 140-30 170 20s-20 110-90 110-120-90-80-130z" /><circle cx="600" cy="110" r="70" /></g>
            <g fill="none" stroke="oklch(0.985 0.01 85)" strokeLinecap="round">
              <path d="M-20 200C150 180 300 240 420 220S640 150 740 170" strokeWidth="34" />
              <path d="M300 -20C320 140 280 300 330 420S360 560 350 600" strokeWidth="26" />
              <path d="M-20 470C160 440 360 470 740 420" strokeWidth="20" />
              <path d="M520 -20C500 120 560 260 540 600" strokeWidth="16" />
            </g>
            <g fill="oklch(0.205 0.018 55 / .9)">
              <rect x="360" y="250" width="120" height="70" rx="10" /><rect x="380" y="340" width="90" height="60" rx="10" />
              <rect x="140" y="70" width="110" height="80" rx="10" /><rect x="580" y="250" width="80" height="120" rx="10" />
              <rect x="120" y="250" width="130" height="50" rx="10" /><rect x="600" y="470" width="90" height="60" rx="10" />
            </g>
            <path className="map-route" d="M120 520C180 470 260 470 330 420S380 300 392 262" fill="none" stroke="oklch(0.205 0.018 55)" strokeWidth="5" strokeDasharray="2 12" strokeLinecap="round" />
          </svg>
          <div className="pin"><div className="pin__card"><b>Cafetería UPTC</b><small>● Abierto ahora</small></div><span className="pin__dot" /></div>
        </div>
      </div>
    </section>
  );
}

export function CallToAction() {
  return (
    <section className="cta" aria-labelledby="cta-title">
      <Sticker id="circ2" ring="TU CAFÉ ✦ TU MOMENTO ✦ TU CAFÉ ✦ TU MOMENTO ✦" />
      <h2 className="display" id="cta-title" aria-label="¿Sueño? ¿Café?">
        <span className="line cta__line" aria-hidden="true"><span className="cta__roll"><span>¿Sueño?</span><span>¿Café?</span><span>¿Sueño?</span></span></span>
      </h2>
      <p className="cta__sub">Tu café desde el celular, sin hacer fila.</p>
      <a className="cta__btn magnetic" href="#menu" data-cursor="YA"><CupIcon size={34} />Pedir ahora</a>
    </section>
  );
}

export function Footer() {
  const { user, signOut } = useSession();
  return (
    <footer className="footer">
      <div className="footer__inner">
        <div className="footer__top">
          <div className="footer__brand">
            <UptcLogo title="Universidad Pedagógica y Tecnológica de Colombia" />
            <p className="footer__claim"><span className="line"><span className="line__in">Tu café</span></span><span className="line"><span className="line__in"><em>tu momento</em></span></span></p>
            <a className="btn btn--oro btn--md magnetic" href="#menu" data-cursor="MENÚ">Ver el menú <Chevron className="arrow" /></a>
          </div>
          <nav className="footer__cols" aria-label="Pie de página">
            <div><h4>Explora</h4><ul><li><a href="#inicio">Inicio</a></li><li><a href="#menu">Menú</a></li><li><a href="#como">Cómo funciona</a></li><li><a href="#nosotros">Nosotros</a></li><li><a href="#ubicacion">Ubicación</a></li></ul></div>
            <div><h4>Tu cuenta</h4><ul><li>{user ? <button type="button" className="footer__link" onClick={signOut}>Cerrar sesión</button> : <Link to={LOGIN_PATH}>Iniciar sesión</Link>}</li><li><a href="#pedido">Mis pedidos</a></li><li><a href="#">Saldo</a></li></ul></div>
            <div><h4>Visítanos</h4><ul><li>UPTC Seccional Sogamoso</li><li>Lun – Vie · 6:30 a. m. – 7:00 p. m.</li><li>Sáb · 7:00 a. m. – 1:00 p. m.</li></ul></div>
          </nav>
        </div>
      </div>
      <div className="footer__marquee" aria-hidden="true" data-skew><Marquee words={['Cafetería UPTC', '@cap', 'Tu café, tu momento', '@chocolate', 'Sin filas', '@latte']} dir={-1} speed={70} /></div>
      <div className="footer__base"><span>© 2026 Cafetería UPTC · Proyecto académico, Ingeniería de Software II</span><a className="footer__up" href="#inicio">Volver arriba <ArrowUp /></a></div>
    </footer>
  );
}
