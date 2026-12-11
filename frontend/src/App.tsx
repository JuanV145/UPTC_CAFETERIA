import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ExperienceContext, introSeen, markIntroSeen, type Experience } from './experience/context';
import type { Shots, Vessels } from './experience/vessels';
import { loadEngine, type Engine } from './experience/loadEngine';
import { yieldToMain } from './perf/schedule';
import { startMarquees } from './experience/marquee';
import { bindAnchorLinks, createLenis, setupCursor, setupMagnetic } from './experience/interactions';
import { playIntro, setupPillNav, setupScrollAnimations } from './experience/choreography';
import { Loader, Nav, PillNav } from './components/Chrome';
import { Hero } from './components/Hero';
import { HowItWorks, Strip } from './components/HowItWorks';
import { MenuCatalog } from './components/MenuCatalog';
import { LiveOrder } from './components/LiveOrder';
import { About, CallToAction, CrossRibbons, Footer, Place } from './components/Sections';

gsap.registerPlugin(ScrollTrigger);

export default function App() {
  const finePointer = useMemo(() => matchMedia('(pointer: fine)').matches, []);
  const [assets, setAssets] = useState<{ engine: Engine; vessels: Vessels; shots: Shots } | null>(null);
  const [withLoader] = useState(() => !introSeen());
  const [loaderOn, setLoaderOn] = useState(withLoader);
  const [liveStep, setLiveStep] = useState(0);

  const root = useRef<HTMLDivElement>(null);
  const loader = useRef<HTMLDivElement>(null);
  const heroSection = useRef<HTMLElement>(null), heroStage = useRef<HTMLDivElement>(null), hint = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null), cursorDot = useRef<HTMLDivElement>(null);

  // 1) fuentes, motor 3D (se descarga aparte, después del primer pintado), logo, modelos y sus imágenes.
  //    Cada paso pesado va en su propia tarea para que el preloader se pinte y responda mientras tanto.
  useEffect(() => {
    let alive = true;
    (async () => {
      const [engine] = await Promise.all([
        loadEngine(),
        Promise.all([document.fonts.load('400 120px Anton'), document.fonts.load('800 30px Manrope')]).catch(() => undefined)
      ]);
      await engine.loadLogo();
      await yieldToMain();
      const vessels = engine.buildVessels();
      await yieldToMain();
      const shots = await engine.renderShotsAsync(vessels);
      if (alive) setAssets({ engine, vessels, shots });
    })();
    return () => { alive = false; };
  }, []);

  // 2) con todo listo: hero 3D, scroll suave, preloader y coreografía
  useEffect(() => {
    if (!assets) return;
    // las animaciones son parte de la identidad: siempre activas, también si el sistema pide reducir movimiento
    const smooth = createLenis();
    const unbindLinks = bindAnchorLinks(smooth.lenis);
    const cur = finePointer ? setupCursor(cursor.current!, cursorDot.current!) : null;
    const { engine } = assets;
    const hero = engine.createHeroScene({
      section: heroSection.current!, stage: heroStage.current!, finePointer,
      onFirstInteraction: () => gsap.to(hint.current, { autoAlpha: 0, y: 10, duration: .5 }),
      onHoverCup: over => cur?.show(over ? 'ARRASTRA' : null)
    });
    const ctx = gsap.context(() => {
      setupScrollAnimations({ hero, onLiveState: setLiveStep });
      setupPillNav(); // después de los pines, para que su final incluya el espacio que agregan
    }, root);
    const stopMarquees = startMarquees(root.current!);
    const stopMagnetic = setupMagnetic(root.current!);
    let stopLoader = () => {};
    if (withLoader) {
      stopLoader = engine.runLoader(loader.current!, assets.shots, () => {
        markIntroSeen();
        smooth.lenis.start();
        playIntro(hero, loader.current, () => setLoaderOn(false));
      });
    } else {
      smooth.lenis.start();
      const intro = playIntro(hero, null, () => undefined);
      stopLoader = () => { intro.kill(); };
    }
    const refresh = () => ScrollTrigger.refresh();
    requestAnimationFrame(refresh);
    addEventListener('load', refresh);
    return () => {
      removeEventListener('load', refresh);
      stopLoader(); stopMagnetic(); stopMarquees();
      ctx.revert();
      hero.dispose(); cur?.dispose(); unbindLinks(); smooth.dispose();
    };
  }, [assets, finePointer, withLoader]);

  const experience: Experience = { finePointer, vessels: assets?.vessels ?? null, shots: assets?.shots ?? null };

  return (
    <ExperienceContext.Provider value={experience}>
      <div ref={root}>
        {loaderOn && <Loader ref={loader} />}
        <div className="grain" aria-hidden="true" />
        <div className="progress" aria-hidden="true" />
        <div className="cursor" ref={cursor} aria-hidden="true"><span>MENÚ</span></div>
        <div className="cursor-dot" ref={cursorDot} aria-hidden="true" />
        <PillNav />
        <Nav />
        <main>
          <Hero ref={heroSection} stageRef={heroStage} hintRef={hint} />
          <Strip />
          <HowItWorks />
          <MenuCatalog />
          <LiveOrder step={liveStep} onSelect={setLiveStep} />
          <About />
          <CrossRibbons />
          <Place />
          <CallToAction />
        </main>
        <Footer />
      </div>
    </ExperienceContext.Provider>
  );
}
