// Trabajo que se prepara cuando el usuario se acerca a una sección, no al cargar la página.
//
// Lo que está lejos del punto de entrada (por ejemplo el menú 3D y sus fondos pintados) no necesita existir
// en el primer segundo. Con un margen de una pantalla y media, al hacer scroll se alcanza a preparar antes
// de que la sección aparezca, y quien no llega hasta ahí no paga ese costo.

/** Llama a `fn` una sola vez cuando `el` queda a menos de `margin` de la pantalla. Devuelve cómo cancelarlo. */
export function whenNear(el: Element, fn: () => void, margin = '150%'): () => void {
  if (typeof IntersectionObserver !== 'function') { fn(); return () => {}; }
  let done = false;
  const io = new IntersectionObserver(([e]) => {
    if (done || !e.isIntersecting) return;
    done = true; io.disconnect(); fn();
  }, { rootMargin: `${margin} 0px ${margin} 0px` });
  io.observe(el);
  return () => { done = true; io.disconnect(); };
}
