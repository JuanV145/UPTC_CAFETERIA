// Calidad de render de las escenas WebGL según el dispositivo. Un solo lugar para ajustar el costo de GPU.
//
// En pantallas de alta densidad (celulares, portátiles retina) el antialiasing MSAA casi no se nota pero
// cuesta mucho, y dibujar a 2x en un celular es cuatro veces el trabajo de 1x. Bajar a 1,5x en pantallas
// táctiles mantiene la nitidez percibida y libera el hilo de la GPU para que el scroll no se trabe.

const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;

/** WebGL sin GPU (SwiftShader, llvmpipe…): se dibuja a 1x, la densidad mayor no se puede pagar. */
export function isSoftwareGL(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

export const renderQuality = {
  /** densidad de píxeles del lienzo WebGL */
  pixelRatio: Math.min(dpr, coarse ? 1.5 : 2),
  /** MSAA solo donde se nota: pantallas de densidad normal */
  antialias: dpr < 2
} as const;
