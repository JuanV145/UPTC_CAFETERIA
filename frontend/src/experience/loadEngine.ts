// Carga diferida del motor 3D. Una sola descarga compartida por todos los componentes que lo piden.
export type Engine = typeof import('./engine');

let pending: Promise<Engine> | null = null;

export function loadEngine(): Promise<Engine> {
  pending ??= import('./engine');
  return pending;
}
