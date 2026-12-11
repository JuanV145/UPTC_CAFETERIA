import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import gsap from 'gsap';
import { products, type Deco, type Product } from '../data/products';
import { useExperience } from '../experience/context';
import type { SliderScene } from '../experience/slider';
import { loadEngine } from '../experience/loadEngine';
import { whenIdle, yieldToMain } from '../perf/schedule';
import { whenNear } from '../perf/near';
import { Marquee } from './Marquee';
import { UptcLogo } from './UptcLogo';
import { Chevron } from './icons';

const START = 1; // Capuchino
const pad = (n: number) => String(n).padStart(2, '0');
const colorVars = (p: Product) => ({ '--p-bg': p.bg, '--p-ink': p.ink, '--p-fg': p.fg });

/** Menú tipo slider: carta a la izquierda, producto 3D en el borde y fondo de granos que cambia de color. */
export function MenuSlider() {
  const { vessels, shots } = useExperience();
  const [current, setCurrent] = useState(START);
  const currentRef = useRef(START);
  const section = useRef<HTMLElement>(null), stage = useRef<HTMLDivElement>(null), hit = useRef<HTMLDivElement>(null);
  const nameEl = useRef<HTMLSpanElement>(null), numEl = useRef<HTMLSpanElement>(null);
  const descEl = useRef<HTMLParagraphElement>(null), metaEl = useRef<HTMLDivElement>(null), priceEl = useRef<HTMLElement>(null);
  const beansEl = useRef<HTMLDivElement>(null);
  const scene = useRef<SliderScene | null>(null);
  const textTl = useRef<gsap.core.Timeline | null>(null);
  // fondos pintados en el navegador: se generan al acercarse al menú y con la página desocupada (primero el
  // de la bebida actual), ya decodificados, para que no aparezcan en blanco al hacer scroll
  const [backgrounds, setBackgrounds] = useState<Partial<Record<Deco, string>>>({});

  const go = (target: number, dir: number) => {
    const i = (target + products.length) % products.length;
    if (i === currentRef.current) return;
    const p = products[i], decoChanges = p.deco !== products[currentRef.current].deco;
    currentRef.current = i;
    gsap.to(section.current, { ...colorVars(p), duration: 1.1, ease: 'power2.inOut' });
    scene.current?.transition(p.kind, p.deco, dir);
    textTl.current?.progress(1);
    const big = [nameEl.current, numEl.current], small = [descEl.current, metaEl.current, priceEl.current];
    textTl.current = gsap.timeline()
      .to(big, { yPercent: -115, duration: .45, ease: 'power3.in' }, 0)
      .to(small, { opacity: 0, y: -12, duration: .35, ease: 'power2.in', stagger: .04 }, 0)
      .add(() => flushSync(() => setCurrent(i)), .5)
      .fromTo(big, { yPercent: 115 }, { yPercent: 0, duration: .9, ease: 'expo.out' }, .55)
      .fromTo(small, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: .7, ease: 'expo.out', stagger: .06 }, .65);
    // el fondo cambia (granos, cacao, naranja, limón) cuando la bebida lleva otra decoración
    if (decoChanges) textTl.current.to(beansEl.current, { opacity: 0, duration: .45, ease: 'power2.in' }, 0).to(beansEl.current, { opacity: .85, duration: .9, ease: 'power2.out' }, .55);
    gsap.fromTo(beansEl.current, { scale: 1.14, rotate: dir * 6, xPercent: dir * 3 }, { scale: 1, rotate: 0, xPercent: 0, duration: 1.7, ease: 'expo.out' });
  };
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => { gsap.set(section.current, colorVars(products[START])); }, []);

  useEffect(() => {
    if (!vessels) return;
    let alive = true;
    const first = products[currentRef.current].deco;
    const order = [first, ...(['beans', 'cocoa', 'citrus', 'lemon'] as Deco[]).filter(d => d !== first)];
    const cancel = whenNear(section.current!, () => whenIdle(async () => {
      const engine = await loadEngine();
      for (const d of order) {
        if (!alive) return;
        const url = await engine.decoBackgroundAsync(d);
        if (alive) setBackgrounds(b => ({ ...b, [d]: url }));
        await yieldToMain();
      }
    }));
    return () => { alive = false; cancel(); };
  }, [vessels]);

  useEffect(() => {
    if (!vessels) return;
    // la escena se arma cuando el usuario se acerca al menú (no compite con la carga de la portada)
    let s: SliderScene | null = null, alive = true;
    const cancel = whenNear(section.current!, () => loadEngine().then(engine => {
      if (!alive) return;
      s = engine.createSliderScene({
        section: section.current!, stage: stage.current!, hit: hit.current!, vessels,
        initial: products[currentRef.current].kind, initialDeco: products[currentRef.current].deco,
        onSwipe: dir => goRef.current(currentRef.current + dir, dir)
      });
      scene.current = s;
    }));
    return () => { alive = false; cancel(); s?.dispose(); scene.current = null; };
  }, [vessels]);

  const p = products[current];
  return (
    <section
      className="slider" id="destacados" ref={section} aria-roledescription="carrusel" aria-label="Bebidas destacadas"
      onKeyDown={e => { if (e.key === 'ArrowRight') go(currentRef.current + 1, 1); if (e.key === 'ArrowLeft') go(currentRef.current - 1, -1); }}
    >
      <div className="slider__bg" aria-hidden="true">
        <div className="slider__beans" ref={beansEl} style={backgrounds[p.deco] ? { backgroundImage: `url(${backgrounds[p.deco]})` } : undefined} />
        <div className="slider__glow" />
        <div className="slider__giant"><Marquee words={[p.name, '·']} dir={-1} speed={26} /></div>
      </div>

      <div className="slider__card">
        <div className="slider__head">
          <UptcLogo tone="dark" title="UPTC" />
          <p className="eyebrow">Destacados · {p.cat}</p>
        </div>
        <div className="slider__text" aria-live="polite">
          <div className="slider__num"><span ref={numEl}>{pad(current + 1)}</span><span>/</span></div>
          <h2 className="slider__name"><span className="line"><span className="line__in" ref={nameEl}>{p.name}</span></span></h2>
          <p className="slider__desc" ref={descEl}>{p.desc}</p>
          <div className="slider__meta" ref={metaEl}>{p.meta.map(m => <span key={m}>{m}</span>)}</div>
          <div className="slider__buy">
            <strong className="slider__price" ref={priceEl}>{p.price}</strong>
            <a className="btn btn--md magnetic" href="#menu" data-cursor="CARTA">Ver carta completa <Chevron className="arrow" /></a>
          </div>
        </div>
        <ol className="slider__thumbs" aria-label="Productos">
          {products.map((item, i) => (
            <li key={item.kind}>
              <button type="button" aria-current={i === current} aria-label={item.name} title={item.name} onClick={() => go(i, i > currentRef.current ? 1 : -1)}>
                {shots && <img src={shots[item.kind]} alt="" />}
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="stage slider__stage" ref={stage} aria-hidden="true"><div className="slider__hit" ref={hit} data-cursor="GIRA" /></div>

      <div className="slider__counter" aria-hidden="true">
        <span>{pad(current + 1)} — {pad(products.length)}</span>
        <span className="slider__bars">{products.map((item, i) => <i key={item.kind} className={i === current ? 'on' : undefined} />)}</span>
      </div>
      <div className="slider__drag" aria-hidden="true">
        <svg width="22" height="14" viewBox="0 0 22 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L1 7l5 5M16 2l5 5-5 5M1 7h20" /></svg>
        Arrastra la taza
      </div>
      <div className="slider__nav">
        <button type="button" aria-label="Producto anterior" onClick={() => go(currentRef.current - 1, -1)}>Anterior</button>
        <i aria-hidden="true">/</i>
        <button type="button" aria-label="Producto siguiente" onClick={() => go(currentRef.current + 1, 1)}>Siguiente</button>
      </div>
    </section>
  );
}
