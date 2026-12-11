// Presupuesto por cuadro para las escenas WebGL.
//
// En un equipo con GPU, dibujar un cuadro cuesta unos pocos milisegundos y este regulador no hace nada.
// En un celular modesto, un cuadro puede costar decenas de milisegundos: si se dibuja a 60 fps el hilo
// principal no queda libre para el scroll, los clics ni el pintado del resto de la página (se ve a saltos
// o en blanco). Aquí, cuando un cuadro sale caro, el siguiente espera lo suficiente para que el hilo quede
// libre al menos el 60 % del tiempo. La animación es la misma; solo baja la cantidad de cuadros donde el
// equipo no da para más.
//
// Sin GPU (WebGL por software, `onDemand`), cada cuadro cuesta cientos de milisegundos: la escena se anima
// mientras el usuario interactúa y, en reposo, solo actualiza la imagen cada pocos segundos.
import { recentlyActive } from './activity';

const CHEAP_MS = 10;          // por debajo, cada cuadro se dibuja normal
const IDLE_SHARE = 1.5;       // después de un cuadro de c ms se esperan 1,5·c ms antes del siguiente
const REST_KEYFRAME_MS = 4000; // sin GPU y sin interacción: un cuadro caro cada 4 s como máximo

export function budgeted<A extends unknown[]>(loop: (...args: A) => void, opts: { onDemand?: boolean } = {}): (...args: A) => void {
  let next = 0, lastExpensive = -Infinity;
  return (...args: A) => {
    const start = performance.now();
    if (start < next) return;
    if (opts.onDemand && start - lastExpensive < REST_KEYFRAME_MS && !recentlyActive()) return;
    loop(...args);
    const cost = performance.now() - start;
    if (cost > CHEAP_MS) { lastExpensive = start; next = start + cost * (1 + IDLE_SHARE); } else next = 0;
  };
}
