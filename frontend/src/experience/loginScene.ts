// Panel izquierdo del acceso: una animación que se repite sola (no se maneja con el mouse ni con flechas).
//   1. Aparece el logo completo de la UPTC y un brillo lo recorre.
//   2. El águila se suelta del logo y sale volando; vuelve desde arriba trayendo un capuchino, lo deja en el
//      centro y se va. Entra "Tu café te espera".
//   3. Cada 3 s la bebida sale hacia la izquierda y entra la siguiente. Giran despacio, solas. Con cada bebida
//      cambian el color del fondo y lo que flota alrededor. Al terminar las siete, vuelve el logo.
// Todos los movimientos son lentos y suaves.
import * as THREE from 'three';
import gsap from 'gsap';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { products, type ProductKind } from '../data/products';
import { canvasTex, clamp, disposeStage, makeBean, makeChocoChunk, makeCitrusSlice, makeIceCube, makeMarshmallow, setupRenderer, shadowTex, whenVisible } from './kit';
import { buildVessels, renderShots } from './vessels';
import { makeEagle } from './eagle';

export interface StoryDom {
  intro: HTMLElement;        // logo completo del centro
  introEagle: HTMLElement;   // el águila del logo (se suelta y sale volando)
  introRest: HTMLElement[];  // el resto del logo y "Cafetería"
  shine: HTMLElement;        // brillo que recorre el logo
  title: HTMLElement;        // "Tu café / te espera"
  label: HTMLElement;        // bloque de la bebida del centro
  labelName: HTMLElement;
  labelPrice: HTMLElement;
  swoosh: SVGPathElement;    // subrayado del precio
  art: HTMLElement;          // panel: recibe los colores de cada bebida (--a-bg, --a-fg, --a-accent)
}

export interface LoginScene {
  /** saltito (al enfocar el correo) */
  nudge: () => void;
  /** gira un poco y suelta vapor (al escribir la contraseña) */
  puff: () => void;
  /** imagen del capuchino para la transición de salida (vacía hasta que se prepara) */
  readonly cupShot: string;
  dispose: () => void;
}

const ORDER: ProductKind[] = ['cap', 'latte', 'moca', 'chocolate', 'jugo', 'limonada', 'tinto'];
const HOT = new Set<ProductKind>(['cap', 'latte', 'moca', 'chocolate', 'tinto']);
const N = ORDER.length;
const HOLD = 3;    // segundos de cada bebida en el centro
const GAP = 2.4;   // cuánto se desplaza la bebida al salir o entrar
const SC = .62;    // tamaño de la bebida en el centro

const steamTex = canvasTex(128, 128, (c, w) => {
  const grd = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  grd.addColorStop(0, 'rgba(255,248,236,1)'); grd.addColorStop(.35, 'rgba(255,248,236,.45)'); grd.addColorStop(1, 'rgba(255,248,236,0)');
  c.fillStyle = grd; c.fillRect(0, 0, w, w);
});

// lo que flota alrededor de cada bebida (y su tamaño relativo)
type Deco = 'granos' | 'leche' | 'azucar' | 'moca' | 'cacao' | 'naranja' | 'limon';
const DECO: Record<ProductKind, Deco> = { tinto: 'granos', cap: 'leche', latte: 'azucar', moca: 'moca', chocolate: 'cacao', jugo: 'naranja', limonada: 'limon' };
const DECO_SIZE: Record<Deco, number> = { granos: 1, leche: .95, azucar: .9, moca: .9, cacao: .8, naranja: .55, limon: .62 };
const sugarMat = new THREE.MeshPhysicalMaterial({ color: 0xfbf6ec, roughness: .9, sheen: .4 });
const milkMat = new THREE.MeshPhysicalMaterial({ color: 0xfff6e6, roughness: .15, clearcoat: 1, clearcoatRoughness: .1 });
const makeSugar = () => new THREE.Mesh(new RoundedBoxGeometry(.3, .3, .3, 2, .04), sugarMat);
const makeMilkDrop = () => new THREE.Mesh(new THREE.SphereGeometry(.13, 24, 16), milkMat);
const MAKERS: Record<Deco, (i: number) => THREE.Object3D> = {
  granos: () => makeBean(),
  leche: i => (i % 2 ? makeBean() : makeMilkDrop()),
  azucar: i => (i % 2 ? makeBean() : makeSugar()),
  moca: i => (i % 2 ? makeBean() : makeChocoChunk()),
  cacao: i => (i % 2 ? makeMarshmallow() : makeChocoChunk()),
  naranja: () => makeCitrusSlice('#f08a1c', '#ffb64a'),
  limon: i => (i % 2 ? makeIceCube() : makeCitrusSlice('#6fae2e', '#d9ee86'))
};

const ESPRESSO = { bg: '#2a1c12', fg: '#F7EFE1', accent: '#F2C230' };
/** colores del panel para una bebida: fondo, texto y acento (oro sobre fondos oscuros, el color del texto sobre los claros) */
function colorsFor(kind: ProductKind) {
  const p = products.find(x => x.kind === kind)!;
  const fgDark = new THREE.Color(p.fg).getHSL({ h: 0, s: 0, l: 0 }).l < .4;
  return { bg: p.bg, fg: p.fg, accent: fgDark ? p.fg : ESPRESSO.accent };
}

const smooth = (x: number) => { const p = clamp(x, 0, 1); return p * p * (3 - 2 * p); };
const easeOut = (p: number) => 1 - (1 - p) ** 3;
const wrapI = (i: number) => ((i % N) + N) % N;

export function createLoginScene(stage: HTMLElement, dom: StoryDom): LoginScene {
  // las bebidas del menú (y la imagen del capuchino, antes de que entren a esta escena)
  const vessels = buildVessels();

  const S = setupRenderer(stage);
  const fogTarget = new THREE.Color(0x241912);
  S.scene.fog = new THREE.Fog(0x241912, 9.8, 14.5);
  const cam = new THREE.PerspectiveCamera(30, 1, .1, 100);
  cam.position.set(0, 5.4, 9.2); cam.lookAt(0, .25, 0); // cámara alta: se ve el interior de cada bebida

  const rig = new THREE.Group(); S.scene.add(rig);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: .6 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = .002; rig.add(shadow);

  const steam = Array.from({ length: 14 }, (_, i) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.userData = { ph: i / 14, x: (Math.random() - .5) * .4, z: (Math.random() - .5) * .3, w: .45 + Math.random() * .4 };
    rig.add(sp); return sp;
  });

  // el águila que trae el café (la misma del logo)
  const eagle = makeEagle(); eagle.root.visible = false; rig.add(eagle.root);

  // decoraciones: un juego por tipo; solo se ve el de la bebida actual
  const decoSets = {} as Record<Deco, THREE.Object3D[]>;
  (Object.keys(MAKERS) as Deco[]).forEach(k => {
    decoSets[k] = Array.from({ length: 12 }, (_, i) => {
      const o = MAKERS[k](i); o.scale.setScalar((.7 + (i % 3) * .18) * DECO_SIZE[k]);
      o.rotation.set(i * 1.7, i * .9, 0);
      o.userData = { a: i / 12 * Math.PI * 2, r: 1.7 + (i % 3) * .3, y: .1 + (i % 4) * .6, ph: i * 1.3, d: (i * 7 % 12) / 12, s: o.scale.x };
      o.visible = false; rig.add(o); return o;
    });
  });
  let deco: Deco = 'leche';

  const items = ORDER.map(k => {
    const v = vessels[k];
    v.userData.base = v.scale.x; v.userData.kind = k;
    v.userData.rim = (v.userData.rimY ?? 2.67) * v.userData.base;
    v.visible = false; rig.add(v); return v;
  });

  // estado que anima la historia (GSAP) y las reacciones al formulario
  const st = { car: 0, carIn: 0, drop: 0, eagle: 0, away: 0, beans: 0, deco: 1 };
  const inter = { hop: 0, turn: 0, puff: 0 };

  const clk = new THREE.Clock();
  const frame = () => {
    const dt = Math.min(clk.getDelta(), 1 / 30), t = clk.elapsedTime;
    inter.puff = Math.max(0, inter.puff - dt * .7);
    rig.position.y = inter.hop * .2;
    (S.scene.fog as THREE.Fog).color.lerp(fogTarget, .04);

    // bebidas: una sola a la vista; la que sale se achica hacia la izquierda y la que entra crece desde la derecha
    const centerI = wrapI(Math.round(st.car)), frac = Math.abs(st.car - Math.round(st.car));
    const lift = st.drop * 6.5; // el águila la trae desde arriba
    items.forEach((v, i) => {
      let d = i - st.car; d = ((d % N) + N * 1.5) % N - N / 2;
      const ad = Math.abs(d);
      v.visible = ad < .999 && st.carIn > .001;
      if (!v.visible) return;
      v.scale.setScalar(Math.max(SC * smooth(1 - ad) * st.carIn * v.userData.base, .001));
      v.position.set(d * GAP, Math.sin(t * .8 + i) * .04 + (i === centerI ? lift : 0), -ad * 1.2);
      v.userData.spin.rotation.y = t * .22 + i * .9 + (i === centerI ? inter.turn : 0); // giro lento y constante
    });
    (shadow.material as THREE.MeshBasicMaterial).opacity = .55 * st.carIn * (1 - clamp(st.drop * 1.5, 0, 1));

    // vapor de las bebidas calientes (se apaga mientras cambian o mientras el águila la trae)
    const center = items[centerI], rimY = center.userData.rim * SC;
    const hot = HOT.has(center.userData.kind as ProductKind) ? 1 : 0;
    const steamOn = hot * clamp(1 - frac * 4, 0, 1) * st.carIn * (1 - clamp(st.drop * 3, 0, 1)) * (.7 + inter.puff * .6);
    steam.forEach(sp => {
      const u = sp.userData, c = (t * (.22 + inter.puff * .4) + u.ph) % 1;
      sp.position.set(u.x + Math.sin(t + u.ph * 9) * .15 * c, rimY - .1 + c * 1.5, u.z + .2);
      sp.scale.setScalar(u.w * (.5 + c * 1.3));
      sp.material.opacity = Math.sin(Math.PI * c) * .28 * steamOn;
    });

    // águila: aletea sobre la taza mientras la trae; después se va hacia arriba a la derecha
    eagle.root.visible = st.eagle > .001;
    if (eagle.root.visible) {
      eagle.update(t, 8.5 + st.away * 3, .8 + st.away * .2);
      eagle.root.scale.setScalar(.85 * st.eagle);
      eagle.root.position.set(st.away * 3.4 + Math.sin(t * 1.6) * .06, lift + rimY + .72 + st.away * 5.2, .25 - st.away * 1.5);
      // inclinada hacia la cámara para que se vean las alas abiertas; al irse gira a la derecha y sube
      eagle.root.rotation.set(.3 - st.away * .7, st.away * 1.1 + Math.sin(t * 1.3) * .08, -st.away * .45);
    }

    // decoración: baja suave hasta su órbita (la primera vez) y gira muy despacio
    (Object.keys(decoSets) as Deco[]).forEach(k => decoSets[k].forEach(o => {
      const u = o.userData, p = clamp(st.beans * 1.5 - u.d * .5, 0, 1);
      o.visible = k === deco && p > 0 && st.deco > .001;
      if (!o.visible) return;
      const ang = u.a + t * .38, yOrbit = u.y + Math.sin(ang) * .35 + Math.sin(t * .8 + u.ph) * .1 + .25;
      o.position.set(Math.cos(ang) * u.r, 5 + (yOrbit - 5) * easeOut(p), Math.sin(ang) * u.r);
      o.scale.setScalar(Math.max(u.s * st.deco, .001));
      o.rotation.x += .008; o.rotation.y += .012;
    }));

    S.r.render(S.scene, cam);
  };

  const resize = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return; // oculto o en medio de un cambio de tamaño
    S.r.setSize(w, h, false); cam.aspect = w / h;
    cam.setViewOffset(w, h, 0, h * .07, w, h); // la bebida un poco más arriba: abajo quedan el título y el nombre
    cam.updateProjectionMatrix();
    rig.scale.setScalar(clamp(cam.aspect / 1.15, .55, 1)); // en paneles angostos todo se achica para no cortarse
    frame();
  };
  const ro = new ResizeObserver(resize); ro.observe(stage);
  resize();
  const stopVisible = whenVisible(stage, frame, S.r);

  // ---------- textos ----------
  const titleLines = dom.title.querySelectorAll('.line__in');
  const nameAndPrice = [dom.labelName, dom.labelPrice];
  const flapImg = dom.introEagle.firstElementChild as HTMLElement;
  const setLabel = (i: number) => {
    const p = products.find(x => x.kind === ORDER[i])!;
    dom.labelName.textContent = p.name; dom.labelPrice.textContent = p.price;
  };
  const drawSwoosh = () => gsap.fromTo(dom.swoosh, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: .8, ease: 'power2.out' });
  const swapLabel = (i: number) => gsap.timeline()
    .to(nameAndPrice, { yPercent: -110, duration: .4, ease: 'power2.in', stagger: .05 })
    .to(dom.swoosh, { strokeDashoffset: -1, duration: .35, ease: 'power2.in' }, 0)
    .add(() => setLabel(i))
    .fromTo(nameAndPrice, { yPercent: 110 }, { yPercent: 0, duration: .8, ease: 'power3.out', stagger: .06 }, '+=.2')
    .add(() => { drawSwoosh(); }, '-=.4');
  const titleIn = () => { gsap.fromTo(titleLines, { yPercent: 140 }, { yPercent: 0, duration: 1.1, ease: 'power3.out', stagger: .1 }); };
  const titleOut = () => { gsap.to(titleLines, { yPercent: -140, duration: .6, ease: 'power2.in', stagger: .06 }); };
  gsap.set(titleLines, { yPercent: 140 }); gsap.set(dom.title, { autoAlpha: 1 });

  // ---------- colores y decoración ----------
  const paint = (c: { bg: string; fg: string; accent: string }, duration = 1.4) => {
    gsap.to(dom.art, { '--a-bg': c.bg, '--a-fg': c.fg, '--a-accent': c.accent, duration, ease: 'power1.inOut' });
    fogTarget.set(c.bg).multiplyScalar(.62);
  };
  const changeDeco = (d: Deco) => {
    if (d === deco) return;
    gsap.timeline()
      .to(st, { deco: 0, duration: .5, ease: 'power2.in' })
      .add(() => { deco = d; })
      .to(st, { deco: 1, duration: .9, ease: 'power2.out' });
  };
  const present = (i: number) => { paint(colorsFor(ORDER[i])); changeDeco(DECO[ORDER[i]]); };

  // ---------- la historia ----------
  let phase: 'intro' | 'show' = 'intro', idx = 0, target = 0;
  let timer: gsap.core.Tween | null = null, introTl: gsap.core.Timeline | null = null;
  const schedule = () => { timer?.kill(); timer = gsap.delayedCall(HOLD, next); };

  function next() {
    if (phase !== 'show') return;
    if (wrapI(idx + 1) === 0) { playIntro(false); return; } // terminaron las siete: vuelve el logo
    idx = wrapI(idx + 1); target += 1;
    gsap.to(st, { car: target, duration: 1.5, ease: 'power2.inOut', overwrite: 'auto' });
    swapLabel(idx);
    const shown = idx;
    gsap.delayedCall(.45, () => present(shown));
    schedule();
  }

  function playIntro(first: boolean) {
    phase = 'intro'; timer?.kill();
    const tl = introTl = gsap.timeline();
    if (first) tl.to({}, { duration: .4 }); // el logo ya está en pantalla desde que cargó la página
    else {
      tl.to(dom.label, { autoAlpha: 0, y: -16, duration: .5, ease: 'power2.in' })
        .to(st, { carIn: 0, duration: .8, ease: 'power2.in' }, 0)
        .add(() => { paint(ESPRESSO, 1); changeDeco('leche'); }, 0)
        .set(dom.introEagle, { x: 0, y: 0, rotation: 0, scale: 1, autoAlpha: 1 })
        .set(dom.introRest, { autoAlpha: 1, y: 0 })
        .fromTo(dom.intro, { autoAlpha: 0, scale: .9, y: 20 }, { autoAlpha: 1, scale: 1, y: 0, duration: 1.1, ease: 'power3.out' }, .6)
        .to({}, { duration: .4 });
    }
    tl.fromTo(dom.shine, { xPercent: -160, opacity: 1 }, { xPercent: 160, duration: 1.3, ease: 'power2.inOut' })
      .set(dom.shine, { opacity: 0 })
      // el águila se suelta del logo y sale volando
      .addLabel('vuela', '+=.3')
      .to(dom.introEagle, { y: -16, scale: 1.06, duration: .45, ease: 'power2.out' }, 'vuela')
      .fromTo(flapImg, { scaleX: 1 }, { scaleX: .78, duration: .14, yoyo: true, repeat: 11, ease: 'sine.inOut' }, 'vuela')
      .to(dom.introEagle, { x: () => dom.art.clientWidth * .35, y: () => -dom.art.clientHeight * .7, rotation: 16, scale: .75, duration: 1.4, ease: 'power2.in' }, 'vuela+=.35')
      .to(dom.introEagle, { autoAlpha: 0, duration: .3 }, 'vuela+=1.45')
      .to(dom.introRest, { autoAlpha: 0, y: 10, duration: .7, ease: 'power2.in', stagger: .08 }, 'vuela+=.7')
      // vuelve desde arriba trayendo el capuchino
      .add(() => { target = Math.ceil(target / N) * N; idx = 0; st.car = target; setLabel(0); }, 'vuela+=1.6')
      .set(st, { carIn: 1, drop: 1, away: 0, eagle: 1 }, 'vuela+=1.6')
      .to(st, { drop: 0, duration: 2.2, ease: 'power3.out' }, 'vuela+=1.6')
      .addLabel('land', 'vuela+=3.5')
      .to(st, { away: 1, duration: 1.6, ease: 'power2.in' }, 'land')
      .to(st, { eagle: 0, duration: .6 }, 'land+=1.1')
      .to(st, { beans: 1, duration: 2.2, ease: 'none' }, 'land-=.4')
      .add(titleIn, 'land+=.2')
      .add(titleOut, 'land+=3')
      .add(() => present(0), 'land+=3.1')
      .fromTo(dom.label, { autoAlpha: 0, y: 20 }, { autoAlpha: 1, y: 0, duration: .8, ease: 'power3.out' }, 'land+=3.4')
      .fromTo(nameAndPrice, { yPercent: 110 }, { yPercent: 0, duration: .8, ease: 'power3.out', stagger: .06 }, '<')
      .add(() => { drawSwoosh(); }, '<.3')
      .add(() => { phase = 'show'; schedule(); });
  }
  playIntro(true);

  // imagen del capuchino para la salida: se renderiza cuando la animación ya arrancó
  let cupShot = '';
  const shotTimer = setTimeout(() => {
    const cap = vessels.cap, parent = cap.parent, spin = cap.userData.spin.rotation.y, scale = cap.scale.x;
    cap.scale.setScalar(cap.userData.base);
    cupShot = renderShots({ cap } as unknown as Parameters<typeof renderShots>[0]).cap;
    parent?.add(cap); cap.userData.spin.rotation.y = spin; cap.scale.setScalar(scale);
  }, 9000);

  return {
    get cupShot() { return cupShot; },
    nudge() { gsap.fromTo(inter, { hop: 0 }, { hop: 1, duration: .3, ease: 'sine.out', yoyo: true, repeat: 1 }); },
    puff() {
      inter.puff = Math.min(1, inter.puff + .4);
      // gira un poco con cada tecla y luego vuelve despacio
      gsap.killTweensOf(inter, 'turn');
      gsap.timeline()
        .to(inter, { turn: Math.min(inter.turn + .2, .8), duration: .7, ease: 'power2.out' })
        .to(inter, { turn: 0, duration: 1.6, ease: 'power2.inOut' }, '+=.8');
    },
    dispose() {
      timer?.kill(); introTl?.kill(); clearTimeout(shotTimer);
      gsap.killTweensOf([inter, st, titleLines, nameAndPrice, dom.intro, dom.introEagle, flapImg, ...dom.introRest, dom.shine, dom.label, dom.swoosh, dom.art]);
      stopVisible(); ro.disconnect();
      eagle.dispose();
      disposeStage(S);
    }
  };
}
