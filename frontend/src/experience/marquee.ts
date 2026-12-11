// Cintas (marquees) que avanzan solas y además se arrastran con el scroll, más la inclinación
// por velocidad de scroll de los elementos marcados con [data-skew].
import gsap from 'gsap';
import { clamp } from './math';

export interface MarqueeEntry { track: HTMLElement; dir: number; speed: number; x: number; w: number }

const entries = new Set<MarqueeEntry>();
// cintas fuera de pantalla: su posición sigue avanzando, pero no se escribe el estilo (nadie la ve y escribirla
// obliga al navegador a recomponer esa capa en cada cuadro)
const offscreen = new WeakSet<HTMLElement>();
const io = typeof IntersectionObserver === 'function'
  ? new IntersectionObserver(es => es.forEach(e => { const t = e.target as HTMLElement; if (e.isIntersecting) offscreen.delete(t); else offscreen.add(t); }), { rootMargin: '200px' })
  : null;
export function addMarquee(m: MarqueeEntry) {
  entries.add(m); io?.observe(m.track);
  return () => { entries.delete(m); io?.unobserve(m.track); };
}

let running = false;
let lastY = 0, vel = 0, skew = 0, skewOn = false;
let skewEls: HTMLElement[] = [];

function tick(_time: number, deltaMs: number) {
  const dt = deltaMs / 1000;
  const y = scrollY, dy = y - lastY; lastY = y;
  vel += (dy - vel) * .2;
  skew += (clamp(-vel * .22, -6, 6) - skew) * .12;
  if (Math.abs(skew) > .02 || skewOn) { skewOn = Math.abs(skew) > .02; skewEls.forEach(el => gsap.set(el, { skewY: skew })); }
  entries.forEach(m => {
    if (!m.w) return;
    m.x += m.dir * (m.speed * dt + dy * .85);
    if (offscreen.has(m.track)) return;
    const xx = ((m.x % m.w) + m.w) % m.w;
    m.track.style.transform = `translate3d(${-xx}px,0,0)`;
  });
}

/** Arranca el movimiento de cintas y la inclinación por scroll. Devuelve la función para detenerlo. */
export function startMarquees(root: ParentNode = document) {
  if (running) return () => {};
  running = true;
  lastY = scrollY;
  skewEls = Array.from(root.querySelectorAll<HTMLElement>('[data-skew]'));
  gsap.ticker.add(tick);
  return () => { gsap.ticker.remove(tick); running = false; };
}
