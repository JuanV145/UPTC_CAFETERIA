import type { ReactNode, Ref } from 'react';
import { EAGLE_D, EAGLE_H, EAGLE_W } from '../assets/uptcEagle';

interface Props {
  className?: string;
  /** 'light' sobre fondos oscuros (por defecto) o 'dark' sobre fondos claros */
  tone?: 'light' | 'dark';
  /** texto accesible; sin él, el logo es decorativo */
  title?: string;
  eagleRef?: Ref<HTMLSpanElement>;
  textRef?: Ref<HTMLSpanElement>;
  /** se dibuja encima del águila (por ejemplo, un brillo) */
  children?: ReactNode;
}

/**
 * Logo de la UPTC armado en vector: águila en SVG y texto real en tipografía serif.
 * Se ve nítido a cualquier tamaño. Su alto es 1em: se dimensiona con font-size.
 */
export function UptcLogo({ className, tone = 'light', title, eagleRef, textRef, children }: Props) {
  return (
    <span className={`uptc uptc--${tone}${className ? ` ${className}` : ''}`} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <span className="uptc__eagle" ref={eagleRef}>
        <svg viewBox={`0 0 ${EAGLE_W} ${EAGLE_H}`} aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={EAGLE_D} /></svg>
        {children}
      </span>
      <span className="uptc__text" ref={textRef}>
        <span className="uptc__name">Uptc<sup>®</sup></span>
        <span className="uptc__rule" />
        <span className="uptc__sub">Universidad Pedagógica y<br />Tecnológica de Colombia</span>
      </span>
    </span>
  );
}
