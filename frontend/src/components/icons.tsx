// Íconos y marcas en SVG que se repiten en varias secciones.
import type { SVGProps } from 'react';

const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Marca de la cafetería: grano de café dentro de un círculo oro. */
export function CoffeeMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="20" fill="oklch(0.86 0.165 85)" />
      <ellipse cx="20" cy="20" rx="8" ry="12.5" transform="rotate(35 20 20)" fill="oklch(0.205 0.018 55)" />
      <path d="M14.5 27.5C22 22 18 17.5 25.5 12.5" stroke="oklch(0.86 0.165 85)" strokeWidth="2" fill="none" />
    </svg>
  );
}

export const Chevron = ({ size = 18, ...p }: { size?: number } & SVGProps<SVGSVGElement>) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...line} strokeWidth="2.6" aria-hidden="true" {...p}><path d="M9 6l6 6-6 6" /></svg>
);
export const Plus = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...line} strokeWidth="2.8" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);
export const UserIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>
);
export const PhoneIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M11 18h2" /></svg>
);
export const CardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18" /></svg>
);
export const BellIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10 21a2 2 0 0 0 4 0" /></svg>
);
export const BagIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><path d="M6 7h12l1 14H5L6 7z" /><path d="M9 7a3 3 0 0 1 6 0" /></svg>
);
export const CupIcon = ({ size = 24, steam = false }: { size?: number; steam?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true">
    <path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9z" /><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17" />
    {steam && <path d="M8 3c0 1.5 1 1.5 1 3M12 3c0 1.5 1 1.5 1 3" />}
  </svg>
);
/** Vaso frío con pitillo (jugos y limonada). */
export const GlassIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><path d="M5 7h14l-1.6 13a1.5 1.5 0 0 1-1.5 1.3H8.1a1.5 1.5 0 0 1-1.5-1.3z" /><path d="M14 7l2-5h3" /><path d="M6 12h12" /></svg>
);
export const CoinIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v10M9 9.5c0-1.4 1.3-2 3-2s3 .7 3 2-1.3 1.8-3 2.3-3 1-3 2.4 1.3 2.3 3 2.3 3-.8 3-2" /></svg>
);
export const HandIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" {...line} strokeWidth="2.4" aria-hidden="true"><path d="M8 13V5a2 2 0 0 1 4 0v6m0-1a2 2 0 0 1 4 0v2m0-1a2 2 0 0 1 4 0v4a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3l-3-5a2 2 0 0 1 3-2l2 2" /></svg>
);
export const ArrowUp = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" {...line} strokeWidth="2.6" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
);

/** Sello circular con texto que gira. */
export function Sticker({ id, ring, light = false, label }: { id: string; ring: string; light?: boolean; label?: string }) {
  const bg = light ? 'oklch(0.92 0.1 90)' : 'oklch(0.205 0.018 55)';
  const fg = light ? 'oklch(0.205 0.018 55)' : 'oklch(0.86 0.165 85)';
  return (
    <svg className="sticker" viewBox="0 0 160 160" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle cx="80" cy="80" r="78" fill={bg} />
      {light && <circle cx="80" cy="80" r="70" fill="none" stroke={fg} strokeWidth="1.5" strokeDasharray="3 5" />}
      <g className="sticker__ring">
        <path id={id} d="M80 80m-56 0a56 56 0 1 1 112 0a56 56 0 1 1-112 0" fill="none" />
        <text fontFamily="Anton, sans-serif" fontSize="13" letterSpacing="2.6" fill={fg}><textPath href={`#${id}`}>{ring}</textPath></text>
      </g>
      {light ? (
        <>
          <ellipse cx="80" cy="64" rx="9" ry="14" transform="rotate(35 80 64)" fill={fg} />
          <path d="M73.5 72.5C83 67 77 60 86.5 55" stroke={bg} strokeWidth="2" fill="none" />
          <text x="80" y="104" textAnchor="middle" fontFamily="Anton, sans-serif" fontSize="22" fill={fg} transform="rotate(-6 80 100)">Café UPTC</text>
        </>
      ) : (
        <>
          <ellipse cx="80" cy="80" rx="13" ry="20" transform="rotate(35 80 80)" fill={fg} />
          <path d="M71 92C84 84 76 76 89 68" stroke={bg} strokeWidth="2.5" fill="none" />
        </>
      )}
    </svg>
  );
}
export const MailIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M4 7l8 6 8-6" /></svg>
);
export const LockIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" {...line} strokeWidth="2.2" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path className="lock__shackle" d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></svg>
);
export const BoltIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.6z" /></svg>
);
export const EyeIcon = ({ off = false }: { off?: boolean }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" {...line} strokeWidth="2" aria-hidden="true">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);
export const AlertIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor" /><path d="M12 6.5v7" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" /><circle cx="12" cy="17.3" r="1.5" fill="#fff" /></svg>
);
