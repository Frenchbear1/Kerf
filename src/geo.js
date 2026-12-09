import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { MATERIALS, OBJECTS, objDims } from './data.js';
import { seeded, hash, fmt } from './util.js';

const D2R = Math.PI / 180;
const ACC = new THREE.Color('#f2a541');
export const G = { dirty: true };

/* ---------------- part math ---------------- */
export function partQuat(p) { return new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0] * D2R, p.rot[1] * D2R, p.rot[2] * D2R, 'XYZ')); }
const Yax = new THREE.Vector3(0, 1, 0);
const qDeg = r => new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'XYZ'));
const toDeg = q => { const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'); return [e.x, e.y, e.z].map(v => { let d = Math.round(v / D2R * 1000) / 1000; if (Math.abs(d) < 1e-6) d = 0; return d; }); };
const BASE_ROT = { flat: [0, 0, 0], edge: [90, 0, 0], upright: [0, 0, 90] };
// orientation presets: yaw ("turn") is applied in world space after the base pose
export function presetRot(orient, turn = 0) { return toDeg(new THREE.Quaternion().setFromAxisAngle(Yax, (+turn || 0) * D2R).multiply(qDeg(BASE_ROT[orient] || BASE_ROT.flat))); }
export function orientOf(rot) { const q = qDeg(rot); for (const o of ['flat', 'edge', 'upright']) for (const t of [0, 90, 180, 270]) if (qDeg(presetRot(o, t)).angleTo(q) < .01) return { orient: o, turn: t }; return null; }
export function yawRot(rot, deg) { return toDeg(new THREE.Quaternion().setFromAxisAngle(Yax, deg * D2R).multiply(qDeg(rot))); }
export function worldSize(p) { const q = qDeg(p.rot); const ax = [new THREE.Vector3(p.l, 0, 0), new THREE.Vector3(0, p.t, 0), new THREE.Vector3(0, 0, p.w)].map(v => v.applyQuaternion(q)); return [0, 1, 2].map(i => Math.round(ax.reduce((a, v) => a + Math.abs(v.getComponent(i)), 0) * 10000) / 10000); }
export function partMatrix(p) { return new THREE.Matrix4().compose(new THREE.Vector3(...p.pos), partQuat(p), new THREE.Vector3(1, 1, 1)); }
export function localToWorld(p, v) { return new THREE.Vector3(v[0] - p.l / 2, v[1] - p.t / 2, v[2] - p.w / 2).applyMatrix4(partMatrix(p)); }
export function faceInfo(p, face) {
  const { l, t, w } = p;
  switch (face) {
    case 'top': return { lim: w, dlim: t, pt: (a, o) => [a, t, o], dir: [0, -1, 0] };
    case 'bottom': return { lim: w, dlim: t, pt: (a, o) => [a, 0, o], dir: [0, 1, 0] };
    case 'front': return { lim: t, dlim: w, pt: (a, o) => [a, o, w], dir: [0, 0, -1] };
    case 'back': return { lim: t, dlim: w, pt: (a, o) => [a, o, 0], dir: [0, 0, 1] };
    case 'start': return { lim: w, dlim: l, pt: (a, o) => [0, a, o], dir: [1, 0, 0], end: 1 };
    case 'end': return { lim: w, dlim: l, pt: (a, o) => [l, a, o], dir: [-1, 0, 0], end: 1 };
  }
  return { lim: w, dlim: t, pt: (a, o) => [a, t, o], dir: [0, -1, 0] };
}
export function instances(f) {
  const n = Math.max(1, Math.round(f.count || 1)); const out = [];
  for (let i = 0; i < n; i++) { const d = i * (f.spacing || 0); out.push(f.rep === 'across' ? { a: f.at, o: f.off + d } : { a: f.at + d, o: f.off }); }
  return out;
}
export function slotBoxes(p, f) {
  const fi = faceInfo(p, f.face); if (fi.end) return [];
  const e = .03, out = [];
  for (const { a, o } of instances(f)) {
    let x0 = a, x1 = a + f.width, o0 = o, o1 = o + f.span;
    if (x0 <= .001) x0 = -e; if (x1 >= p.l - .001) x1 = p.l + e;
    if (o0 <= .001) o0 = -e; if (o1 >= fi.lim - .001) o1 = fi.lim + e;
    const d = Math.min(f.depth, fi.dlim), thr = d >= fi.dlim - .001;
    let mn, mx;
    switch (f.face) {
      case 'top': mn = [x0, thr ? -e : p.t - d, o0]; mx = [x1, p.t + e, o1]; break;
      case 'bottom': mn = [x0, -e, o0]; mx = [x1, thr ? p.t + e : d, o1]; break;
      case 'front': mn = [x0, o0, thr ? -e : p.w - d]; mx = [x1, o1, p.w + e]; break;
      default: mn = [x0, o0, -e]; mx = [x1, o1, thr ? p.w + e : d];
    }
    out.push({ mn, mx });
  }
  return out;
}
export function holeCyls(p, f, isScrew) {
  const fi = faceInfo(p, f.face), e = .03, out = [];
  const dir = new THREE.Vector3(...fi.dir);
  for (const { a, o } of instances(f)) {
    const P = new THREE.Vector3(...fi.pt(a, o));
    let len = isScrew ? f.len : (f.depth > 0 ? Math.min(f.depth, fi.dlim) : fi.dlim + e);
    const start = P.clone().addScaledVector(dir, -e);
    const L = len + e;
    out.push({ center: start.clone().addScaledVector(dir, L / 2), dir, len: L, r: isScrew ? .08 : f.dia / 2, surf: P });
  }
  return out;
}
export function miterPlane(p, f) {
  const a = (f.angle || 0) * D2R, b = (f.bevel || 0) * D2R, isEnd = f.end !== 'start';
  const sa = isEnd ? (f.long === 'back' ? -1 : 1) : (f.long === 'front' ? -1 : 1);
  const sb = f.bevelLong === 'top' ? -1 : 1;
  const n = new THREE.Vector3(isEnd ? 1 : -1, 0, 0);
  n.applyAxisAngle(new THREE.Vector3(0, 1, 0), sa * a);
  n.applyAxisAngle(new THREE.Vector3(0, 0, 1), (isEnd ? 1 : -1) * sb * b);
  const x = isEnd ? p.l : 0; let P = null, best = Infinity;
  for (const y of [0, p.t]) for (const z of [0, p.w]) { const c = new THREE.Vector3(x, y, z); const d = n.dot(c); if (d < best - 1e-9) { best = d; P = c; } }
  return { n, P };
}
// x position of a miter plane at a given (y,z) in local min-corner coords
export function miterXAt(p, f, y, z) { const { n, P } = miterPlane(p, f); if (Math.abs(n.x) < 1e-6) return P.x; return P.x - (n.y * (y - P.y) + n.z * (z - P.z)) / n.x; }

/* ---------------- geometry ---------------- */
const ev = new Evaluator(); ev.attributes = ['position', 'normal']; ev.useGroups = false;
const geoCache = new Map();
function boxBrush(mn, mx) {
  const g = new THREE.BoxGeometry(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  const b = new Brush(g); b.position.set((mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2); return b;
}
export function partGeometry(p) {
  const key = JSON.stringify([p.l, p.t, p.w, p.features.filter(f => f.type !== 'screw')]);
  if (geoCache.has(key)) return geoCache.get(key);
  const base = new THREE.BoxGeometry(p.l, p.t, p.w); base.translate(p.l / 2, p.t / 2, p.w / 2);
  const cuts = [];
  for (const f of p.features) {
    if (f.type === 'slot') for (const b of slotBoxes(p, f)) cuts.push(boxBrush(b.mn, b.mx));
    else if (f.type === 'hole') for (const h of holeCyls(p, f)) {
      const g = new THREE.CylinderGeometry(h.r, h.r, h.len, 28); const b = new Brush(g);
      b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h.dir); b.position.copy(h.center); cuts.push(b);
    } else if (f.type === 'miter' && (f.angle || f.bevel)) {
      const { n, P } = miterPlane(p, f); const g = new THREE.BoxGeometry(400, 400, 400); g.translate(200, 0, 0);
      const b = new Brush(g); b.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), n); b.position.copy(P); cuts.push(b);
    }
  }
  let geo = base, failed = false;
  if (cuts.length) {
    try {
      let r = new Brush(base); r.updateMatrixWorld();
      for (const c of cuts) { c.updateMatrixWorld(); r = ev.evaluate(r, c, SUBTRACTION); }
      geo = r.geometry;
    } catch (err) { console.warn('CSG failed', err); geo = base; failed = true; }
  }
  geo.translate(-p.l / 2, -p.t / 2, -p.w / 2);
  uvize(geo, p);
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  const edges = featureEdges(geo, 25);
  const out = { geo, edges, failed };
  if (geoCache.size > 300) geoCache.clear();
  geoCache.set(key, out); return out;
}
function featureEdges(geo, deg) {
  const pos = geo.attributes.position, idx = geo.index, n = idx ? idx.count : pos.count, get = i => idx ? idx.getX(i) : i;
  const q = v => Math.round(v * 2e3), key = i => q(pos.getX(i)) + ',' + q(pos.getY(i)) + ',' + q(pos.getZ(i));
  const edges = new Map(), thr = Math.cos(deg * Math.PI / 180);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let t = 0; t + 2 < n; t += 3) {
    const ia = get(t), ib = get(t + 1), ic = get(t + 2);
    A.fromBufferAttribute(pos, ia); B.fromBufferAttribute(pos, ib); C.fromBufferAttribute(pos, ic);
    const nrm = new THREE.Vector3().subVectors(C, B).cross(new THREE.Vector3().subVectors(A, B)); if (nrm.lengthSq() < 1e-12) continue; nrm.normalize();
    const ks = [key(ia), key(ib), key(ic)], vs = [A.clone(), B.clone(), C.clone()];
    for (let e = 0; e < 3; e++) { const k1 = ks[e], k2 = ks[(e + 1) % 3]; if (k1 === k2) continue; const k = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1; let E = edges.get(k); if (!E) { E = { a: vs[e], b: vs[(e + 1) % 3], ns: [] }; edges.set(k, E); } E.ns.push(nrm); }
  }
  const out = [], groups = new Map();
  for (const E of edges.values()) {
    if (E.ns.length >= 2) { if (E.ns[0].dot(E.ns[1]) < thr) out.push(E.a, E.b); continue; }
    const nn = E.ns[0]; const gk = [nn.x, nn.y, nn.z].map(v => Math.round(v * 50)).join(','); (groups.get(gk) || groups.set(gk, []).get(gk)).push(E);
  }
  const d = new THREE.Vector3(), fa = new THREE.Vector3(), fb = new THREE.Vector3(), t1 = new THREE.Vector3();
  for (const list of groups.values()) for (const E of list) {
    d.subVectors(E.b, E.a); const L = d.length(); d.normalize(); let interior = false;
    if (list.length < 1500) for (const F of list) {
      if (F === E) continue; fa.subVectors(F.a, E.a); fb.subVectors(F.b, E.a);
      if (t1.copy(fa).cross(d).length() > 2e-3 || t1.copy(fb).cross(d).length() > 2e-3) continue;
      const ta = fa.dot(d), tb = fb.dot(d); if (Math.min(Math.max(ta, tb), L) - Math.max(Math.min(ta, tb), 0) > 1e-3) { interior = true; break; }
    }
    if (!interior) out.push(E.a, E.b);
  }
  return new THREE.BufferGeometry().setFromPoints(out);
}
function uvize(g, p) {
  const pos = g.attributes.position, nor = g.attributes.normal, n = pos.count, uv = new Float32Array(n * 2);
  const s = (hash(p.id) % 1000) / 1000;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i) + p.l / 2, y = pos.getY(i) + p.t / 2, z = pos.getZ(i) + p.w / 2;
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = x / 36; v = z / 9; } else if (nz >= nx) { u = x / 36; v = (y + 3.3) / 9; } else { u = z / 9 + .5; v = y / 3; }
    uv[i * 2] = u + s; uv[i * 2 + 1] = v + s * .61;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
const texCache = {};
function woodTex(mat) {
  if (texCache[mat]) return texCache[mat];
  const base = (MATERIALS[mat] || MATERIALS.spf).c;
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 1024, 256);
  const r = seeded(hash(mat) + 7);
  if (mat === 'mdf') {
    for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${r() < .5 ? '60,40,20' : '255,240,220'},${.05 + r() * .08})`; g.fillRect(r() * 1024, r() * 256, 1.5, 1.5); }
  } else {
    for (let i = 0; i < 46; i++) { g.fillStyle = `rgba(${r() < .5 ? '255,244,220' : '110,60,20'},${.03 + r() * .06})`; const y = r() * 256; g.fillRect(0, y, 1024, 3 + r() * 26); }
    for (let i = 0; i < 160; i++) {
      const y0 = r() * 256, amp = 1 + r() * 6, k = 1 + Math.floor(r() * 3), ph = r() * 6.28, lw = .4 + r() * 2.4;
      g.strokeStyle = `rgba(90,48,14,${.05 + r() * .2})`; g.lineWidth = lw;
      for (const off of [0, -256, 256]) { g.beginPath(); for (let x = 0; x <= 1024; x += 16) { const y = y0 + off + Math.sin(x / 1024 * Math.PI * 2 * k + ph) * amp; x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    }
    if (mat !== 'ply') for (let k = 0; k < 2; k++) {
      const x = 100 + r() * 820, y = 40 + r() * 176;
      for (let ring = 7; ring > 0; ring--) { g.strokeStyle = `rgba(80,40,10,${.12 + ring * .03})`; g.lineWidth = 1.4; g.beginPath(); g.ellipse(x, y, ring * 6, ring * 2.6, 0, 0, Math.PI * 2); g.stroke(); }
      g.fillStyle = 'rgba(70,35,10,.55)'; g.beginPath(); g.ellipse(x, y, 6, 3, 0, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  texCache[mat] = t; return t;
}

/* ---------------- reference objects ---------------- */
const M = {
  metal: c => new THREE.MeshStandardMaterial({ color: c, metalness: .75, roughness: .3, envMapIntensity: 1.6 }),
  plastic: c => new THREE.MeshStandardMaterial({ color: c, metalness: 0, roughness: .45 }),
};
function keyGroup(d, seed) {
  const r = seeded(seed || 1), g = new THREE.Group();
  const metal = M.metal(d.metal);
  const bw = d.bladeW, L = d.bladeL, s = new THREE.Shape();
  s.moveTo(-bw / 2, L + .08); s.lineTo(-bw / 2, .16); s.lineTo(-bw / 2 + .11, 0); s.lineTo(bw / 2 - .05, .03);
  const nT = 5, seg = (L - .3) / nT;
  for (let k = 0; k < nT; k++) { const y0 = .1 + k * seg, dep = .035 + r() * .09; s.lineTo(bw / 2 - dep, y0 + seg * .35); s.lineTo(bw / 2 - dep, y0 + seg * .6); s.lineTo(bw / 2, y0 + seg); }
  s.lineTo(bw / 2, L + .08); s.closePath();
  const bg = new THREE.ExtrudeGeometry(s, { depth: d.bladeT, bevelEnabled: false }); bg.translate(0, 0, -d.bladeT / 2); bg.rotateY(Math.PI / 2);
  const blade = new THREE.Mesh(bg, metal); g.add(blade);
  if (d.flat) {
    const h = new THREE.Shape(); const W = d.headW, H = d.headH, rr = .22;
    h.moveTo(-W / 2 + rr, 0); h.lineTo(W / 2 - rr, 0); h.quadraticCurveTo(W / 2, 0, W / 2, rr); h.lineTo(W / 2, H - rr); h.quadraticCurveTo(W / 2, H, W / 2 - rr, H); h.lineTo(-W / 2 + rr, H); h.quadraticCurveTo(-W / 2, H, -W / 2, H - rr); h.lineTo(-W / 2, rr); h.quadraticCurveTo(-W / 2, 0, -W / 2 + rr, 0);
    const hole = new THREE.Path(); hole.absarc(0, H * .68, .12, 0, Math.PI * 2, true); h.holes.push(hole);
    const hg = new THREE.ExtrudeGeometry(h, { depth: d.headT, bevelEnabled: false }); hg.translate(0, L, -d.headT / 2); hg.rotateY(Math.PI / 2);
    g.add(new THREE.Mesh(hg, metal));
  } else {
    const rad = Math.min(d.headT, d.headW) * .45;
    const head = new THREE.Mesh(new RoundedBoxGeometry(d.headT, d.headH, d.headW, 4, rad), M.plastic(d.head)); head.position.y = L + d.headH / 2; g.add(head);
    const collar = new THREE.Mesh(new THREE.BoxGeometry(d.headT * .7, .18, bw * 1.5), M.plastic(d.head)); collar.position.y = L - .02; g.add(collar);
    const bcol = ['#5c5c63', '#5c5c63', '#5c5c63', '#a33a32'];
    for (let i = 0; i < (d.buttons || 0); i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(.15, .15, .05, 20), M.plastic(bcol[i] || '#5c5c63'));
      b.rotation.z = Math.PI / 2; b.position.set(d.headT / 2 + .01, L + d.headH * (.28 + .2 * i), 0); g.add(b);
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.32, .045, 8, 28), M.metal('#b9bcc2'));
    ring.rotation.y = Math.PI / 2; ring.position.y = L + d.headH + .22; g.add(ring);
  }
  return g;
}
const objCache = new Map();
export function buildObject(o) {
  const def = OBJECTS[o.type] || OBJECTS.box, d = objDims(o);
  const key = JSON.stringify([o.type, o.seed, d]);
  if (objCache.has(key)) return objCache.get(key).clone();
  let g = new THREE.Group();
  if (def.kind === 'key') g = keyGroup(d, o.seed);
  else if (def.kind === 'box' || def.kind === 'phone') {
    const m = new THREE.Mesh(new RoundedBoxGeometry(d.x, d.y, d.z, 4, Math.min(d.r ?? .05, d.y / 2 - .001, d.x / 2, d.z / 2)), M.plastic(d.color)); m.position.y = d.y / 2; g.add(m);
    if (def.kind === 'phone') {
      const scr = new THREE.Mesh(new RoundedBoxGeometry(d.x - .14, .01, d.z - .14, 2, .28), new THREE.MeshStandardMaterial({ color: '#08080a', roughness: .12, metalness: .2 })); scr.position.y = d.y + .002; g.add(scr);
    }
  } else if (def.kind === 'cyl' || def.kind === 'mug') {
    const mat = d.metal ? M.metal(d.color) : M.plastic(d.color);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(d.dia / 2, d.dia / 2, d.h, 40), mat); m.position.y = d.h / 2; g.add(m);
    if (def.kind === 'mug') { const h = new THREE.Mesh(new THREE.TorusGeometry(d.h * .26, d.dia * .07, 10, 24, Math.PI), mat); h.rotation.z = -Math.PI / 2; h.position.set(d.dia / 2, d.h * .5, 0); g.add(h); }
  }
  g.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  objCache.set(key, g); return g.clone();
}

/* ---------------- scene ---------------- */
export function initScene(container, cb) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0; renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#141417'); scene.fog = new THREE.Fog('#141417', 220, 520);
  const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  const cam = new THREE.PerspectiveCamera(38, 1, .05, 3000); cam.position.set(14, 12, 18);
  const controls = new OrbitControls(cam, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = .12; controls.target.set(0, 1, 0);
  controls.maxPolarAngle = Math.PI * .92; controls.minDistance = 1; controls.maxDistance = 900; controls.zoomToCursor = true;
  scene.add(new THREE.HemisphereLight('#fff3e2', '#3a3029', .55));
  const sun = new THREE.DirectionalLight('#fff4e5', 1.7); sun.position.set(30, 60, 25); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .02; Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 300 });
  scene.add(sun); scene.add(sun.target);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: .32 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const grid1 = new THREE.GridHelper(288, 24, '#4a4740', '#2c2b2f'); grid1.position.y = -.002; scene.add(grid1);
  const grid2 = new THREE.GridHelper(48, 48, '#2b2a2e', '#222125'); grid2.position.y = -.004; grid2.material.transparent = true; grid2.material.opacity = .7; scene.add(grid2);
  const parts = new THREE.Group(), objs = new THREE.Group(), overlay = new THREE.Group();
  scene.add(parts, objs, overlay);
  Object.assign(G, { renderer, scene, cam, controls, sun, parts, objs, overlay, container, cb, ground, measure: { on: false, pts: [] } });
  controls.addEventListener('change', () => G.dirty = true);
  const ro = new ResizeObserver(() => resize()); ro.observe(container); resize();
  bindPointer();
  G.inset = { x: 0, y: 0, tx: 0, ty: 0 };
  (function loop() { requestAnimationFrame(loop); const I = G.inset; if (Math.abs(I.x - I.tx) > .5 || Math.abs(I.y - I.ty) > .5) { I.x += (I.tx - I.x) * .2; I.y += (I.ty - I.y) * .2; applyInset(); G.dirty = true; } const ch = controls.update(); if (ch || G.dirty) { const dist = cam.position.distanceTo(controls.target); const nr = Math.min(Math.max(dist / 150, .02), 20); if (Math.abs(nr - cam.near) > nr * .2) { cam.near = nr; cam.far = Math.max(600, dist * 25); cam.updateProjectionMatrix(); } renderer.render(scene, cam); G.dirty = false; updateLabels(); } })();
}
function resize() { const { renderer, cam, container } = G; const w = container.clientWidth, h = container.clientHeight; renderer.setSize(w, h, false); renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px'; cam.aspect = w / Math.max(h, 1); applyInset(); G.dirty = true; }
function applyInset() { const { cam, container } = G; const w = container.clientWidth, h = container.clientHeight; const I = G.inset || { x: 0, y: 0 }; if (Math.abs(I.x) < .5 && Math.abs(I.y) < .5) cam.clearViewOffset(); else cam.setViewOffset(w, h, I.x, I.y, w, h); cam.updateProjectionMatrix(); }
export function setInset(x, y) { if (!G.inset) return; G.inset.tx = x; G.inset.ty = y; G.dirty = true; }

const lineMat = new THREE.LineBasicMaterial({ color: '#3b2a17', transparent: true, opacity: .45 });
const lineSel = new THREE.LineBasicMaterial({ color: '#f2a541' });
const screwHeadMat = M.metal('#b8bcc4');
export function sync(proj, ui) {
  const { parts, objs } = G;
  for (const grp of [parts, objs]) { for (const c of [...grp.children]) { grp.remove(c); c.traverse(m => { if (m.material && m.material !== lineMat && m.material !== lineSel && m.material !== screwHeadMat && !m.userData.shared) { m.material.dispose?.(); } }); } }
  for (const p of proj.parts) {
    const { geo, edges } = partGeometry(p);
    const sel = ui.sel?.kind === 'part' && ui.sel.id === p.id;
    const mat = new THREE.MeshStandardMaterial({ map: woodTex(p.mat || 'spf'), roughness: .8, metalness: 0, transparent: !!ui.xray, opacity: ui.xray ? .32 : 1, depthWrite: !ui.xray, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 + (proj.parts.indexOf(p) % 6) });
    if (sel) { mat.emissive = ACC.clone(); mat.emissiveIntensity = .16; }
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = !ui.xray; mesh.receiveShadow = true;
    mesh.userData = { kind: 'part', id: p.id };
    mesh.add(new THREE.LineSegments(edges, sel ? lineSel : lineMat));
    for (const f of p.features) if (f.type === 'screw') {
      for (const h of holeCyls(p, f, true)) {
        const off = new THREE.Vector3(-p.l / 2, -p.t / 2, -p.w / 2);
        const shank = new THREE.Mesh(new THREE.CylinderGeometry(.07, .03, f.len, 10), screwHeadMat); shank.userData.shared = 1;
        shank.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h.dir);
        shank.position.copy(h.surf).addScaledVector(h.dir, f.len / 2).add(off);
        const head = new THREE.Mesh(new THREE.CylinderGeometry(.17, .12, .05, 18), screwHeadMat); head.userData.shared = 1;
        head.quaternion.copy(shank.quaternion); head.position.copy(h.surf).addScaledVector(h.dir, -.005).add(off);
        mesh.add(shank, head);
      }
    }
    mesh.position.set(...p.pos); mesh.quaternion.copy(partQuat(p));
    parts.add(mesh);
  }
  for (const o of proj.objects) {
    const g = buildObject(o); g.userData = { kind: 'obj', id: o.id };
    g.position.set(...o.pos); g.quaternion.copy(partQuat(o));
    if (ui.sel?.kind === 'obj' && ui.sel.id === o.id) { g.updateMatrixWorld(true); const bh = new THREE.BoxHelper(g, ACC); bh.userData.helper = 1; objs.add(bh); }
    objs.add(g);
  }
  G.dirty = true;
}
export function worldBox(kind, id) {
  const grp = kind === 'part' ? G.parts : G.objs; const o = grp.children.find(c => c.userData.id === id && c.userData.kind === kind);
  return o ? new THREE.Box3().setFromObject(o) : null;
}
export function sceneBox() {
  const b = new THREE.Box3(); for (const g of [G.parts, G.objs]) for (const c of g.children) if (!c.userData.helper) b.expandByObject(c); return b;
}
export function fit(box, dirOverride) {
  const { cam, controls } = G; box = box && !box.isEmpty() ? box : sceneBox();
  if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(6, 4, 6));
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), r = Math.max(s.length() / 2, 2);
  const dir = dirOverride ? dirOverride.clone().normalize() : cam.position.clone().sub(controls.target).normalize();
  const dist = r / Math.sin(cam.fov * D2R / 2) * (cam.aspect < 1 ? 1.25 / Math.max(cam.aspect, .45) * .8 : 1.05);
  tween(c, c.clone().addScaledVector(dir, dist));
  const R = Math.max(30, r * 1.6); Object.assign(G.sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R }); G.sun.shadow.camera.updateProjectionMatrix();
  G.sun.position.copy(c).add(new THREE.Vector3(30, 60, 25)); G.sun.target.position.copy(c);
}
function tween(target, pos) {
  const { cam, controls } = G; const t0 = controls.target.clone(), p0 = cam.position.clone(); const st = performance.now();
  const step = () => { const k = Math.min(1, (performance.now() - st) / 380), e = 1 - Math.pow(1 - k, 3); controls.target.lerpVectors(t0, target, e); cam.position.lerpVectors(p0, pos, e); G.dirty = true; if (k < 1) requestAnimationFrame(step); };
  step();
}
export const VIEWS = { iso: new THREE.Vector3(1, .85, 1.25), top: new THREE.Vector3(0, 1, .0001), front: new THREE.Vector3(0, .12, 1), side: new THREE.Vector3(1, .12, 0) };
export function setView(name) { fit(null, VIEWS[name]); }
export function focusPart(p) { const b = worldBox('part', p.id); if (b) fit(b.expandByScalar(1.5)); }

/* highlight a feature in 3D */
export function highlight(p, fi) {
  clearHighlight(); if (!p) return;
  const f = p.features[fi]; const m = partMatrix(p); const off = new THREE.Matrix4().makeTranslation(-p.l / 2, -p.t / 2, -p.w / 2); const mm = m.clone().multiply(off);
  const mat = new THREE.MeshBasicMaterial({ color: '#f2a541', transparent: true, opacity: .55, depthTest: false });
  const add = mesh => { mesh.applyMatrix4(mm); mesh.renderOrder = 10; G.overlay.add(mesh); };
  if (!f) { const { geo } = partGeometry(p); const ms = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#f2a541', transparent: true, opacity: .25, depthTest: false })); ms.applyMatrix4(m); G.overlay.add(ms); }
  else if (f.type === 'slot') for (const b of slotBoxes(p, f)) { const g = new THREE.BoxGeometry(b.mx[0] - b.mn[0], b.mx[1] - b.mn[1], b.mx[2] - b.mn[2]); const ms = new THREE.Mesh(g, mat); ms.position.set((b.mn[0] + b.mx[0]) / 2, (b.mn[1] + b.mx[1]) / 2, (b.mn[2] + b.mx[2]) / 2); add(ms); }
  else if (f.type === 'hole' || f.type === 'screw') for (const h of holeCyls(p, f, f.type === 'screw')) { const ms = new THREE.Mesh(new THREE.CylinderGeometry(Math.max(h.r, .12), Math.max(h.r, .12), h.len, 20), mat); ms.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h.dir); ms.position.copy(h.center); add(ms); }
  else if (f.type === 'miter') { const { n, P } = miterPlane(p, f); const ms = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(p.w, p.t) * 2.2, Math.max(p.w, p.t) * 2.2), new THREE.MeshBasicMaterial({ color: '#f2a541', transparent: true, opacity: .5, side: THREE.DoubleSide, depthTest: false })); ms.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n); ms.position.copy(P).add(new THREE.Vector3(0, p.t / 2 - P.y, p.w / 2 - P.z).projectOnPlane(n)); add(ms); }
  G.dirty = true; G.hiT = setTimeout(clearHighlight, 6000);
}
export function clearHighlight() { clearTimeout(G.hiT); for (const c of [...G.overlay.children]) if (!c.userData.measure) { G.overlay.remove(c); c.geometry?.dispose(); } G.dirty = true; }

/* ---------------- pointer: select, drag, measure ---------------- */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function setNdc(e) { const r = G.renderer.domElement.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1); ray.setFromCamera(ndc, G.cam); }
function pick(e) {
  setNdc(e); const hits = ray.intersectObjects([...G.parts.children, ...G.objs.children.filter(c => !c.userData.helper)], true);
  for (const h of hits) { let o = h.object; while (o && !o.userData.kind) o = o.parent; if (o) return { kind: o.userData.kind, id: o.userData.id, obj: o, point: h.point }; }
  return null;
}
function bindPointer() {
  const el = G.renderer.domElement; const ptrs = new Map(); let down = null, drag = null;
  el.addEventListener('pointerdown', e => {
    ptrs.set(e.pointerId, e);
    if (ptrs.size > 1) { if (drag) { cancelDrag(); } down = null; return; }
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (G.measure.on) return;
    const h = pick(e); const sel = G.cb.getSel();
    if (h && sel && h.kind === sel.kind && h.id === sel.id) {
      const y = h.point.y; drag = { kind: h.kind, id: h.id, obj: h.obj, plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), start: h.obj.position.clone(), grab: h.point.clone(), moved: false, pid: e.pointerId };
      G.controls.enabled = false; el.setPointerCapture(e.pointerId); e.stopImmediatePropagation();
    }
  }, { capture: true });
  el.addEventListener('pointermove', e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, e);
    if (!drag || e.pointerId !== drag.pid) return;
    setNdc(e); const pt = new THREE.Vector3(); if (!ray.ray.intersectPlane(drag.plane, pt)) return;
    const d = pt.sub(drag.grab); if (!drag.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) return;
    drag.moved = true;
    const snap = G.cb.snap(); let nx = drag.start.x + d.x, nz = drag.start.z + d.z;
    if (snap > 0) { nx = Math.round(nx / snap) * snap; nz = Math.round(nz / snap) * snap; }
    drag.obj.position.x = nx; drag.obj.position.z = nz; drag.obj.updateMatrixWorld(true);
    // magnet to edges + gravity
    const me = new THREE.Box3().setFromObject(drag.obj); let bestX = .35, dx = 0, bestZ = .35, dz = 0, top = 0;
    for (const g of [G.parts, G.objs]) for (const c of g.children) {
      if (c === drag.obj || c.userData.helper) continue; const b = new THREE.Box3().setFromObject(c);
      for (const [a, bb] of [[me.min.x, b.min.x], [me.min.x, b.max.x], [me.max.x, b.min.x], [me.max.x, b.max.x]]) if (Math.abs(bb - a) < bestX) { bestX = Math.abs(bb - a); dx = bb - a; }
      for (const [a, bb] of [[me.min.z, b.min.z], [me.min.z, b.max.z], [me.max.z, b.min.z], [me.max.z, b.max.z]]) if (Math.abs(bb - a) < bestZ) { bestZ = Math.abs(bb - a); dz = bb - a; }
    }
    drag.obj.position.x += dx; drag.obj.position.z += dz; drag.obj.updateMatrixWorld(true);
    if (G.cb.gravity()) {
      const me2 = new THREE.Box3().setFromObject(drag.obj);
      for (const g of [G.parts, G.objs]) for (const c of g.children) {
        if (c === drag.obj || c.userData.helper) continue; const b = new THREE.Box3().setFromObject(c);
        if (b.max.x > me2.min.x + .01 && b.min.x < me2.max.x - .01 && b.max.z > me2.min.z + .01 && b.min.z < me2.max.z - .01) top = Math.max(top, b.max.y);
      }
      drag.obj.position.y += top - me2.min.y;
    }
    if (drag.kind === 'part') resolveMesh(drag.obj);
    G.dirty = true; G.cb.dragging(drag.obj.position);
  });
  const up = e => {
    ptrs.delete(e.pointerId);
    if (drag && e.pointerId === drag.pid) {
      G.controls.enabled = true;
      if (drag.moved) { const p = drag.obj.position; G.cb.moved(drag.kind, drag.id, [p.x, p.y, p.z]); drag = null; down = null; return; }
      drag = null;
    }
    if (!down) return;
    const quick = Math.hypot(e.clientX - down.x, e.clientY - down.y) < 7 && performance.now() - down.t < 450; down = null;
    if (!quick) return;
    if (G.measure.on) { measureTap(e); return; }
    const h = pick(e); G.cb.select(h ? { kind: h.kind, id: h.id } : null);
  };
  function cancelDrag() { drag.obj.position.copy(drag.start); G.controls.enabled = true; drag = null; G.dirty = true; }
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); if (drag) cancelDrag(); down = null; });
}
/* ---------------- collisions: real boards can't pass through each other ---------------- */
function meshBox(m) { m.updateMatrixWorld(true); return m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); }
function pen(a, b) { return [0, 1, 2].map(i => Math.min(a.max.getComponent(i), b.max.getComponent(i)) - Math.max(a.min.getComponent(i), b.min.getComponent(i))); }
function resolveMesh(mesh) {
  for (let it = 0; it < 8; it++) {
    let moved = false;
    for (const c of G.parts.children) {
      if (c === mesh) continue; const a = meshBox(mesh), b = meshBox(c); const p = pen(a, b);
      if (p.some(v => v <= .005)) continue;
      const ca = a.getCenter(new THREE.Vector3()), cb = b.getCenter(new THREE.Vector3());
      let ax = [0, 1, 2].sort((i, j) => p[i] - p[j])[0];
      let dir = ca.getComponent(ax) >= cb.getComponent(ax) ? 1 : -1;
      if (ax === 1 && dir < 0 && a.min.y - p[1] < -1e-3) { ax = p[0] <= p[2] ? 0 : 2; dir = ca.getComponent(ax) >= cb.getComponent(ax) ? 1 : -1; }
      mesh.position.setComponent(ax, mesh.position.getComponent(ax) + dir * (p[ax] + 1e-4)); moved = true;
    }
    if (!moved) break;
  }
  mesh.updateMatrixWorld(true);
}
export function overlaps() {
  const out = [], ms = G.parts.children;
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) { const p = pen(meshBox(ms[i]), meshBox(ms[j])); if (p.every(v => v > .02)) out.push({ a: ms[i].userData.id, b: ms[j].userData.id, depth: Math.min(...p) }); }
  return out;
}
export function separate(id) { const m = G.parts.children.find(c => c.userData.id === id); if (!m) return null; resolveMesh(m); const b = meshBox(m); if (b.min.y < 0) m.position.y -= b.min.y; return [m.position.x, m.position.y, m.position.z].map(v => Math.round(v * 10000) / 10000); }
function measureTap(e) {
  const h = pick(e); let pt;
  if (h) pt = h.point; else { setNdc(e); pt = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)) return; }
  const M_ = G.measure; if (M_.pts.length >= 2) clearMeasure();
  M_.pts.push(pt.clone());
  const dot = new THREE.Mesh(new THREE.SphereGeometry(.09, 14, 10), new THREE.MeshBasicMaterial({ color: '#57c7ff', depthTest: false })); dot.position.copy(pt); dot.renderOrder = 20; dot.userData.measure = 1; G.overlay.add(dot);
  if (M_.pts.length === 2) {
    const g = new THREE.BufferGeometry().setFromPoints(M_.pts); const ln = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#57c7ff', depthTest: false })); ln.renderOrder = 20; ln.userData.measure = 1; G.overlay.add(ln);
  }
  G.dirty = true; G.cb.measured(M_.pts);
}
export function clearMeasure() { for (const c of [...G.overlay.children]) if (c.userData.measure) G.overlay.remove(c); G.measure.pts = []; const l = document.getElementById('mlabel'); if (l) l.style.display = 'none'; G.dirty = true; }
function updateLabels() {
  const l = document.getElementById('mlabel'); if (!l) return; const pts = G.measure.pts;
  if (pts.length < 2) { l.style.display = 'none'; return; }
  const mid = pts[0].clone().add(pts[1]).multiplyScalar(.5).project(G.cam);
  const r = G.renderer.domElement.getBoundingClientRect();
  l.style.display = 'block'; l.style.left = (r.left + (mid.x + 1) / 2 * r.width) + 'px'; l.style.top = (r.top + (1 - mid.y) / 2 * r.height) + 'px';
  const d = pts[0].distanceTo(pts[1]), dv = pts[1].clone().sub(pts[0]);
  l.innerHTML = `<b>${fmt(d, 32)}</b><small>X ${fmt(Math.abs(dv.x))} · Y ${fmt(Math.abs(dv.y))} · Z ${fmt(Math.abs(dv.z))}</small>`;
}

/* ---------------- export ---------------- */
function exportGroup(withObjs, scale) {
  const g = new THREE.Group();
  for (const c of G.parts.children) { const m = new THREE.Mesh(c.geometry.clone(), new THREE.MeshStandardMaterial()); m.position.copy(c.position); m.quaternion.copy(c.quaternion); m.name = c.userData.id; g.add(m); }
  if (withObjs) for (const c of G.objs.children) if (!c.userData.helper) g.add(c.clone());
  g.scale.setScalar(scale); g.updateMatrixWorld(true); return g;
}
export function exportSTL(withObjs, mm) { return new STLExporter().parse(exportGroup(withObjs, mm ? 25.4 : 1), { binary: true }); }
export function exportOBJ(withObjs, mm) { return new OBJExporter().parse(exportGroup(withObjs, mm ? 25.4 : 1)); }
export function snapshot() { G.renderer.render(G.scene, G.cam); return G.renderer.domElement.toDataURL('image/png'); }
