// Planificación del trabajo pesado en el hilo principal.
//
// Capa de rendimiento: estas funciones no cambian QUÉ se dibuja, solo CUÁNDO. Partir una tarea larga en
// varias cortas deja que el navegador pinte, desplace y responda al usuario entre una y otra.

type SchedulerYield = { yield?: () => Promise<void> };

/** Cede el hilo principal un instante (scheduler.yield cuando existe; si no, una tarea nueva). */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: SchedulerYield }).scheduler;
  if (s?.yield) return s.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}

/** Ejecuta `fn` cuando el navegador esté desocupado (con un tope para que no espere para siempre). */
export function whenIdle<T>(fn: () => T | Promise<T>, timeout = 1500): Promise<T> {
  return new Promise((resolve, reject) => {
    const run = () => { Promise.resolve().then(fn).then(resolve, reject); };
    if ('requestIdleCallback' in globalThis) requestIdleCallback(run, { timeout });
    else setTimeout(run, 1);
  });
}

/** Espera al siguiente cuadro pintado (útil para que un cambio visual se vea antes de seguir trabajando). */
export const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
