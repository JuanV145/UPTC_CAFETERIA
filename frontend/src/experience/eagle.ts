// Águila 3D al estilo de la mascota de la UPTC: plumaje negro, pico amarillo grande y curvo, ceño fruncido,
// pecho amarillo y patas amarillas con garras. Alas anchas con las plumas de la punta separadas ("dedos"),
// articuladas en hombro y codo para que el aleteo se vea natural. Mira hacia +z; las alas se abren sobre x.
import * as THREE from 'three';

const plumage = new THREE.MeshPhysicalMaterial({ color: 0x24201d, roughness: .55, sheen: 1, sheenColor: new THREE.Color(0x9a7448), sheenRoughness: .45, side: THREE.DoubleSide });
const plumageTip = new THREE.MeshPhysicalMaterial({ color: 0x3a3029, roughness: .5, sheen: 1, sheenColor: new THREE.Color(0xc9975a), sheenRoughness: .4, side: THREE.DoubleSide });
const yellow = new THREE.MeshPhysicalMaterial({ color: 0xf6b21b, roughness: .32, clearcoat: .6, clearcoatRoughness: .3 });
const claw = new THREE.MeshStandardMaterial({ color: 0x15110e, roughness: .3 });
const eyeWhite = new THREE.MeshStandardMaterial({ color: 0xfff2c2, roughness: .25 });

/** Pluma: hoja alargada acostada en el plano xz, de largo `len` sobre +x. */
function featherGeo(len: number, width: number) {
  const s = new THREE.Shape();
  s.moveTo(0, -width * .4);
  s.quadraticCurveTo(len * .5, -width * .7, len * .94, -width * .18);
  s.quadraticCurveTo(len * 1.03, 0, len * .94, width * .2);
  s.quadraticCurveTo(len * .5, width * .65, 0, width * .4);
  s.lineTo(0, -width * .4);
  const g = new THREE.ShapeGeometry(s, 10);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Brazo del ala: ancho junto al cuerpo y angosto hacia el codo. */
function armGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, .4);
  s.bezierCurveTo(.4, .5, .8, .36, 1.12, .2);
  s.lineTo(1.16, -.2);
  s.bezierCurveTo(.8, -.5, .35, -.62, 0, -.5);
  s.lineTo(0, .4);
  const g = new THREE.ShapeGeometry(s, 14);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Pico curvo: perfil de gancho extruido. */
function beakGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, .11);
  s.bezierCurveTo(.16, .13, .3, .06, .33, -.06);   // lomo que baja
  s.bezierCurveTo(.34, -.12, .3, -.15, .27, -.13);  // punta en gancho
  s.bezierCurveTo(.26, -.08, .2, -.06, .14, -.07);  // bajo la punta
  s.bezierCurveTo(.08, -.08, .03, -.08, 0, -.07);   // mandíbula
  s.lineTo(0, .11);
  const g = new THREE.ExtrudeGeometry(s, { depth: .13, bevelEnabled: true, bevelThickness: .03, bevelSize: .025, bevelSegments: 4, curveSegments: 16 });
  g.translate(0, 0, -.065);
  g.rotateY(-Math.PI / 2); // el perfil avanza hacia +z
  // se angosta hacia la punta: ancho en la base, afilado al final
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = Math.min(Math.max(pos.getZ(i) / .34, 0), 1);
    pos.setX(i, pos.getX(i) * (1 - .78 * k));
  }
  g.computeVertexNormals();
  return g;
}

interface Wing { shoulder: THREE.Group; elbow: THREE.Group; tips: THREE.Object3D[] }

function makeWing(side: 1 | -1): { root: THREE.Group; wing: Wing } {
  const root = new THREE.Group(); root.scale.x = side; root.position.set(.24 * side, .14, .08);
  const shoulder = new THREE.Group(); root.add(shoulder);
  shoulder.add(new THREE.Mesh(armGeo(), plumage));
  // plumas secundarias en el borde de atrás del brazo
  for (let i = 0; i < 8; i++) {
    const f = new THREE.Mesh(featherGeo(.62, .2), i % 2 ? plumageTip : plumage);
    f.position.set(.08 + i * .135, -.012, -.3 - Math.sin(i / 7 * Math.PI) * .08); f.rotation.y = -1.35 + i * .05; shoulder.add(f);
  }
  const elbow = new THREE.Group(); elbow.position.x = 1.12; shoulder.add(elbow);
  // primarias: largas, angostas y separadas en la punta, como los "dedos" de un águila
  const tips: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i++) {
    const f = new THREE.Mesh(featherGeo(1.05 - Math.abs(i - 2) * .08, .16), i % 2 ? plumage : plumageTip);
    f.position.set(0, -.006 * i, .14 - i * .085);
    f.rotation.y = .38 - i * .2;
    elbow.add(f); tips.push(f);
  }
  return { root, wing: { shoulder, elbow, tips } };
}

export interface Eagle {
  root: THREE.Group;
  /** aleteo: `t` en segundos, `speed` en rad/s y `amp` (0..1) */
  update: (t: number, speed?: number, amp?: number) => void;
  dispose: () => void;
}

export function makeEagle(): Eagle {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const sphere = new THREE.SphereGeometry(1, 32, 24);

  const torso = new THREE.Mesh(sphere, plumage); torso.scale.set(.34, .36, .64); body.add(torso);
  const chest = new THREE.Mesh(sphere, yellow); chest.scale.set(.25, .27, .14); chest.position.set(0, -.06, .5); body.add(chest);

  // cabeza: negra, ceño fruncido, ojos amarillos y pico curvo
  const head = new THREE.Group(); head.position.set(0, .28, .62); body.add(head);
  const skull = new THREE.Mesh(sphere, plumage); skull.scale.set(.22, .21, .27); head.add(skull);
  const cheek = new THREE.Mesh(sphere, plumage); cheek.scale.set(.2, .15, .2); cheek.position.set(0, -.08, .05); head.add(cheek);
  const beak = new THREE.Mesh(beakGeo(), yellow); beak.position.set(0, -.05, .2); beak.scale.setScalar(.82); head.add(beak);
  [-1, 1].forEach(s => {
    const eye = new THREE.Mesh(sphere, eyeWhite); eye.scale.setScalar(.05); eye.position.set(.12 * s, .05, .16); head.add(eye);
    const pupil = new THREE.Mesh(sphere, claw); pupil.scale.setScalar(.028); pupil.position.set(.13 * s, .05, .2); head.add(pupil);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(.15, .035, .07), plumage);
    brow.position.set(.11 * s, .11, .17); brow.rotation.set(.2, 0, -.42 * s); head.add(brow); // ceño
  });

  // cola en abanico
  const tail = new THREE.Group(); tail.position.set(0, .02, -.56); body.add(tail);
  for (let i = 0; i < 7; i++) {
    const f = new THREE.Mesh(featherGeo(.72, .2), i % 2 ? plumageTip : plumage);
    f.rotation.y = Math.PI / 2 + (i - 3) * .16; f.rotation.z = -.12; tail.add(f);
  }

  // patas amarillas con dedos y garras negras (sostienen lo que trae)
  [-1, 1].forEach(s => {
    const leg = new THREE.Group(); leg.position.set(.13 * s, -.3, .14); body.add(leg);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(.055, .045, .34, 12), yellow); shin.position.y = -.12; leg.add(shin);
    const plume = new THREE.Mesh(sphere, plumage); plume.scale.set(.09, .12, .09); plume.position.y = .02; leg.add(plume); // "pantalón" de plumas
    [-.45, 0, .45, Math.PI].forEach(a => {
      const toe = new THREE.Group(); toe.position.y = -.3; toe.rotation.y = a; leg.add(toe);
      const bone = new THREE.Mesh(new THREE.CylinderGeometry(.026, .022, .14, 8), yellow); bone.rotation.x = Math.PI / 2 - .5; bone.position.set(0, -.03, .06); toe.add(bone);
      const nail = new THREE.Mesh(new THREE.ConeGeometry(.022, .09, 8), claw); nail.rotation.x = Math.PI / 2 + .9; nail.position.set(0, -.08, .13); toe.add(nail);
    });
  });

  const L = makeWing(1), R = makeWing(-1);
  body.add(L.root, R.root);
  const wings = [L.wing, R.wing];

  return {
    root,
    update(t, speed = 8, amp = .8) {
      const ph = t * speed;
      const down = Math.sin(ph);               // 1 = alas arriba, -1 = abajo
      wings.forEach(w => {
        w.shoulder.rotation.z = .12 + down * .7 * amp;
        w.shoulder.rotation.x = Math.cos(ph) * .14 * amp;    // empuje hacia adelante al bajar
        w.elbow.rotation.z = Math.sin(ph - .9) * .5 * amp;   // la punta sigue con retraso
        w.tips.forEach((f, i) => { f.rotation.z = Math.sin(ph - 1.2 - i * .1) * .14 * amp; });
      });
      body.position.y = -down * .08 * amp;   // el cuerpo sube cuando las alas empujan
      body.rotation.x = .1 + Math.cos(ph) * .04 * amp;
      head.rotation.x = -.1 - Math.cos(ph) * .04 * amp; // la cabeza se mantiene estable, mirando al frente
      tail.rotation.x = Math.sin(ph + .6) * .08 * amp;
    },
    dispose() {
      const seen = new Set<THREE.BufferGeometry>();
      root.traverse(o => { const g = (o as THREE.Mesh).geometry; if (g && !seen.has(g)) { seen.add(g); g.dispose(); } });
    }
  };
}
