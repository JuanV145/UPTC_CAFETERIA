// Kit 3D compartido: texturas pintadas en canvas, materiales y modelos (tazas y vasos).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EAGLE_D } from '../assets/uptcEagle';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { isSoftwareGL, renderQuality } from '../perf/quality';
import { budgeted } from '../perf/frameBudget';

export { clamp } from './math';
import { clamp } from './math';
export const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
export const UP = V3(0, 1, 0);

const ESPRESSO = '#1F1610', ORO = '#FFC21A';

// ---------- logo (se carga una vez antes de crear los modelos) ----------
let logoImg: HTMLCanvasElement | null = null;
/** Logo para las bandas de las tazas: águila en vector y texto real, dibujados en alta resolución. */
export async function loadLogo() {
  if (logoImg) return;
  await document.fonts.load('500 120px "EB Garamond"').catch(() => undefined);
  const c = document.createElement('canvas'); c.width = 1320; c.height = 624;
  const g = c.getContext('2d')!;
  const serif = '"EB Garamond", Georgia, serif';
  g.fillStyle = ESPRESSO;
  g.save(); g.translate(16, 12); g.scale(2, 2); g.fill(new Path2D(EAGLE_D), 'evenodd'); g.restore();
  g.font = `500 300px ${serif}`; g.fillText('Uptc', 540, 262);
  const w = g.measureText('Uptc').width;
  g.font = `400 60px ${serif}`; g.fillText('®', 540 + w + 8, 92);
  g.fillStyle = ORO; g.fillRect(540, 296, 740, 9);          // línea dorada bajo «Uptc»
  g.fillStyle = ESPRESSO; g.font = `400 64px ${serif}`;
  g.fillText('Universidad Pedagógica y', 540, 398);
  g.fillText('Tecnológica de Colombia', 540, 474);
  logoImg = c;
}

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Banda con el escudo: el canvas sigue la proporción circunferencia/alto para no deformar el logo.
function logoBand(circ: number, height: number, H: number, o: { logoY: number; logoH: number }) {
  const W = Math.min(4096, Math.round(H * circ / height));
  return canvasTex(W, H, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const lh = o.logoH * h, lw = lh * (logoImg ? logoImg.width / logoImg.height : 2.12);
    const lx = w / 2 - lw / 2, ly = o.logoY * h - lh / 2;
    if (logoImg) {
      g.drawImage(logoImg, lx, ly, lw, lh);
    } else {
      g.fillStyle = ESPRESSO; g.font = `400 ${lh * .6}px Anton`; g.textAlign = 'center'; g.fillText('Uptc', w / 2, ly + lh * .6);
    }
  });
}

type SurfaceKind = 'tinto' | 'cap' | 'latte' | 'moca' | 'chocolate';
function surfaceTex(kind: SurfaceKind) {
  return canvasTex(1024, 1024, (g, w) => {
    const r = w / 2;
    const rg = (stops: [number, string][]) => { const grd = g.createRadialGradient(r * .96, r * .94, 10, r, r, r); stops.forEach(([a, c]) => grd.addColorStop(a, c)); g.fillStyle = grd; g.fillRect(0, 0, w, w); };
    if (kind === 'tinto') {
      rg([[0, '#160903'], [.7, '#2a1408'], [.88, '#6b3a17'], [1, '#9a6230']]);
      g.globalAlpha = .25; g.fillStyle = '#d4a06a';
      for (let i = 0; i < 90; i++) { const a = Math.random() * 6.3, d = r * (.8 + Math.random() * .17); g.beginPath(); g.arc(r + Math.cos(a) * d, r + Math.sin(a) * d, 3 + Math.random() * 9, 0, 7); g.fill(); }
      g.globalAlpha = 1;
      return;
    }
    if (kind === 'chocolate') {
      rg([[0, '#3a1408'], [.75, '#2a0d05'], [.95, '#5a2412'], [1, '#6b2e17']]);
      g.fillStyle = '#fbf2e4';
      ([[.4, .42, 0], [.58, .38, .5], [.5, .56, .2], [.66, .55, -.3], [.36, .6, .8]] as const).forEach(([x, y, rot]) => {
        g.save(); g.translate(x * w, y * w); g.rotate(rot); g.beginPath(); g.roundRect(-46, -46, 92, 92, 26); g.fill();
        g.fillStyle = 'rgba(160,110,70,.25)'; g.fillRect(-46, 18, 92, 28); g.fillStyle = '#fbf2e4'; g.restore();
      });
      return;
    }
    const base: [number, string][] = kind === 'moca' ? [[0, '#a8683a'], [.7, '#8c4e22'], [.92, '#6b3612'], [1, '#4a220c']]
      : kind === 'latte' ? [[0, '#e6c9a0'], [.6, '#d2a877'], [.9, '#a8723f'], [1, '#7a4a20']]
      : [[0, '#c4874f'], [.68, '#a8662f'], [.9, '#7c431b'], [1, '#5a2e12']];
    rg(base);
    g.fillStyle = '#f7ead4';
    g.save(); g.translate(r, r + 30);
    if (kind === 'latte') { // roseta
      for (let i = 0; i < 7; i++) { const y = -170 + i * 50, s = 1 - i * .1; g.beginPath(); g.ellipse(0, y, 170 * s, 46 * s, 0, 0, Math.PI); g.fill(); }
      g.strokeStyle = '#d2a877'; g.lineWidth = 12; g.beginPath(); g.moveTo(0, -200); g.lineTo(0, 200); g.stroke();
    } else if (kind === 'moca') { // hilo de chocolate
      g.beginPath(); g.arc(0, -30, 220, 0, 7); g.fill();
      g.strokeStyle = '#4a1f0a'; g.lineWidth = 16; g.lineCap = 'round';
      for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(-230, i * 60 - 30); for (let x = -230; x <= 230; x += 20) g.lineTo(x, i * 60 - 30 + Math.sin(x * .05 + i) * 14); g.stroke(); }
      g.fillStyle = 'rgba(80,35,12,.35)'; for (let i = 0; i < 400; i++) { g.beginPath(); g.arc((Math.random() - .5) * 460, (Math.random() - .5) * 460 - 30, 2 + Math.random() * 3, 0, 7); g.fill(); }
    } else { // corazón
      g.scale(1.3, 1.3); g.beginPath(); g.moveTo(0, 150);
      g.bezierCurveTo(-210, 30, -170, -150, -60, -130); g.bezierCurveTo(-20, -122, 0, -90, 0, -60);
      g.bezierCurveTo(0, -90, 20, -122, 60, -130); g.bezierCurveTo(170, -150, 210, 30, 0, 150); g.fill();
      g.strokeStyle = '#c4874f'; g.lineWidth = 9;
      for (let i = 1; i < 4; i++) { g.beginPath(); g.ellipse(0, -10 + i * 22, 150 - i * 34, 40 - i * 6, 0, Math.PI * .1, Math.PI * .9); g.stroke(); }
    }
    g.restore();
  });
}
export const SURF = { tinto: surfaceTex('tinto'), cap: surfaceTex('cap'), latte: surfaceTex('latte'), moca: surfaceTex('moca'), chocolate: surfaceTex('chocolate') };

export const shadowTex = canvasTex(256, 256, (g, w) => {
  const grd = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  grd.addColorStop(0, 'rgba(31,22,16,.6)'); grd.addColorStop(.5, 'rgba(31,22,16,.2)'); grd.addColorStop(1, 'rgba(31,22,16,0)');
  g.fillStyle = grd; g.fillRect(0, 0, w, w);
});

const ceramicBump = canvasTex(512, 512, (g, w) => {
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, w);
  for (let i = 0; i < 9000; i++) { const v = 110 + Math.random() * 40; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * w, Math.random() * w, 1.5, 1.5); }
});
ceramicBump.colorSpace = THREE.NoColorSpace; ceramicBump.wrapS = ceramicBump.wrapT = THREE.RepeatWrapping; ceramicBump.repeat.set(4, 2);

export const ceramic = new THREE.MeshPhysicalMaterial({ color: 0xf8f1e6, roughness: .28, clearcoat: 1, clearcoatRoughness: .06, sheen: .35, sheenColor: new THREE.Color(0xfff3e0), bumpMap: ceramicBump, bumpScale: .0025, side: THREE.DoubleSide });
export const coffeeLiquid = new THREE.MeshPhysicalMaterial({ color: 0x4a2109, roughness: .06, clearcoat: 1, clearcoatRoughness: .02, specularIntensity: 1, sheen: .4, sheenColor: new THREE.Color(0xc98a4b) });
export const lathe = (pts: THREE.Vector2[], mat: THREE.Material) => new THREE.Mesh(new THREE.LatheGeometry(pts, 160), mat);

// grano con surco tallado en la geometría
const beanGeo = (() => {
  const g = new THREE.SphereGeometry(1, 48, 32);
  const p = g.attributes.position, col: number[] = [], c1 = new THREE.Color('#5b3014'), c2 = new THREE.Color('#1a0b03'), tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i); let z = p.getZ(i);
    let groove = 0;
    if (z > 0) { const d = y - .12 * Math.sin(x * 3.2); groove = Math.exp(-(d * d) / .006) * z; z -= .42 * groove; }
    p.setXYZ(i, x * .22, y * .155, z * .135);
    tmp.copy(c1).lerp(c2, Math.min(1, groove * 1.6)); col.push(tmp.r, tmp.g, tmp.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
})();
const beanMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .36, clearcoat: .8, clearcoatRoughness: .3 });
export const makeBean = () => new THREE.Mesh(beanGeo, beanMat);

function liquidDisc(radius: number, tex: THREE.Texture) {
  const pivot = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 96), new THREE.MeshPhysicalMaterial({ map: tex, roughness: .08, clearcoat: 1, clearcoatRoughness: .03 }));
  disc.rotation.x = -Math.PI / 2; pivot.add(disc);
  return { pivot, disc };
}

/** Un recipiente: grupo raíz con `userData.spin` (el giro) y, si lleva líquido, los datos del nivel. */
export type Vessel = THREE.Group;

// ---------- taza grande (mug) ----------
export function makeMug(surface: THREE.Texture = SURF.tinto): Vessel {
  const root = new THREE.Group(), spin = new THREE.Group(); root.add(spin);
  const outer = [V2(0, 0), V2(.84, 0), V2(.95, .025), V2(.995, .11), V2(1.005, .3), V2(1.0, 2.18), V2(.996, 2.25), V2(.978, 2.29), V2(.95, 2.3), V2(.925, 2.275), V2(.915, 2.2), V2(.915, .34), V2(.86, .24), V2(0, .22)];
  spin.add(lathe(outer, ceramic));
  const hc = new THREE.CatmullRomCurve3([V3(.88, 1.9, 0), V3(1.28, 1.95, 0), V3(1.6, 1.68, 0), V3(1.66, 1.18, 0), V3(1.46, .7, 0), V3(.9, .56, 0)]);
  const hg = new THREE.TubeGeometry(hc, 90, .14, 28, false); hg.scale(1, 1, .78);
  spin.add(new THREE.Mesh(hg, ceramic));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.012, 1.012, 1.2, 160, 1, true),
    new THREE.MeshPhysicalMaterial({ map: logoBand(2 * Math.PI * 1.012, 1.2, 420, { logoY: .52, logoH: .62 }), transparent: true, roughness: .28, clearcoat: 1, depthWrite: false }));
  band.position.y = 1.22; band.rotation.y = Math.PI; band.renderOrder = 2; spin.add(band);
  const { pivot, disc } = liquidDisc(1, surface); root.add(pivot);
  root.userData = { isCup: true, spin, pivot, disc, rAt: () => .912, yMin: .36, yMax: 2.05, rimY: 2.29, rimR: .96, baseR: 1.05 };
  return root;
}

// ---------- capuchino con plato ----------
const cappInner = [[.3, .7], [.6, .85], [.92, .98], [1.22, 1.07], [1.33, 1.095]];
export function makeCappuccino(surface: THREE.Texture = SURF.cap): Vessel {
  const root = new THREE.Group(), spin = new THREE.Group(); root.add(spin);
  const saucer = [V2(0, 0), V2(.9, 0), V2(1.45, .05), V2(1.78, .16), V2(1.86, .215), V2(1.82, .235), V2(1.5, .16), V2(1.0, .11), V2(.74, .14), V2(0, .14)];
  spin.add(lathe(saucer, ceramic));
  const cup = new THREE.Group(); cup.position.y = .12; spin.add(cup);
  const body = [V2(0, 0), V2(.6, 0), V2(.68, .04), V2(.74, .18), V2(.86, .45), V2(.99, .78), V2(1.09, 1.06), V2(1.14, 1.27), V2(1.145, 1.33), V2(1.12, 1.355), V2(1.095, 1.33), V2(1.07, 1.22), V2(.98, .92), V2(.85, .6), V2(.7, .3), V2(0, .26)];
  cup.add(lathe(body, ceramic));
  const hc = new THREE.CatmullRomCurve3([V3(1.02, 1.12, 0), V3(1.36, 1.16, 0), V3(1.52, .95, 0), V3(1.42, .66, 0), V3(.92, .55, 0)]);
  const hg = new THREE.TubeGeometry(hc, 70, .09, 24, false); hg.scale(1, 1, .75);
  cup.add(new THREE.Mesh(hg, ceramic));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.108, .926, .5, 160, 1, true),
    new THREE.MeshPhysicalMaterial({ map: logoBand(2 * Math.PI * 1.017, .5, 300, { logoY: .5, logoH: .84 }), transparent: true, roughness: .28, clearcoat: 1, depthWrite: false }));
  band.position.y = .84; band.rotation.y = Math.PI; band.renderOrder = 2; cup.add(band);
  const rAt = (y: number) => { // radio interior según la altura del líquido
    for (let i = 1; i < cappInner.length; i++) if (y <= cappInner[i][0]) { const [y0, r0] = cappInner[i - 1], [y1, r1] = cappInner[i]; return r0 + (r1 - r0) * clamp((y - y0) / (y1 - y0), 0, 1); }
    return 1.09;
  };
  const { pivot, disc } = liquidDisc(1, surface); root.add(pivot);
  root.userData = { isCup: true, spin, pivot, disc, rAt: (y: number) => rAt(y - .12), yMin: .44, yMax: 1.3, rimY: 1.46, rimR: 1.12, baseR: 1.9 };
  return root;
}

// ---------- vasos de vidrio (latte en capas, aromática, jugo) ----------
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .03, clearcoat: 1, clearcoatRoughness: .02, transparent: true, opacity: .1, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.3 });
export const sliceTex = (peel: string, pulp: string) => canvasTex(256, 256, (g, w) => {
  const r = w / 2;
  g.fillStyle = peel; g.beginPath(); g.arc(r, r, r, 0, 7); g.fill();
  g.fillStyle = '#fff6e0'; g.beginPath(); g.arc(r, r, r * .86, 0, 7); g.fill();
  g.fillStyle = pulp;
  for (let k = 0; k < 10; k++) { const a0 = k / 10 * Math.PI * 2; g.beginPath(); g.moveTo(r, r); g.arc(r, r, r * .8, a0 + .05, a0 + Math.PI * 2 / 10 - .05); g.closePath(); g.fill(); }
  g.fillStyle = '#fff6e0'; g.beginPath(); g.arc(r, r, r * .1, 0, 7); g.fill();
});
interface GlassOptions { layers?: [number, number, string, string][]; topColor?: string; gloss?: boolean; straw?: string; slice?: [string, string]; ice?: boolean }
export function makeGlass(o: GlassOptions = {}): Vessel {
  const root = new THREE.Group(), spin = new THREE.Group(); root.add(spin);
  const prof = [V2(0, 0), V2(.76, 0), V2(.81, .05), V2(.83, .3), V2(.96, 2.6), V2(.985, 2.66), V2(.95, 2.67), V2(.92, 2.6), V2(.79, .34), V2(0, .32)];
  const glass = lathe(prof, glassMat); glass.renderOrder = 3; spin.add(glass);
  const rIn = (y: number) => .79 + (.92 - .79) * (y - .34) / (2.6 - .34) - .012;
  const layer = (y0: number, y1: number, c0: string, c1: string) => {
    const geo = new THREE.CylinderGeometry(rIn(y1), rIn(y0), y1 - y0, 96, 10, false);
    const pos = geo.attributes.position, cols: number[] = [], ca = new THREE.Color(c0), cb = new THREE.Color(c1), tmp = new THREE.Color();
    for (let k = 0; k < pos.count; k++) { const t = (pos.getY(k) + (y1 - y0) / 2) / (y1 - y0); tmp.copy(ca).lerp(cb, t); cols.push(tmp.r, tmp.g, tmp.b); }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: o.gloss ? .15 : .4, clearcoat: o.gloss ? 1 : .3 }));
    m.position.y = (y0 + y1) / 2; spin.add(m);
  };
  const layers = o.layers || [[.34, 1.2, '#efe2cb', '#e2c9a2'], [1.2, 1.9, '#c08a57', '#6e3a17'], [1.9, 2.32, '#efe0c6', '#fbf4e8']];
  layers.forEach(l => layer(...l));
  const topY = layers[layers.length - 1][1];
  const top = new THREE.Mesh(new THREE.CircleGeometry(rIn(topY), 96), new THREE.MeshPhysicalMaterial(o.topColor ? { color: o.topColor, roughness: .12, clearcoat: 1 } : { map: SURF.latte, roughness: .5, clearcoat: .3 }));
  // un pelo por encima de la tapa de la última capa: si están a la misma altura parpadean al girar
  top.rotation.x = -Math.PI / 2; top.position.y = topY + .006; spin.add(top);
  if (o.straw) {
    const sc = new THREE.CatmullRomCurve3([V3(.2, .6, .15), V3(.3, 2.5, .15), V3(.36, 3.2, .15), V3(.5, 3.42, .15), V3(.8, 3.48, .15)]);
    spin.add(new THREE.Mesh(new THREE.TubeGeometry(sc, 60, .065, 16, false), new THREE.MeshPhysicalMaterial({ color: o.straw, roughness: .35, clearcoat: .6 })));
  }
  if (o.slice) {
    const face = sliceTex(...o.slice);
    const sl = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, .07, 48), [
      new THREE.MeshPhysicalMaterial({ color: o.slice[0], roughness: .5 }),
      new THREE.MeshPhysicalMaterial({ map: face, roughness: .35, clearcoat: .5 }),
      new THREE.MeshPhysicalMaterial({ map: face, roughness: .35 })
    ]);
    sl.rotation.set(Math.PI / 2, 0, .25); sl.position.set(-.62, 2.55, .55); spin.add(sl);
  }
  if (o.ice) ([[-.32, .12, .2], [.28, -.05, -.25], [.05, .02, .32]] as const).forEach(([x, dy, z], i) => {
    const cube = makeIceCube(); cube.scale.setScalar(.85); cube.position.set(x, topY + dy, z); cube.rotation.set(i * .7, i * 1.1, i * .4); spin.add(cube);
  });
  const band = new THREE.Mesh(new THREE.CylinderGeometry(rIn(1.85) + .03, rIn(1.05) + .03, .8, 160, 1, true),
    new THREE.MeshPhysicalMaterial({ map: logoBand(2 * Math.PI * .9, .8, 300, { logoY: .5, logoH: .78 }), transparent: true, roughness: .3, clearcoat: 1, depthWrite: false }));
  band.position.y = 1.45; band.rotation.y = Math.PI; band.renderOrder = 4; spin.add(band);
  root.userData = { isCup: true, spin };
  return root;
}

// ---------- lo que flota alrededor de cada bebida ----------
const iceMat = new THREE.MeshPhysicalMaterial({ color: 0xeef8ff, roughness: .06, clearcoat: 1, clearcoatRoughness: .05, transparent: true, opacity: .6, envMapIntensity: 1.6, depthWrite: false });
const chocoMat = new THREE.MeshPhysicalMaterial({ color: 0x3a1608, roughness: .32, clearcoat: .6, clearcoatRoughness: .2 });
const mallowMat = new THREE.MeshPhysicalMaterial({ color: 0xfbf3e6, roughness: .75, sheen: .5, sheenColor: new THREE.Color(0xffffff) });
const sliceFaces: Record<string, THREE.Texture> = {};
export function makeCitrusSlice(peel: string, pulp: string) {
  const key = peel + pulp;
  sliceFaces[key] ??= sliceTex(peel, pulp);
  const face = new THREE.MeshPhysicalMaterial({ map: sliceFaces[key], roughness: .3, clearcoat: .6 });
  return new THREE.Mesh(new THREE.CylinderGeometry(.34, .34, .07, 40), [new THREE.MeshPhysicalMaterial({ color: peel, roughness: .5 }), face, face]);
}
export const makeIceCube = () => new THREE.Mesh(new RoundedBoxGeometry(.4, .4, .4, 3, .07), iceMat);
export const makeChocoChunk = () => new THREE.Mesh(new RoundedBoxGeometry(.46, .18, .34, 3, .04), chocoMat);
export const makeMarshmallow = () => new THREE.Mesh(new THREE.CylinderGeometry(.17, .17, .26, 28), mallowMat);

/** Ubica la superficie del líquido; se queda horizontal aunque el recipiente se incline. */
export function setLevel(cup: Vessel, level: number, tilt = 0) {
  const u = cup.userData;
  const y = u.yMin + (u.yMax - u.yMin) * level;
  u.pivot.position.y = y;
  u.pivot.rotation.z = -tilt;
  const r = u.rAt(y);
  u.disc.scale.set(Math.min(r / Math.max(.45, Math.cos(tilt)), r * 1.5), r, 1);
  u.disc.visible = level > .02 && Math.abs(tilt) < 1.05; // muy volteada, la superficie quedaría fuera
}

/** Chorro decorativo: tubo afinado con grosor irregular, que se dibuja con setDrawRange. */
export function makeSplash(points: THREE.Vector3[], radius: number, segs: number) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', .5);
  const radial = 22;
  const geo = new THREE.TubeGeometry(curve, segs, radius, radial, false);
  const pos = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, c = curve.getPointAt(t);
    const k = (Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.08)), .6) * (1 - t * .45) + .03) * (1 + .22 * Math.sin(t * 31) + .12 * Math.sin(t * 77));
    for (let j = 0; j <= radial; j++) { const idx = i * (radial + 1) + j; v.fromBufferAttribute(pos, idx).sub(c).multiplyScalar(k).add(c); pos.setXYZ(idx, v.x, v.y, v.z); }
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, coffeeLiquid);
  mesh.userData = { total: geo.index!.count, step: radial * 6, curve };
  return mesh;
}

export interface Stage { r: THREE.WebGLRenderer; scene: THREE.Scene }
/** `antialias` se puede forzar (las imágenes renderizadas una sola vez lo usan siempre). */
export function setupRenderer(container: HTMLElement, opts: { antialias?: boolean } = {}): Stage {
  const r = new THREE.WebGLRenderer({ antialias: opts.antialias ?? renderQuality.antialias, alpha: true, powerPreference: 'high-performance' });
  r.setPixelRatio(isSoftwareGL(r.getContext()) ? 1 : renderQuality.pixelRatio);
  // En producción no se consulta el resultado de cada shader: esa consulta es síncrona y deja el hilo
  // principal esperando a que termine de compilar (segundos en equipos sin GPU). En desarrollo sí, para ver errores.
  r.debug.checkShaderErrors = !import.meta.env.PROD;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
  container.appendChild(r.domElement);
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(r);
  scene.environment = pm.fromScene(new RoomEnvironment(r), .04).texture;
  const key = new THREE.DirectionalLight(0xfff1dc, 2.1); key.position.set(-5, 8, 7);
  const rim = new THREE.DirectionalLight(0xffc56b, 1.5); rim.position.set(6, 3, -4);
  scene.add(key, rim, new THREE.AmbientLight(0xfff4e6, .35));
  return { r, scene };
}

export function disposeStage(s: Stage) {
  s.r.setAnimationLoop(null);
  s.r.dispose();
  s.r.forceContextLoss();
  s.r.domElement.remove();
}

/**
 * Renderiza solo mientras el elemento está en pantalla.
 * Con `warm`, primero compila los shaders de la escena en paralelo (compileAsync): compilar los materiales
 * físicos de golpe en el primer cuadro bloquea la página varios cientos de milisegundos en un celular.
 */
export function whenVisible(el: Element, loop: () => void, renderer: THREE.WebGLRenderer, warm?: { scene: THREE.Scene; camera: THREE.Camera }) {
  // mismo cuadro; menos por segundo solo si el equipo no da abasto (y bajo demanda si no hay GPU)
  const paced = budgeted(loop, { onDemand: isSoftwareGL(renderer.getContext()) });
  const io = new IntersectionObserver(([e]) => renderer.setAnimationLoop(e.isIntersecting ? paced : null), { rootMargin: '120px' });
  let stopped = false;
  const start = () => { if (!stopped) io.observe(el); };
  if (warm) renderer.compileAsync(warm.scene, warm.camera).then(start, start);
  else start();
  return () => { stopped = true; io.disconnect(); };
}
