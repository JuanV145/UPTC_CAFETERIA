// Scroll suave (Lenis), enlaces internos, cursor propio y botones magnéticos.
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger);

export function createLenis() {
  const lenis = new Lenis({ lerp: .085, smoothWheel: true });
  lenis.on('scroll', ScrollTrigger.update);
  const raf = (t: number) => lenis.raf(t * 1000);
  gsap.ticker.add(raf);
  gsap.ticker.lagSmoothing(0);
  lenis.stop(); // se activa al terminar el preloader
  return { lenis, dispose: () => { gsap.ticker.remove(raf); lenis.destroy(); } };
}

/** Los enlaces #seccion se desplazan suave con Lenis. */
export function bindAnchorLinks(lenis: Lenis) {
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href')!;
    e.preventDefault();
    if (id.length < 2) return;
    const el = document.querySelector<HTMLElement>(id);
    if (!el) return;
    lenis.scrollTo(el, { duration: 1.6 });
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

/** Cursor propio: anillo que sigue al mouse y crece con una etiqueta sobre los elementos [data-cursor]. */
export function setupCursor(cursor: HTMLElement, dot: HTMLElement) {
  document.body.classList.add('has-cursor');
  const label = cursor.querySelector('span')!;
  gsap.set([cursor, dot], { xPercent: -50, yPercent: -50, x: innerWidth / 2, y: innerHeight / 2 });
  const cx = gsap.quickTo(cursor, 'x', { duration: .45, ease: 'power3' }), cy = gsap.quickTo(cursor, 'y', { duration: .45, ease: 'power3' });
  const onMove = (e: PointerEvent) => { cx(e.clientX); cy(e.clientY); gsap.set(dot, { x: e.clientX, y: e.clientY }); };
  const onOver = (e: PointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cursor]');
    if (el) { label.textContent = el.dataset.cursor!; cursor.classList.add('is-on'); }
  };
  const onOut = (e: PointerEvent) => {
    const from = (e.target as HTMLElement).closest('[data-cursor]');
    const to = (e.relatedTarget as HTMLElement | null)?.closest?.('[data-cursor]');
    if (from && from !== to) cursor.classList.remove('is-on');
  };
  addEventListener('pointermove', onMove);
  document.addEventListener('pointerover', onOver);
  document.addEventListener('pointerout', onOut);
  return {
    /** etiqueta temporal (por ejemplo, al pasar sobre una taza 3D) */
    show(text: string | null) { if (text) { label.textContent = text; cursor.classList.add('is-on'); } else cursor.classList.remove('is-on'); },
    dispose() {
      document.body.classList.remove('has-cursor');
      removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
    }
  };
}

/** Botones que se acercan al cursor y vuelven con rebote. */
export function setupMagnetic(root: ParentNode) {
  const offs: (() => void)[] = [];
  root.querySelectorAll<HTMLElement>('.magnetic').forEach(el => {
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      gsap.to(el, { x: (e.clientX - r.left - r.width / 2) * .3, y: (e.clientY - r.top - r.height / 2) * .35, duration: .5, ease: 'power3.out' });
    };
    const leave = () => gsap.to(el, { x: 0, y: 0, duration: 1, ease: 'elastic.out(1, .35)' });
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave);
    offs.push(() => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); });
  });
  return () => offs.forEach(f => f());
}
