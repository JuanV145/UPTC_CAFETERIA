// Preloader: carrusel rápido de productos; se detiene en el mocaccino, la imagen se vuelve una taza 3D
// en el mismo lugar, se levanta y se voltea: el café cae con gravedad e inunda la pantalla.
import * as THREE from 'three';
import gsap from 'gsap';
import { kindNames, type ProductKind } from '../data/products';
import { SURF, UP, V3, ZERO, coffeeLiquid, disposeStage, makeMug, setLevel, setupRenderer, shadowTex } from './kit';
import { SHOT_CAMERA, type Shots } from './vessels';
import { budgeted } from '../perf/frameBudget';

const ORDER: ProductKind[] = ['tinto', 'jugo', 'cap', 'limonada', 'latte', 'chocolate', 'moca'];

export function runLoader(root: HTMLElement, shots: Shots, onDone: () => void) {
  const q = <T extends Element = HTMLElement>(s: string) => root.querySelector(s) as T;
  const track = q('.loader__track'), nameEl = q('[data-loader-name]'), counter = q('[data-count]');
  const reps = 5, items: HTMLElement[] = [];
  for (let r = 0; r < reps; r++) ORDER.forEach(k => {
    const d = document.createElement('div'); d.className = 'loader__item'; d.dataset.k = k;
    const im = new Image(); im.src = shots[k]; im.alt = ''; d.appendChild(im);
    track.appendChild(d); items.push(d);
  });
  const target = items[(reps - 1) * ORDER.length + ORDER.indexOf('moca')];
  const mid = (el: HTMLElement) => el.offsetLeft + el.offsetWidth / 2;
  // las posiciones dentro de la cinta no cambian: se leen una vez (leerlas en cada cuadro, después de
  // escribir estilos, obliga al navegador a recalcular el layout 60 veces por segundo)
  const mids = items.map(mid);
  // la taza 3D del final se prepara desde ya (compila sus shaders mientras gira el carrusel)
  const pour = preparePour(q('.loader__stage'));
  const st = { x: innerWidth, p: 0 };
  let lastK = '';
  const reel = () => {
    gsap.set(track, { x: st.x });
    const c0 = innerWidth / 2; let best: HTMLElement | null = null, bd = 1e9;
    items.forEach((it, i) => {
      const c = st.x + mids[i], d = Math.abs(c - c0), k = Math.max(0, 1 - d / (innerWidth * .42));
      gsap.set(it, { scale: .5 + k * .5, rotate: (c - c0) * .025, opacity: .2 + k * .8 });
      if (d < bd) { bd = d; best = it; }
    });
    const bk = (best as HTMLElement | null)?.dataset.k;
    if (bk && bk !== lastK) { lastK = bk; nameEl.textContent = kindNames[bk as ProductKind]; }
  };
  const L = { lift: 0, tilt: 0, x: 0, wob: 0 };
  let stop3D = () => {};
  gsap.set(q('.spill'), { y: 0, yPercent: 100 });
  reel();
  const tl = gsap.timeline()
    .to(st, { x: innerWidth / 2 - mid(target), duration: 2.6, ease: 'power4.inOut', onUpdate: reel }, 0)
    .to(st, { p: 100, duration: 2.6, ease: 'power2.inOut', onUpdate: () => { counter.textContent = String(Math.round(st.p)); gsap.set(q('.loader__bar span'), { scaleX: st.p / 100 }); } }, 0)
    .to(items.filter(i => i !== target), { opacity: 0, scale: .3, duration: .45, ease: 'power2.in' })
    .to(root.querySelectorAll('.loader__row, .loader__top, .loader__name, .loader__bar'), { opacity: 0, duration: .4 }, '<')
    .add(() => { stop3D = pour.start(target, L); })
    .to(L, { lift: 1.1, duration: .85, ease: 'power2.out' }, '+=.05')
    .to(L, { tilt: -2.2, x: -.35, duration: 1.15, ease: 'power2.inOut' }, '-=.15')
    .to(L, { wob: 1, duration: .3 }, '-=.3')
    .to(q('.spill'), { yPercent: 0, duration: 1.25, ease: 'power2.inOut' }, '+=.35')
    .add(() => stop3D())
    .add(onDone);
  return () => { tl.kill(); stop3D(); pour.dispose(); };
}

type PourState = { lift: number; tilt: number; x: number; wob: number };

/** Arma la escena del vertido sin dibujarla todavía; start() la pone en el lugar de la imagen y la anima. */
function preparePour(container: HTMLElement) {
  const LS = setupRenderer(container);
  LS.r.setSize(innerWidth, innerHeight, false);
  const cam = new THREE.PerspectiveCamera(SHOT_CAMERA.fov, 1, .1, 80);
  cam.position.set(...SHOT_CAMERA.position); cam.lookAt(...SHOT_CAMERA.target);
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.4), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: .7 }));
  sh.rotation.x = -Math.PI / 2; LS.scene.add(sh);
  const mug = makeMug(SURF.moca); mug.userData.spin.rotation.y = SHOT_CAMERA.spin;
  const piv = new THREE.Group(); piv.position.y = 1.15; mug.position.y = -1.15; piv.add(mug); LS.scene.add(piv);
  let level = .93; setLevel(mug, level);
  const N = 500, mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 10), coffeeLiquid, N);
  mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); LS.scene.add(mesh);
  const ds = Array.from({ length: N }, () => ({ on: false, p: V3(0, 0, 0), v: V3(0, 0, 0), r: .05 }));
  for (let i = 0; i < N; i++) mesh.setMatrixAt(i, ZERO);
  let di = 0, emit = 0;
  const clk = new THREE.Clock(), m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = new THREE.Vector3(), d3 = new THREE.Vector3();
  let L: PourState = { lift: 0, tilt: 0, x: 0, wob: 0 };
  LS.r.compileAsync(LS.scene, cam).catch(() => undefined);
  const frame = () => {
    const dt = Math.min(clk.getDelta(), 1 / 30) * gsap.globalTimeline.timeScale(), t = clk.elapsedTime;
    const tilt = L.tilt + Math.sin(t * 10) * .04 * L.wob;
    piv.position.set(L.x, 1.15 + L.lift, 0); piv.rotation.z = tilt;
    sh.material.opacity = Math.max(0, .7 - L.lift * .4);
    if (tilt < -.55 && level > 0) {
      emit += 360 * dt;
      while (emit >= 1 && level > 0) {
        emit -= 1; level -= .0028;
        const d = ds[di]; di = (di + 1) % N;
        d.on = true; d.r = .065 + Math.random() * .05;
        d.p.copy(mug.localToWorld(V3(mug.userData.rimR, mug.userData.rimY, (Math.random() - .5) * .25)));
        d.v.set(1.1 + Math.random() * .5 + (-tilt - .55) * .4, .25 + Math.random() * .3, (Math.random() - .5) * .35);
      }
    }
    setLevel(mug, Math.max(0, level), tilt);
    for (let i = 0; i < N; i++) {
      const d = ds[i]; if (!d.on) continue;
      d.v.y -= 16 * dt; d.p.addScaledVector(d.v, dt);
      if (d.p.y < -30) { d.on = false; mesh.setMatrixAt(i, ZERO); continue; }
      q4.setFromUnitVectors(UP, d3.copy(d.v).normalize());
      s3.set(d.r, d.r * (1 + Math.min(d.v.length() * .16, 3)), d.r);
      m4.compose(d.p, q4, s3); mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    LS.r.render(LS.scene, cam);
  };
  let stopped = false;
  const dispose = () => { if (stopped) return; stopped = true; disposeStage(LS); };
  return {
    start(target: HTMLElement, state: PourState) {
      L = state;
      const r = target.getBoundingClientRect();
      cam.setViewOffset(r.width, r.height, -r.left, -r.top, innerWidth, innerHeight); // mismo encuadre que la imagen
      clk.getDelta(); // el reloj arranca ahora, no cuando se armó la escena
      frame();
      gsap.set(target, { opacity: 0 }); // la imagen se reemplaza por la taza 3D, ya dibujada en el mismo lugar
      LS.r.setAnimationLoop(budgeted(frame));
      return dispose;
    },
    dispose
  };
}
