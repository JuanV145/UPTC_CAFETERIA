// Escena 3D del hero: dos tazas que se arrastran, se inclinan, se sirven una a otra, se desbordan y se recargan.
import * as THREE from 'three';
import gsap from 'gsap';
import { UP, V3, ZERO, clamp, coffeeLiquid, disposeStage, makeBean, makeCappuccino, makeMug, makeSplash, setLevel, setupRenderer, shadowTex, whenVisible, type Vessel } from './kit';

export interface HeroOptions {
  section: HTMLElement;
  stage: HTMLElement;
  finePointer: boolean;
  /** se llama la primera vez que alguien toca una taza (para ocultar la pista) */
  onFirstInteraction?: () => void;
  /** muestra u oculta la etiqueta del cursor propio sobre las tazas */
  onHoverCup?: (over: boolean) => void;
}

export interface HeroScene {
  intro: { drop: number; splash: number };
  heroScroll: { p: number };
  beans: THREE.Mesh[];
  setLive: (live: boolean) => void;
  dispose: () => void;
}

const DROP_VOL = .0065; // cuánto café lleva cada gota (1 = taza llena)

export function createHeroScene(o: HeroOptions): HeroScene {
  const H = setupRenderer(o.stage);
  const camera = new THREE.PerspectiveCamera(26, 1, .1, 100);
  camera.position.set(0, 3.2, 16.5); camera.lookAt(0, .7, 0);
  const world = new THREE.Group(); H.scene.add(world);

  const mug = makeMug(); mug.position.set(-1.3, 0, 0); mug.userData.spin.rotation.y = -.32;
  const capp = makeCappuccino(); capp.position.set(1.45, 0, .95); capp.userData.spin.rotation.y = .25;
  const cups: Vessel[] = [mug, capp];
  cups.forEach(c => { Object.assign(c.userData, { level: 1, tilt: 0, tiltV: 0, emit: 0, over: 0, refill: 0, rEmit: 0, home: c.position.clone() }); world.add(c); });
  const shadows = cups.map(() => {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    s.rotation.x = -Math.PI / 2; world.add(s); return s;
  });

  const splash = makeSplash([V3(-4.8, .05, -.5), V3(-3.4, 1.15, -1.5), V3(-1.7, .55, -2.1), V3(.2, 1.35, -2.1), V3(2.2, 1.0, -1.7), V3(3.5, 2.4, -1.1), V3(4.0, 3.8, -.5), V3(3.5, 4.8, .1)], .24, 280);
  world.add(splash);

  // gotas alargadas a lo largo del chorro
  const deco: THREE.Mesh[] = [];
  const dropGeo = new THREE.SphereGeometry(1, 20, 14);
  for (let i = 0; i < 12; i++) {
    const curve = splash.userData.curve as THREE.CatmullRomCurve3;
    const t = .08 + Math.random() * .9, p = curve.getPointAt(t), tan = curve.getTangentAt(t);
    const off = V3(Math.random() - .5, Math.random() - .2, Math.random() - .5).normalize().multiplyScalar(.3 + Math.random() * .6);
    const d = new THREE.Mesh(dropGeo, coffeeLiquid);
    const r = .035 + Math.random() * .075;
    d.position.copy(p).add(off);
    d.quaternion.setFromUnitVectors(UP, tan.clone().add(off.clone().multiplyScalar(.6)).normalize());
    d.userData = { s: V3(r, r * (1.4 + Math.random() * 1.6), r), t };
    d.scale.setScalar(0); world.add(d); deco.push(d);
  }

  const beans: THREE.Mesh[] = [];
  ([[-4.8, 3.0, -1.4, 1.1], [4.9, 1.3, -.9, 1.2], [-3.5, .16, 2.4, 1.3], [3.3, .16, 2.6, 1.1], [5.8, 3.7, -2.4, 1], [-6, 1.5, -2.2, 1]] as const)
    .forEach(([x, y, z, s], i) => {
      const b = makeBean(); b.position.set(x, y, z);
      b.userData = { base: V3(x, y, z), s, phase: i * 1.7, floor: y < .3 };
      b.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      if (b.userData.floor) b.rotation.set(-Math.PI / 2 + (Math.random() - .5) * .3, Math.random() * 3, 0);
      b.scale.setScalar(0); world.add(b); beans.push(b);
    });

  // ---------- partículas de café ----------
  const MAXP = 600, MAXPUD = 160;
  const pMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 10), coffeeLiquid, MAXP);
  pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); pMesh.frustumCulled = false; world.add(pMesh);
  const puddleGeo = new THREE.CircleGeometry(1, 40); puddleGeo.rotateX(-Math.PI / 2);
  const puddleMat = new THREE.MeshPhysicalMaterial({ color: 0x6b3412, roughness: .18, envMapIntensity: .35, transparent: true, opacity: .9, clearcoat: 1, clearcoatRoughness: .04, polygonOffset: true, polygonOffsetFactor: -2 });
  const pudMesh = new THREE.InstancedMesh(puddleGeo, puddleMat, MAXPUD);
  pudMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); pudMesh.frustumCulled = false; world.add(pudMesh);
  type Drop = { on: boolean; p: THREE.Vector3; v: THREE.Vector3; r: number; sec: boolean; nc: boolean };
  const parts: Drop[] = Array.from({ length: MAXP }, () => ({ on: false, p: V3(0, 0, 0), v: V3(0, 0, 0), r: .05, sec: false, nc: false }));
  const puds = Array.from({ length: MAXPUD }, () => ({ on: false, x: 0, y: 0, z: 0, r: 0, target: 0, age: 0, sx: 1 }));
  let pIdx = 0, pudIdx = 0;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3();
  for (let i = 0; i < MAXP; i++) pMesh.setMatrixAt(i, ZERO);
  for (let i = 0; i < MAXPUD; i++) pudMesh.setMatrixAt(i, ZERO);

  const spawnDrop = (p: THREE.Vector3, v: THREE.Vector3, r: number, sec = false, nc = false) => {
    const d = parts[pIdx]; pIdx = (pIdx + 1) % MAXP;
    d.on = true; d.p.copy(p); d.v.copy(v); d.r = r; d.sec = sec; d.nc = nc;
  };
  const spawnPuddle = (x: number, z: number, r: number, y = 0) => {
    for (const q of puds) if (q.on && Math.abs(q.y - y) < .05 && Math.hypot(q.x - x, q.z - z) < q.target * .7) { q.target = Math.min(.95, q.target + r * .6); q.age = 0; return; }
    const q = puds[pudIdx]; pudIdx = (pudIdx + 1) % MAXPUD;
    Object.assign(q, { on: true, x, y, z, r: 0, target: r * (3 + Math.random() * 2), age: 0, sx: .8 + Math.random() * .5 });
  };
  // el plato del capuchino recibe lo que cae encima
  const floorAt = (x: number, z: number) => (capp.position.y < .15 && Math.hypot(x - capp.position.x, z - capp.position.z) < 1.75 ? .2 + capp.position.y : 0);

  function pourFrom(cup: Vessel, dt: number) {
    const u = cup.userData, a = Math.abs(u.tilt);
    const thr = .3 + (1 - u.level) * 1.1; // más llena, se riega antes
    if (a > thr && u.level > .01) {
      const flow = Math.min(a - thr, 1.2);
      u.emit += (55 + flow * 190) * dt;
      const side = -Math.sign(u.tilt);
      while (u.emit >= 1 && u.level > .01) {
        u.emit -= 1; u.level -= DROP_VOL;
        const lip = world.worldToLocal(cup.localToWorld(V3(side * u.rimR, u.rimY, (Math.random() - .5) * .22)));
        const v = V3(side * (.45 + flow * .9 + Math.random() * .25), .15 + Math.random() * .25, (Math.random() - .5) * .25);
        if (u.vel) v.add(u.vel);
        spawnDrop(lip, v, .05 + Math.random() * .04);
      }
      u.level = Math.max(0, u.level);
    }
    if (u.over > 0) { // se desborda: el sobrante cae por todo el borde
      const n = Math.min(Math.ceil(u.over), 4); u.over = Math.max(0, u.over - n);
      for (let k = 0; k < n; k++) {
        const ang = Math.random() * Math.PI * 2;
        const lip = world.worldToLocal(cup.localToWorld(V3(Math.cos(ang) * u.rimR * 1.03, u.rimY, Math.sin(ang) * u.rimR * 1.03)));
        spawnDrop(lip, V3(Math.cos(ang) * .45, .05, Math.sin(ang) * .45), .035 + Math.random() * .03, false, true);
      }
    }
    if (u.refill > 0) { // recarga: un chorro cae desde arriba dentro de la taza
      u.refill -= dt; u.rEmit += 120 * dt;
      while (u.rEmit >= 1) {
        u.rEmit -= 1;
        spawnDrop(V3(cup.position.x + (Math.random() - .5) * .1, cup.position.y + u.rimY + 3.4, cup.position.z + (Math.random() - .5) * .1), V3(0, -2.5, 0), .045 + Math.random() * .02);
      }
    }
  }
  const refill = (cup: Vessel) => { const u = cup.userData; u.refill = (1 - u.level) / DROP_VOL / 120 + .35; u.rEmit = 0; };

  function updateParticles(dt: number) {
    for (let i = 0; i < MAXP; i++) {
      const d = parts[i];
      if (!d.on) continue;
      d.v.y -= 15 * dt; d.p.addScaledVector(d.v, dt);
      let caught = false; // ¿cayó dentro de una taza? la llena (y si estaba llena, se desborda)
      if (d.v.y < 0 && !d.sec && !d.nc) for (const c of cups) {
        const u = c.userData; if (Math.abs(u.tilt) > .45) continue;
        const top = c.position.y + u.rimY;
        if (d.p.y < top && d.p.y > top - .5 && Math.abs(d.p.x - c.position.x) < u.rimR * .9) {
          u.level += DROP_VOL;
          if (u.level > 1) { u.over += (u.level - 1) / DROP_VOL; u.level = 1; }
          caught = true; break;
        }
      }
      if (caught) { d.on = false; pMesh.setMatrixAt(i, ZERO); continue; }
      const fy = floorAt(d.p.x, d.p.z);
      if (d.p.y <= fy + d.r * .6) {
        d.on = false; pMesh.setMatrixAt(i, ZERO);
        if (!d.sec) {
          spawnPuddle(d.p.x, d.p.z, d.r, fy);
          if (Math.random() < .35) for (let k = 0; k < 2; k++) spawnDrop(V3(d.p.x, fy + .05, d.p.z), V3((Math.random() - .5) * 1.4, 1 + Math.random() * 1.4, (Math.random() - .5) * 1.4), d.r * .45, true);
        }
        continue;
      }
      _q.setFromUnitVectors(UP, _v.copy(d.v).normalize());
      _s.set(d.r, d.r * (1 + Math.min(d.v.length() * .13, 2.6)), d.r);
      _m.compose(d.p, _q, _s); pMesh.setMatrixAt(i, _m);
    }
    pMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < MAXPUD; i++) {
      const q = puds[i]; if (!q.on) continue;
      q.age += dt;
      q.r += (q.target - q.r) * Math.min(1, dt * 10);
      let k = q.r;
      if (q.age > 4.5) { k = q.r * Math.max(0, 1 - (q.age - 4.5) / 1.6); if (k <= .001) { q.on = false; pudMesh.setMatrixAt(i, ZERO); continue; } }
      _q.identity(); _s.set(k * q.sx, 1, k); _m.compose(_v.set(q.x, q.y + .004 + i * .00002, q.z), _q, _s); pudMesh.setMatrixAt(i, _m);
    }
    pudMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- layout responsive ----------
  const layout = { scale: 1, y: -2.6, x: 0 };
  const resize = () => {
    const w = o.stage.clientWidth, h = o.stage.clientHeight;
    H.r.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const a = w / h;
    if (a < .75) Object.assign(layout, { scale: .8, y: -.95, x: -.12 });
    else if (a < 1.25) Object.assign(layout, { scale: .9, y: -2.1, x: 0 });
    else if (a > 1.95) Object.assign(layout, { scale: .98, y: -1.75, x: 0 });
    else Object.assign(layout, { scale: 1.02, y: -1.85, x: -.3 });
    world.scale.setScalar(layout.scale);
  };
  addEventListener('resize', resize); resize();

  // ---------- arrastrar / inclinar / servir ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), dragPlane = new THREE.Plane(), hit = new THREE.Vector3();
  const drag = { cup: null as Vessel | null, id: -1, off: new THREE.Vector3(), down: 0, sx: 0, sy: 0, lx: 0, hx: 0, moved: 0, hold: false };
  const tap = { t: 0, cup: null as Vessel | null };
  const canvas = H.r.domElement;
  const setNdc = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  };
  const pickCup = (e: PointerEvent | MouseEvent): Vessel | null => {
    setNdc(e);
    const hits = ray.intersectObjects(cups, true);
    if (!hits.length) return null;
    let obj: THREE.Object3D | null = hits[0].object;
    while (obj && !obj.userData.isCup) obj = obj.parent;
    return obj as Vessel | null;
  };
  const planePoint = (e: PointerEvent) => { setNdc(e); return ray.ray.intersectPlane(dragPlane, hit) ? world.worldToLocal(hit.clone()) : null; };
  let interacted = false;

  const onDown = (e: PointerEvent) => {
    const cup = pickCup(e); if (!cup) return;
    e.preventDefault();
    if (e.pointerType !== 'mouse') { // doble toque = recargar
      const now = performance.now();
      if (tap.cup === cup && now - tap.t < 320) { refill(cup); tap.cup = null; return; }
      tap.t = now; tap.cup = cup;
    }
    canvas.setPointerCapture(e.pointerId);
    dragPlane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), cup.getWorldPosition(new THREE.Vector3()).add(V3(0, 1, 0)));
    const p = planePoint(e);
    Object.assign(drag, { cup, id: e.pointerId, down: performance.now(), sx: e.clientX, sy: e.clientY, lx: e.clientX, hx: e.clientX, moved: 0, hold: false });
    drag.off.copy(p || cup.position).sub(cup.position);
    gsap.killTweensOf(cup.position);
    canvas.style.cursor = 'grabbing';
    if (!interacted) { interacted = true; o.onFirstInteraction?.(); }
  };
  const onMove = (e: PointerEvent) => {
    if (drag.cup && e.pointerId === drag.id) {
      drag.lx = e.clientX;
      if (drag.hold) return; // en modo servir, el mouse inclina la taza en vez de moverla
      drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
      const p = planePoint(e); if (!p) return;
      const c = drag.cup;
      c.position.x = clamp(p.x - drag.off.x, -5.2, 5.2);
      c.position.y = clamp(p.y - drag.off.y, 0, 3.6);
      c.position.z = c.userData.home.z;
      const other = cups.find(k => k !== c)!, gap = 2.05; // empuja a la otra taza en vez de atravesarla
      if (Math.abs(c.position.x - other.position.x) < gap) gsap.to(other.position, { x: clamp(c.position.x + (other.position.x >= c.position.x ? gap : -gap), -5.2, 5.2), duration: .35, ease: 'power3.out', overwrite: 'auto' });
      return;
    }
    if (!o.finePointer) return;
    const over = !!pickCup(e);
    canvas.style.cursor = over ? 'grab' : '';
    o.onHoverCup?.(over);
  };
  const onUp = (e: PointerEvent) => {
    if (!drag.cup || e.pointerId !== drag.id) return;
    const c = drag.cup; drag.cup = null; drag.hold = false;
    canvas.style.cursor = '';
    gsap.to(c.position, { y: 0, duration: .9, ease: 'bounce.out' });
  };
  const onDbl = (e: MouseEvent) => { const cup = pickCup(e); if (cup) refill(cup); };
  const onLeave = () => { if (!drag.cup) o.onHoverCup?.(false); };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('dblclick', onDbl);
  canvas.addEventListener('pointerleave', onLeave);

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const onWinMove = (e: PointerEvent) => { pointer.tx = e.clientX / innerWidth - .5; pointer.ty = e.clientY / innerHeight - .5; };
  addEventListener('pointermove', onWinMove);
  const heroScroll = { p: 0 };
  const intro = { drop: 1, splash: 0 };

  const clock = new THREE.Clock();
  let live = false;
  function render() {
    if (!live) return; // no gasta GPU mientras corre el preloader
    const dt = Math.min(clock.getDelta(), 1 / 30), t = clock.elapsedTime;
    if (!drag.cup) { pointer.x += (pointer.tx - pointer.x) * .04; pointer.y += (pointer.ty - pointer.y) * .04; }
    world.position.set(layout.x, layout.y + heroScroll.p * 2 + intro.drop * 7, 0);
    world.rotation.y = pointer.x * .22 + heroScroll.p * .7;
    world.rotation.x = pointer.y * .05 + heroScroll.p * .12;

    // mantener presionado sin mover = servir
    if (drag.cup && !drag.hold && drag.moved < 8 && performance.now() - drag.down > 260) { drag.hold = true; drag.hx = drag.lx; }

    cups.forEach((c, i) => {
      const u = c.userData;
      const dragging = drag.cup === c;
      const vx = (c.position.x - (u.px ?? c.position.x)) / Math.max(dt, 1e-3); u.px = c.position.x;
      u.vel = V3(vx * .25, 0, 0);
      u.vs = (u.vs || 0) + (vx - (u.vs || 0)) * .25;
      let target = 0;
      if (dragging && drag.hold) {
        // se levanta por encima de la otra taza y se inclina hacia ella; mover el mouse la voltea a cualquier lado
        const other = cups.find(k => k !== c)!;
        const toward = other.position.x > c.position.x ? -1 : 1;
        target = clamp(toward * .95 - (drag.lx - drag.hx) * .009, -2.1, 2.1);
        const liftTo = clamp(other.userData.rimY + 1.1, 1.5, 3.4);
        c.position.y += (liftTo - c.position.y) * Math.min(1, dt * 5);
      } else if (dragging) target = clamp(u.vs * .1, -1.15, 1.15);
      u.tiltV += ((target - u.tilt) * 70 - u.tiltV * 10) * dt;
      u.tilt += u.tiltV * dt;
      c.rotation.z = u.tilt;
      if (!dragging && !gsap.isTweening(c.position)) c.position.y = Math.max(0, Math.sin(t * .9 + i * 1.4) * .04);
      u.spin.rotation.y += dragging ? 0 : Math.sin(t * .45 + i) * .0015;
      pourFrom(c, dt);
      setLevel(c, u.level, u.tilt);
      const s = shadows[i], lift = c.position.y;
      s.position.set(c.position.x, .003, c.position.z);
      s.scale.setScalar(u.baseR * 2.2 * (1 + lift * .25));
      (s.material as THREE.MeshBasicMaterial).opacity = clamp(1 - lift * .3, .15, 1);
    });

    splash.geometry.setDrawRange(0, Math.floor(intro.splash * splash.userData.total / splash.userData.step) * splash.userData.step);
    deco.forEach(d => {
      const k = clamp((intro.splash - d.userData.t) * 6, 0, 1);
      d.scale.copy(d.userData.s).multiplyScalar(k * (1 + Math.sin(t * 2 + d.userData.t * 20) * .05));
    });
    beans.forEach(b => {
      const u = b.userData;
      if (u.floor) return;
      b.position.y = u.base.y + Math.sin(t * .8 + u.phase) * .18;
      b.rotation.x += .004; b.rotation.y += .006;
    });
    updateParticles(dt);
    H.r.render(H.scene, camera);
  }
  const stopVisible = whenVisible(o.section, render, H.r, { scene: H.scene, camera });

  return {
    intro, heroScroll, beans,
    setLive: v => { live = v; },
    dispose: () => {
      stopVisible();
      removeEventListener('resize', resize);
      removeEventListener('pointermove', onWinMove);
      disposeStage(H);
    }
  };
}
