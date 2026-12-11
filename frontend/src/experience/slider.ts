// Escena 3D del menú: el producto actual gira con el mouse y, al cambiar, sale girando y entra el siguiente.
import * as THREE from 'three';
import gsap from 'gsap';
import type { Deco, ProductKind } from '../data/products';
import { disposeStage, makeBean, makeChocoChunk, makeCitrusSlice, makeIceCube, makeMarshmallow, setupRenderer, shadowTex, whenVisible } from './kit';
import type { Vessels } from './vessels';

export interface SliderOptions {
  section: HTMLElement;
  stage: HTMLElement;
  hit: HTMLElement;
  vessels: Vessels;
  initial: ProductKind;
  initialDeco: Deco;
  /** arrastre largo sobre el producto: 1 = siguiente, -1 = anterior */
  onSwipe: (dir: 1 | -1) => void;
}

export interface SliderScene {
  transition: (kind: ProductKind, deco: Deco, dir: number) => void;
  dispose: () => void;
}

export function createSliderScene(o: SliderOptions): SliderScene {
  const S = setupRenderer(o.stage);
  const cam = new THREE.PerspectiveCamera(30, 1, .1, 100);
  cam.position.set(0, 3.3, 9.6); cam.lookAt(0, .65, 0);
  const holder = new THREE.Group(); S.scene.add(holder);
  Object.values(o.vessels).forEach(v => { v.visible = false; holder.add(v); });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: .8 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = .003; S.scene.add(shadow);
  // lo que flota alrededor cambia con la bebida: granos, cacao y malvaviscos, naranja, limón con hielo
  const makers: Record<Deco, (i: number) => THREE.Object3D> = {
    beans: () => makeBean(),
    cocoa: i => (i % 2 ? makeMarshmallow() : makeChocoChunk()),
    citrus: () => makeCitrusSlice('#f08a1c', '#ffb64a'),
    lemon: i => (i % 2 ? makeIceCube() : makeCitrusSlice('#6fae2e', '#d9ee86'))
  };
  const decoSets = {} as Record<Deco, THREE.Object3D[]>;
  (Object.keys(makers) as Deco[]).forEach(d => {
    decoSets[d] = Array.from({ length: 9 }, (_, i) => {
      const b = makers[d](i); b.scale.setScalar(.85 + (i % 3) * .25);
      b.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      b.userData = { a: i / 9 * Math.PI * 2, r: 2.6 + (i % 3) * .35, y: .3 + (i % 4) * .7, ph: i };
      b.visible = false; S.scene.add(b); return b;
    });
  });
  let deco: Deco = o.initialDeco;
  const showDeco = (d: Deco) => { (Object.keys(decoSets) as Deco[]).forEach(k => decoSets[k].forEach(b => { b.visible = k === d; })); deco = d; };
  showDeco(deco);
  const spin = { y: -.4, x: 0, drag: 0, vel: 0, hop: 0, lean: 0, orbit: 1 };
  let baseX = 0;
  let vessel = o.vessels[o.initial];
  const show = (k: ProductKind) => { Object.values(o.vessels).forEach(v => { v.visible = false; }); vessel = o.vessels[k]; vessel.visible = true; };
  show(o.initial);

  const resize = () => {
    const w = o.stage.clientWidth, h = o.stage.clientHeight;
    S.r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
    const visW = 2 * cam.position.length() * Math.tan(THREE.MathUtils.degToRad(15)) * cam.aspect;
    const mobile = innerWidth <= 900;
    baseX = mobile ? 0 : .02 * visW; // el producto queda montado sobre el borde de la carta
    const s = mobile ? .82 : 1; holder.scale.setScalar(s); shadow.scale.setScalar(s);
  };
  addEventListener('resize', resize); resize();

  // arrastrar: gira con inercia; un arrastre largo cambia de producto
  const sDrag = { on: false, x: 0, total: 0, id: -1 };
  const onDown = (e: PointerEvent) => { Object.assign(sDrag, { on: true, x: e.clientX, total: 0, id: e.pointerId }); o.hit.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => {
    if (!sDrag.on || e.pointerId !== sDrag.id) return;
    const dx = e.clientX - sDrag.x; sDrag.x = e.clientX; sDrag.total += dx;
    spin.drag += dx * .012; spin.vel = dx * .002;
  };
  const onUp = () => {
    if (!sDrag.on) return; sDrag.on = false;
    if (Math.abs(sDrag.total) > 140) o.onSwipe(sDrag.total < 0 ? 1 : -1);
  };
  o.hit.addEventListener('pointerdown', onDown);
  o.hit.addEventListener('pointermove', onMove);
  o.hit.addEventListener('pointerup', onUp);
  o.hit.addEventListener('pointercancel', onUp);

  const clock = new THREE.Clock(); let orbitA = 0;
  const render = () => {
    const dt = Math.min(clock.getDelta(), 1 / 30), t = clock.elapsedTime;
    if (!sDrag.on) { spin.drag *= .92; spin.drag += spin.vel; spin.vel *= .9; }
    vessel.userData.spin.rotation.y = spin.y + spin.drag + Math.sin(t * .5) * .08;
    holder.position.set(baseX + spin.x, spin.hop + Math.sin(t * 1.1) * .05, 0);
    holder.rotation.z = spin.lean;
    shadow.position.x = baseX + spin.x;
    (shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0, .8 - spin.hop * .4 - Math.abs(spin.x) * .12);
    orbitA += dt * .25 * spin.orbit;
    decoSets[deco].forEach(b => {
      const u = b.userData, a = u.a + orbitA;
      b.position.set(baseX + 1.6 + Math.cos(a) * u.r * .7, u.y + Math.sin(t + u.ph) * .15, Math.sin(a) * u.r * .6 - 1.3);
      b.rotation.x += .01; b.rotation.y += .013;
    });
    S.r.render(S.scene, cam);
  };
  const stopVisible = whenVisible(o.section, render, S.r, { scene: S.scene, camera: cam });

  let cupTl: gsap.core.Timeline | null = null;
  return {
    transition(kind, nextDeco, dir) {
      cupTl?.progress(1);
      const y0 = spin.y;
      cupTl = gsap.timeline()
        .to(spin, { x: -dir * 7, y: y0 + dir * Math.PI, lean: dir * .4, hop: .5, duration: .6, ease: 'power3.in' })
        .add(() => { show(kind); showDeco(nextDeco); spin.x = dir * 7; spin.lean = -dir * .4; })
        .to(spin, { x: 0, y: y0 + dir * Math.PI * 2, lean: 0, duration: 1.1, ease: 'expo.out' })
        .to(spin, { hop: 0, duration: .9, ease: 'bounce.out' }, '<.15');
      gsap.fromTo(spin, { orbit: 10 }, { orbit: 1, duration: 1.8, ease: 'power3.out' });
    },
    dispose() {
      cupTl?.kill();
      stopVisible();
      removeEventListener('resize', resize);
      o.hit.removeEventListener('pointerdown', onDown);
      o.hit.removeEventListener('pointermove', onMove);
      o.hit.removeEventListener('pointerup', onUp);
      o.hit.removeEventListener('pointercancel', onUp);
      disposeStage(S);
    }
  };
}
