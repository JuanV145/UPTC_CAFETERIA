// Coreografía GSAP: entrada después del preloader y animaciones ligadas al scroll.
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { HeroScene } from './hero';

gsap.registerPlugin(ScrollTrigger);

/** El café que inundó la pantalla baja como una ola y entra el hero. */
export function playIntro(hero: HeroScene, loader: HTMLElement | null, onLoaderGone: () => void) {
  hero.setLive(true);
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  if (loader) {
    tl.set(loader, { background: 'transparent' })
      .set(loader.querySelectorAll(':scope > :not(.spill)'), { autoAlpha: 0 })
      .to(loader.querySelector('.spill'), { yPercent: 100, duration: 1.4, ease: 'power3.inOut', onComplete: onLoaderGone });
  }
  tl.from('.nav__inner > *', { y: -30, opacity: 0, duration: 1, stagger: .08 }, loader ? '-=.8' : 0)
    .from('.hero__title .ch', { yPercent: 120, rotate: 8, duration: 1.2, stagger: .03 }, '-=.9')
    .from('.hero .ribbon--oro', { xPercent: -25, opacity: 0, duration: 1.3 }, '-=1')
    .from('.hero .ribbon--cafe', { xPercent: 25, opacity: 0, duration: 1.3 }, '<.08')
    .to(hero.intro, { drop: 0, duration: 1.8 }, '-=1.2')
    .to(hero.intro, { splash: 1, duration: 1.9, ease: 'power3.inOut' }, '-=1.3')
    .to(hero.beans.map(b => b.scale), { x: i => hero.beans[i].userData.s, y: i => hero.beans[i].userData.s, z: i => hero.beans[i].userData.s, duration: 1, stagger: .05, ease: 'back.out(2.2)' }, '-=1.4')
    .from('.hero__cta > *', { y: 30, opacity: 0, duration: 1, stagger: .1 }, '-=1')
    .from('.hero__copy', { y: 24, opacity: 0, duration: 1 }, '<')
    .from('.hero .sticker', { scale: 0, rotate: -120, transformOrigin: '50% 50%', duration: 1.2, ease: 'back.out(1.8)' }, '<.1');
  return tl;
}

/** Barra flotante: aparece al pasar el hero. */
export function setupPillNav() {
  gsap.set('.pill-nav', { x: 0, y: 0, xPercent: -50, yPercent: -160 });
  ScrollTrigger.create({
    trigger: '.hero', start: 'bottom 30%', end: () => ScrollTrigger.maxScroll(window) + 1, refreshPriority: -1,
    onToggle: s => gsap.to('.pill-nav', { yPercent: s.isActive ? 0 : -160, duration: .8, ease: 'expo.out' })
  });
}

export interface ScrollHooks {
  hero: HeroScene;
  /** el pin de "Pedido en vivo" avanza los cinco estados */
  onLiveState: (i: number) => void;
}

/** Todas las animaciones ligadas al scroll. Llamar dentro de un gsap.context para limpiarlas. */
export function setupScrollAnimations({ hero, onLiveState }: ScrollHooks) {
  const hs = { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } as const;
  // hero: las tazas suben girando, el titular se separa y el contenido se va
  ScrollTrigger.create({ trigger: '.hero', start: 'top top', end: 'bottom top', scrub: .8, onUpdate: s => { hero.heroScroll.p = s.progress; } });
  gsap.to('.hero__title', { yPercent: -40, ease: 'none', scrollTrigger: hs });
  gsap.to('.hero .ribbon--oro', { rotate: -10, ease: 'none', scrollTrigger: hs });
  gsap.to('.hero .ribbon--cafe', { rotate: 8, ease: 'none', scrollTrigger: hs });
  gsap.to('.hero__title .tline:first-child', { xPercent: -16, ease: 'none', scrollTrigger: hs });
  gsap.to('.hero__title .tline:last-child', { xPercent: 16, ease: 'none', scrollTrigger: hs });
  gsap.to(['.hero__cta', '.hero__copy', '.hero .sticker'], { y: -80, opacity: 0, ease: 'none', scrollTrigger: { ...hs, end: '60% top' } });

  // stickers que giran
  gsap.utils.toArray<SVGGElement>('.sticker__ring').forEach((r, i) => gsap.to(r, { rotate: i ? -360 : 360, svgOrigin: '80 80', duration: 16, ease: 'none', repeat: -1 }));

  // titulares por líneas y elementos que aparecen
  gsap.utils.toArray<HTMLElement>('.display').forEach(h => {
    if (h.closest('.hero') || h.closest('.cta')) return;
    gsap.from(h.querySelectorAll('.line__in'), { yPercent: 110, rotate: 3, duration: 1.2, ease: 'expo.out', stagger: .1, scrollTrigger: { trigger: h, start: 'top 85%' } });
  });
  gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach(el => gsap.from(el, { y: 40, opacity: 0, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 90%' } }));
  gsap.from('.strip__item', { y: 24, opacity: 0, duration: .9, stagger: .08, ease: 'expo.out', scrollTrigger: { trigger: '.strip', start: 'top 95%' } });

  const mm = gsap.matchMedia();
  mm.add('(min-width: 901px)', () => {
    // cómo funciona: scroll horizontal
    const track = document.querySelector<HTMLElement>('.how__track')!;
    const dist = () => track.scrollWidth - innerWidth;
    const tween = gsap.to(track, {
      x: () => -dist(), ease: 'none',
      scrollTrigger: { trigger: '.how', start: 'top top', end: () => '+=' + dist(), pin: true, scrub: 1, invalidateOnRefresh: true, onUpdate: s => gsap.set('.how__bar span', { scaleX: s.progress }) }
    });
    gsap.utils.toArray<HTMLElement>('.step').forEach(s => {
      gsap.from(s, { rotate: 4, y: 60, ease: 'none', scrollTrigger: { trigger: s, containerAnimation: tween, start: 'left right', end: 'left 55%', scrub: true } });
      gsap.from(s.querySelector('.step__art'), { y: 120, rotate: 10, opacity: 0, ease: 'none', scrollTrigger: { trigger: s, containerAnimation: tween, start: 'left 90%', end: 'left 45%', scrub: true } });
    });
    gsap.from('.slider__card', { xPercent: -12, opacity: 0, duration: 1.2, ease: 'expo.out', scrollTrigger: { trigger: '.slider', start: 'top 70%' } });
    gsap.to('.wallet', { y: -60, ease: 'none', scrollTrigger: { trigger: '.live', start: 'top bottom', end: 'bottom top', scrub: true } });
  });

  // menú: la sección se abre como una ventana
  gsap.fromTo('.slider', { clipPath: 'inset(7% 5% 0% 5% round 48px)' }, { clipPath: 'inset(0% 0% 0% 0% round 0px)', ease: 'none', scrollTrigger: { trigger: '.slider', start: 'top bottom', end: 'top top', scrub: true } });
  gsap.fromTo('.slider__beans', { yPercent: -6 }, { yPercent: 6, ease: 'none', scrollTrigger: { trigger: '.slider', start: 'top bottom', end: 'bottom top', scrub: true } });

  // pedido en vivo: se fija, el scroll recorre los cinco estados y el celular gira en 3D
  ScrollTrigger.create({ trigger: '.live', start: 'top top', end: '+=260%', pin: true, onUpdate: s => onLiveState(Math.min(4, Math.floor(s.progress * 5))) });
  gsap.from('.phone', { y: 120, rotate: -6, opacity: 0, duration: 1.4, ease: 'expo.out', scrollTrigger: { trigger: '.live', start: 'top 70%' } });
  gsap.fromTo('.phone', { rotateY: -18, rotateX: 8 }, { rotateY: 14, rotateX: -4, ease: 'none', scrollTrigger: { trigger: '.live', start: 'top top', end: '+=260%', scrub: true } });

  // nosotros: palabra por palabra
  const about = document.querySelector('[data-words]');
  if (about) gsap.to(about.querySelectorAll('.w'), { opacity: 1, stagger: .05, ease: 'none', scrollTrigger: { trigger: about, start: 'top 80%', end: 'bottom 45%', scrub: true } });
  gsap.from('.value i', { scale: 0, rotate: -90, duration: 1, ease: 'back.out(2)', stagger: .1, scrollTrigger: { trigger: '.values', start: 'top 85%' } });

  // cintas cruzadas: se abren con el scroll
  const cs = { trigger: '.cross', start: 'top bottom', end: 'bottom top', scrub: true } as const;
  gsap.fromTo('.cross .ribbon--oro', { rotate: -2 }, { rotate: -8, ease: 'none', scrollTrigger: cs });
  gsap.fromTo('.cross .ribbon--cafe', { rotate: 1 }, { rotate: 7, ease: 'none', scrollTrigger: cs });

  // ubicación: la ruta se dibuja, el mapa hace zoom y entra el pin
  const route = document.querySelector<SVGPathElement>('.map-route');
  if (route) gsap.fromTo(route, { strokeDasharray: '2 12', strokeDashoffset: route.getTotalLength() }, { strokeDashoffset: 0, ease: 'none', scrollTrigger: { trigger: '.place__map', start: 'top 85%', end: 'bottom 50%', scrub: true } });
  gsap.from('.pin', { y: -80, opacity: 0, duration: 1.2, ease: 'bounce.out', scrollTrigger: { trigger: '.place__map', start: 'top 60%' } });
  gsap.fromTo('.place__map svg', { scale: 1.3 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: '.place__map', start: 'top bottom', end: 'bottom 60%', scrub: true } });
  gsap.fromTo('.place__map', { clipPath: 'inset(12% 8% 12% 8% round 36px)' }, { clipPath: 'inset(0% 0% 0% 0% round 36px)', ease: 'none', scrollTrigger: { trigger: '.place__map', start: 'top bottom', end: 'top 35%', scrub: true } });

  // ¿Sueño? ↔ ¿Café?
  gsap.from('.cta__line', { yPercent: 60, opacity: 0, ease: 'none', scrollTrigger: { trigger: '.cta', start: 'top 85%', end: 'top 40%', scrub: 1 } });
  gsap.timeline({ repeat: -1 })
    .to('.cta__roll', { yPercent: -100 / 3, duration: .9, ease: 'expo.inOut', delay: 1.8 })
    .to('.cta__roll', { yPercent: -200 / 3, duration: .9, ease: 'expo.inOut', delay: 1.8 })
    .set('.cta__roll', { yPercent: 0 });
  gsap.from('.cta__sub', { y: 40, opacity: 0, ease: 'none', scrollTrigger: { trigger: '.cta', start: 'top 60%', end: 'top 30%', scrub: true } });
  gsap.from('.cta__btn', { scale: 0, rotate: -90, duration: 1.3, ease: 'back.out(1.6)', scrollTrigger: { trigger: '.cta', start: 'top 60%' } });

  // pie de página
  gsap.from('.footer__claim .line__in', { yPercent: 110, duration: 1.3, ease: 'expo.out', stagger: .1, scrollTrigger: { trigger: '.footer', start: 'top 75%' } });
  gsap.from('.footer__cols > div', { y: 40, opacity: 0, duration: 1, ease: 'expo.out', stagger: .08, scrollTrigger: { trigger: '.footer', start: 'top 70%' } });
  gsap.from('.footer__inner', { yPercent: -18, ease: 'none', scrollTrigger: { trigger: '.footer', start: 'top bottom', end: 'top 25%', scrub: true } });

  // barra de progreso
  gsap.to('.progress', { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: .3 } });
}
