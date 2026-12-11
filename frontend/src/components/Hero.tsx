import { forwardRef } from 'react';
import { useExperience } from '../experience/context';
import { Marquee } from './Marquee';
import { Chevron, HandIcon, Sticker } from './icons';

/** Divide un texto en letras para animarlas una por una. */
const Letters = ({ text }: { text: string }) => (
  <>{[...text].map((c, i) => <span key={i} className="ch" aria-hidden="true">{c === ' ' ? ' ' : c}</span>)}</>
);

interface Props { stageRef: React.Ref<HTMLDivElement>; hintRef: React.Ref<HTMLDivElement> }

/** Portada: titular, cintas cruzadas, tazas 3D (las monta experience/hero.ts en .hero__stage). */
export const Hero = forwardRef<HTMLElement, Props>(function Hero({ stageRef, hintRef }, ref) {
  const { finePointer } = useExperience();
  return (
    <section className="hero" id="inicio" aria-label="Portada" ref={ref}>
      <div className="ribbons" aria-hidden="true">
        <div className="ribbon ribbon--cafe"><Marquee words={['Tinto', '@cap', 'Capuchino', '@latte', 'Latte', '@moca', 'Mocaccino', '@chocolate', 'Chocolate', '@limonada']} dir={1} speed={30} /></div>
        <div className="ribbon ribbon--oro"><Marquee words={['Café UPTC', '•', 'Calidad que inspira', '•']} dir={-1} speed={40} /></div>
      </div>

      <h1 className="hero__title" aria-label="Tu café, tu momento">
        <span className="tline"><span className="tin"><Letters text="Tu café" /></span></span>
        <span className="tline"><span className="tin"><Letters text="Tu momento" /></span></span>
      </h1>

      <div className="stage hero__stage" ref={stageRef} aria-hidden="true" />

      <div className="hero__cta">
        <a className="btn btn--oro btn--lg magnetic" href="#menu" data-cursor="MENÚ">Descubrir el menú <Chevron className="arrow" size={20} /></a>
        <div className="hero__hint" ref={hintRef} aria-hidden="true">
          <i><HandIcon /></i>
          <span>{finePointer ? 'Arrastra · mantén y mueve para servir · doble clic para recargar' : 'Mantén y mueve para servir · doble toque para recargar'}</span>
        </div>
      </div>

      <p className="hero__copy">Pide desde el celular, evita las filas y disfruta tu café favorito en la UPTC.</p>

      <Sticker id="circ1" light ring="SIN FILAS ✦ PIDE YA ✦ SIN FILAS ✦ PIDE YA ✦" label="Sello Café UPTC" />

      <svg className="hero__wave" viewBox="0 0 1440 110" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 52C220 6 430 96 730 66C1010 38 1210 0 1440 30V110H0Z" fill="oklch(0.86 0.165 85)" />
      </svg>
    </section>
  );
});
