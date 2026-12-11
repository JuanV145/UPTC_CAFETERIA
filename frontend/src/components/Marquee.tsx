import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { addMarquee, type MarqueeEntry } from '../experience/marquee';
import { useExperience } from '../experience/context';
import type { ProductKind } from '../data/products';

interface Props {
  /** palabras; las que empiezan por @ son la imagen renderizada de ese producto (por ejemplo "@cap") */
  words: string[];
  dir?: 1 | -1;
  speed?: number;
  /** palabras que empiezan por # se reemplazan por estos íconos (por ejemplo "#taza") */
  icons?: Record<string, ReactNode>;
}

/** Cinta que se repite sin fin. Avanza sola y se arrastra con el scroll (ver experience/marquee.ts). */
export function Marquee({ words, dir = 1, speed = 40, icons }: Props) {
  const { shots } = useExperience();
  const trackRef = useRef<HTMLDivElement>(null);
  const unitRef = useRef<HTMLDivElement>(null);
  const entry = useRef<MarqueeEntry | null>(null);
  const [copies, setCopies] = useState(1);

  const items = words.flatMap((w, i) => {
    if (w.startsWith('@')) {
      const src = shots?.[w.slice(1) as ProductKind];
      return src ? [<img key={i} className="track__img" src={src} alt="" />] : [];
    }
    if (w.startsWith('#') && icons?.[w.slice(1)]) return [<i key={i} className="track__icon">{icons[w.slice(1)]}</i>];
    return [<span key={i}>{w}</span>];
  });

  useLayoutEffect(() => {
    const track = trackRef.current!, unit = unitRef.current!;
    if (!entry.current) entry.current = { track, dir, speed, x: Math.random() * 400, w: 0 };
    const remove = addMarquee(entry.current);
    const measure = () => {
      const w = unit.getBoundingClientRect().width;
      entry.current!.w = w;
      if (w) setCopies(Math.ceil((track.parentElement!.getBoundingClientRect().width * 1.3) / w) + 2);
    };
    measure();
    document.fonts?.ready.then(measure);
    addEventListener('resize', measure);
    return () => { remove(); removeEventListener('resize', measure); };
  }, [words.join('|'), shots, dir, speed]);

  return (
    <div className="track" ref={trackRef}>
      {Array.from({ length: copies }, (_, i) => (
        <div key={i} className="track__unit" ref={i === 0 ? unitRef : undefined} aria-hidden={i > 0 || undefined}>{items}</div>
      ))}
    </div>
  );
}
