// ¿El usuario está interactuando ahora? (scroll, puntero, toque, teclado)
//
// Lo usa el modo «sin GPU» del regulador de cuadros: en un equipo donde cada cuadro 3D cuesta cientos de
// milisegundos, la escena se anima mientras el usuario hace algo y descansa cuando no.

let last = -Infinity;
const mark = () => { last = performance.now(); };

if (typeof addEventListener === 'function') {
  const opts = { passive: true, capture: true } as const;
  for (const ev of ['pointermove', 'pointerdown', 'wheel', 'touchstart', 'touchmove', 'scroll', 'keydown']) addEventListener(ev, mark, opts);
}

/** true si hubo interacción en los últimos `ms` milisegundos. */
export const recentlyActive = (ms = 1500) => performance.now() - last < ms;
