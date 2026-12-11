// Fachada del motor 3D (Three.js): todo lo que necesita WebGL pasa por aquí.
//
// Este módulo y todo lo que importa (Three.js, ~500 KB) se cargan con import() DESPUÉS del primer pintado,
// mediante loadEngine() de ./loadEngine. La interfaz (React, textos, cintas, scroll) no depende de él para
// mostrarse. Si se agrega una escena nueva, se exporta aquí y los componentes la piden con loadEngine().
export { loadLogo } from './kit';
export { buildVessels, renderShotsAsync, decoBackgroundAsync } from './vessels';
export { createHeroScene } from './hero';
export { runLoader } from './loader';
export { createSliderScene } from './slider';
export { createLoginScene } from './loginScene';
