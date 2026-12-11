// Utilidades numéricas sin dependencias. Viven aparte de kit.ts para que los módulos de la interfaz
// (cintas, scroll) puedan usarlas sin cargar Three.js en el primer pintado.
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
