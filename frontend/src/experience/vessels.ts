// Un modelo 3D por producto, y una imagen renderizada de cada uno (para cintas, miniaturas y preloader).
import * as THREE from 'three';
import type { Deco, ProductKind } from '../data/products';
import { SURF, disposeStage, makeCappuccino, makeGlass, makeMug, setLevel, setupRenderer, shadowTex, type Vessel } from './kit';
import { canvasToUrl, preDecode } from '../perf/images';
import { yieldToMain } from '../perf/schedule';

export type Vessels = Record<ProductKind, Vessel>;
export type Shots = Record<ProductKind, string>;

const scaled = (v: Vessel, s: number) => { v.scale.setScalar(s); return v; };
const filled = (v: Vessel, level: number) => { setLevel(v, level); return v; };

export function buildVessels(): Vessels {
  return {
    tinto: filled(scaled(makeCappuccino(SURF.tinto), .8), .85),
    cap: filled(makeCappuccino(SURF.cap), .9),
    latte: makeGlass(),
    moca: filled(makeMug(SURF.moca), .93),
    chocolate: filled(makeMug(SURF.chocolate), .93),
    jugo: makeGlass({ layers: [[.34, 2.2, '#c23c00', '#ff7a0a']], topColor: '#ffae4a', gloss: true, straw: '#FFC21A', slice: ['#f08a1c', '#ffb64a'] }),
    limonada: makeGlass({ layers: [[.34, 2.25, '#b9cf5a', '#eef3b8']], topColor: '#f4f7d0', gloss: true, straw: '#2F7A3A', slice: ['#6fae2e', '#d9ee86'], ice: true })
  };
}

/** Encuadre usado para las imágenes; el preloader lo reutiliza para cambiar la imagen por el modelo sin salto. */
export const SHOT_CAMERA = { fov: 28, position: [0, 4.4, 8.6] as const, target: [0, 1.05, 0] as const, spin: -.55 };

function shotStage() {
  const st = setupRenderer(document.createElement('div'), { antialias: true });
  st.r.setPixelRatio(1); st.r.setSize(360, 360, false);
  const cam = new THREE.PerspectiveCamera(SHOT_CAMERA.fov, 1, .1, 50);
  cam.position.set(...SHOT_CAMERA.position); cam.lookAt(...SHOT_CAMERA.target);
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: .7 }));
  sh.rotation.x = -Math.PI / 2; st.scene.add(sh);
  const place = (v: Vessel) => { v.visible = true; st.scene.add(v); v.userData.spin.rotation.y = SHOT_CAMERA.spin; };
  /** Dibuja un recipiente en el lienzo del escenario (el lienzo queda con la imagen hasta el siguiente). */
  const draw = (v: Vessel) => {
    place(v);
    st.r.render(st.scene, cam);
    st.scene.remove(v);
    return st.r.domElement;
  };
  /** Igual, pero compila antes sus shaders en paralelo para no bloquear la página. */
  const drawAsync = async (v: Vessel) => {
    place(v);
    await st.r.compileAsync(st.scene, cam).catch(() => undefined);
    st.scene.remove(v);
    return draw(v);
  };
  return { st, draw, drawAsync };
}

/** Versión síncrona (una sola imagen al vuelo, por ejemplo la taza del acceso). */
export function renderShots(vessels: Partial<Vessels>): Shots {
  const { st, draw } = shotStage();
  const out = {} as Shots;
  (Object.keys(vessels) as ProductKind[]).forEach(k => { out[k] = draw(vessels[k]!).toDataURL('image/png'); });
  disposeStage(st);
  return out;
}

/**
 * Las mismas imágenes, sin bloquear la página: una por tarea, codificadas fuera del hilo principal
 * (URL blob:) y ya decodificadas, para que el preloader y las miniaturas se pinten completas.
 */
export async function renderShotsAsync(vessels: Vessels): Promise<Shots> {
  const { st, drawAsync } = shotStage();
  const out = {} as Shots;
  try {
    for (const k of Object.keys(vessels) as ProductKind[]) {
      out[k] = await canvasToUrl(await drawAsync(vessels[k]));
      await yieldToMain();
    }
  } finally {
    disposeStage(st);
  }
  await Promise.all(Object.values(out).map(preDecode));
  return out;
}

/** Fondo del menú: elementos pintados y desenfocados según la bebida (se tiñen con su color). */
function paintDecoBackground(deco: Deco) {
  const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const g = c.getContext('2d')!;
  const place = (rot: number, blur: number, x: number, y: number, draw: () => void) => {
    g.save(); g.filter = blur ? `blur(${blur}px)` : 'none'; g.translate(x, y); g.rotate(rot); draw(); g.restore();
  };
  const bean = (s: number) => {
    const grd = g.createRadialGradient(-s * .3, -s * .3, s * .1, 0, 0, s * 1.1);
    grd.addColorStop(0, '#8a5a35'); grd.addColorStop(.6, '#4a2810'); grd.addColorStop(1, '#22100a');
    g.fillStyle = grd; g.beginPath(); g.ellipse(0, 0, s, s * .7, 0, 0, 7); g.fill();
    g.strokeStyle = '#1a0a04'; g.lineWidth = s * .12; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-s * .8, 0); g.bezierCurveTo(-s * .3, -s * .3, s * .3, s * .3, s * .8, 0); g.stroke();
  };
  const slice = (s: number, peel: string, pulp: string) => {
    g.fillStyle = peel; g.beginPath(); g.arc(0, 0, s, 0, 7); g.fill();
    g.fillStyle = '#fff4dc'; g.beginPath(); g.arc(0, 0, s * .86, 0, 7); g.fill();
    g.fillStyle = pulp;
    for (let k = 0; k < 9; k++) { const a0 = k / 9 * Math.PI * 2; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, s * .8, a0 + .06, a0 + Math.PI * 2 / 9 - .06); g.closePath(); g.fill(); }
  };
  const block = (w: number, h: number, r: number, fill: string, shine: string) => {
    g.fillStyle = fill; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, r); g.fill();
    g.fillStyle = shine; g.beginPath(); g.roundRect(-w / 2 + w * .1, -h / 2 + h * .1, w * .5, h * .2, r / 2); g.fill();
  };
  for (let i = 0; i < 70; i++) {
    const s = 22 + Math.random() * 90, blur = s > 70 ? 7 : s > 45 ? 3 : 0, x = Math.random() * 1600, y = Math.random() * 1000, rot = Math.random() * 6;
    const alt = i % 2 === 0;
    place(rot, blur, x, y, () => {
      if (deco === 'beans') bean(s);
      else if (deco === 'citrus') slice(s, '#c8560a', '#e07a18');
      else if (deco === 'lemon') { if (alt) slice(s, '#4f7a14', '#9cc23a'); else block(s * 1.1, s * 1.1, s * .25, 'rgba(240,250,255,.55)', 'rgba(255,255,255,.7)'); }
      else if (alt) block(s * 1.4, s * .9, s * .18, '#2a0d05', '#5a2412'); else block(s * .8, s * .8, s * .3, '#f6ead6', '#ffffff');
    });
  }
  return c;
}

/** Imagen del fondo como URL data: (síncrona). */
export function decoBackground(deco: Deco) {
  return paintDecoBackground(deco).toDataURL('image/webp', .85);
}

/** La misma imagen codificada fuera del hilo principal (URL blob:) y ya decodificada. */
export async function decoBackgroundAsync(deco: Deco) {
  const url = await canvasToUrl(paintDecoBackground(deco), 'image/webp', .85);
  return preDecode(url);
}
