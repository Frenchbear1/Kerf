import { uid, fmt, fmtLen } from './util.js';

export const NOMINAL = [
  ['1x2', .75, 1.5], ['1x3', .75, 2.5], ['1x4', .75, 3.5], ['1x6', .75, 5.5], ['1x8', .75, 7.25], ['1x10', .75, 9.25], ['1x12', .75, 11.25],
  ['2x2', 1.5, 1.5], ['2x3', 1.5, 2.5], ['2x4', 1.5, 3.5], ['2x6', 1.5, 5.5], ['2x8', 1.5, 7.25], ['2x10', 1.5, 9.25], ['2x12', 1.5, 11.25],
  ['4x4', 3.5, 3.5], ['4x6', 3.5, 5.5], ['6x6', 5.5, 5.5]];
export const SHEETS = [['3/4" plywood', .71875, 'ply'], ['1/2" plywood', .46875, 'ply'], ['1/4" plywood', .21875, 'ply'], ['3/4" MDF', .75, 'mdf'], ['1/2" MDF', .5, 'mdf']];
export const LENGTHS = [24, 48, 72, 96, 120, 144, 192];
export const MATERIALS = {
  spf: { n: 'SPF / whitewood', c: '#e3c592' }, pine: { n: 'Pine', c: '#dcb57c' }, treated: { n: 'Pressure-treated', c: '#bfb27a' },
  cedar: { n: 'Cedar', c: '#c47f56' }, oak: { n: 'Red oak', c: '#c79462' }, walnut: { n: 'Walnut', c: '#6e4a33' }, maple: { n: 'Maple', c: '#ead6ad' },
  poplar: { n: 'Poplar', c: '#d2c899' }, ply: { n: 'Plywood', c: '#dcbc8a' }, mdf: { n: 'MDF', c: '#a98d6c' }
};

// [key, label, kind, default]
export const TOOLS = {
  miter: { n: 'Miter saw', ic: 'miter', cat: 'Saws', p: [['bladeDia', 'Blade size', 'len', 10], ['kerf', 'Blade kerf', 'len', .125], ['maxCross', 'Max crosscut width (flat)', 'len', 5.5], ['maxDepth', 'Max cut height', 'len', 3.5], ['maxMiter', 'Max miter °', 'num', 50], ['maxBevel', 'Max bevel °', 'num', 45], ['depthStop', 'Has depth stop', 'bool', true], ['sliding', 'Sliding', 'bool', false]] },
  table: { n: 'Table saw', ic: 'table', cat: 'Saws', p: [['bladeDia', 'Blade size', 'len', 10], ['kerf', 'Blade kerf', 'len', .125], ['maxDepth', 'Max blade height', 'len', 3.125], ['maxBevel', 'Max blade tilt °', 'num', 45], ['rip', 'Rip capacity', 'len', 24], ['dado', 'Has dado stack', 'bool', false], ['dadoMax', 'Max dado width', 'len', .8125]] },
  circular: { n: 'Circular saw', ic: 'circ', cat: 'Saws', p: [['bladeDia', 'Blade size', 'len', 7.25], ['kerf', 'Blade kerf', 'len', .125], ['maxDepth', 'Max depth at 90°', 'len', 2.375], ['maxBevel', 'Max bevel °', 'num', 50], ['shoe', 'Shoe edge → blade', 'len', 1.5]] },
  track: { n: 'Track saw', ic: 'circ', cat: 'Saws', p: [['kerf', 'Blade kerf', 'len', .1], ['maxDepth', 'Max depth', 'len', 2.125], ['maxBevel', 'Max bevel °', 'num', 47]] },
  jigsaw: { n: 'Jigsaw', ic: 'jig', cat: 'Saws', p: [['maxDepth', 'Max cut depth (wood)', 'len', 4], ['maxBevel', 'Max bevel °', 'num', 45], ['blade', 'Blade width', 'len', .25]] },
  bandsaw: { n: 'Band saw', ic: 'jig', cat: 'Saws', p: [['throat', 'Throat', 'len', 9], ['resaw', 'Max cut height', 'len', 6], ['kerf', 'Kerf', 'len', .04]] },
  handsaw: { n: 'Hand saw', ic: 'hand', cat: 'Saws', p: [['kerf', 'Kerf', 'len', .06]] },
  multitool: { n: 'Oscillating multi-tool', ic: 'jig', cat: 'Saws', p: [['blade', 'Blade width', 'len', 1.25]] },
  router: { n: 'Router', ic: 'router', cat: 'Shaping', p: [['bits', 'Straight bits (diameters)', 'text', '1/4, 1/2, 3/4'], ['pass', 'Max depth per pass', 'len', .25], ['base', 'Base diameter', 'len', 6], ['plunge', 'Plunge base', 'bool', true]] },
  chisel: { n: 'Chisels', ic: 'chisel', cat: 'Shaping', p: [['sizes', 'Widths', 'text', '1/4, 1/2, 3/4, 1']] },
  sander: { n: 'Sander', ic: 'sander', cat: 'Shaping', p: [['grits', 'Grits', 'text', '80, 120, 220']] },
  drill: { n: 'Drill / driver', ic: 'drill', cat: 'Drilling', p: [['bits', 'Twist bits', 'text', '1/16, 3/32, 7/64, 1/8, 9/64, 5/32, 3/16, 1/4, 5/16, 3/8, 1/2'], ['spade', 'Spade / Forstner', 'text', '5/8, 3/4, 1'], ['countersink', 'Countersink bit', 'bool', true]] },
  drillpress: { n: 'Drill press', ic: 'drill', cat: 'Drilling', p: [['bits', 'Bits', 'text', '1/8, 1/4, 3/8, 1/2'], ['forstner', 'Forstner bits', 'text', '1, 1 1/2'], ['stroke', 'Quill stroke', 'len', 3.25]] },
  impact: { n: 'Impact driver', ic: 'drill', cat: 'Drilling', p: [] },
  pocket: { n: 'Pocket-hole jig', ic: 'pocket', cat: 'Joinery', p: [['model', 'Model', 'text', 'Kreg']] },
  clamps: { n: 'Clamps', ic: 'clamp', cat: 'Holding', p: [['count', 'How many', 'num', 4], ['open', 'Max opening', 'len', 24]] },
  square: { n: 'Speed square', ic: 'square', cat: 'Layout', p: [] },
  tape: { n: 'Tape measure', ic: 'tape', cat: 'Layout', p: [] },
  level: { n: 'Level', ic: 'square', cat: 'Layout', p: [] },
};
export const GARAGE_KIT = ['miter', 'circular', 'drill', 'impact', 'clamps', 'square', 'tape'];

export const OBJECTS = {
  'key-car': { n: 'Car key · remote head (Toyota-style)', kind: 'key', d: { headW: 1.3, headH: 1.5, headT: .55, bladeL: 1.75, bladeW: .35, bladeT: .09, head: '#1c1c1f', metal: '#c9ccd1', buttons: 3 } },
  'key-ford': { n: 'Car key · tall remote head (Ford-style)', kind: 'key', d: { headW: 1.35, headH: 2.3, headT: .6, bladeL: 1.65, bladeW: .34, bladeT: .09, head: '#222226', metal: '#c9ccd1', buttons: 4 } },
  'key-flip': { n: 'Car key · flip key, blade out (VW-style)', kind: 'key', d: { headW: 1.2, headH: 2.9, headT: .62, bladeL: 2.2, bladeW: .3, bladeT: .1, head: '#26262a', metal: '#d3d6db', buttons: 3 } },
  'key-honda': { n: 'Car key · remote head (Honda-style)', kind: 'key', d: { headW: 1.25, headH: 1.6, headT: .5, bladeL: 1.85, bladeW: .36, bladeT: .09, head: '#1f1f22', metal: '#c9ccd1', buttons: 3 } },
  'key-plain': { n: 'Car key · plain transponder', kind: 'key', d: { headW: 1.15, headH: 1.05, headT: .38, bladeL: 1.9, bladeW: .36, bladeT: .09, head: '#151517', metal: '#c9ccd1', buttons: 0 } },
  'key-house': { n: 'House key (Kwikset-style)', kind: 'key', d: { headW: 1.05, headH: .95, headT: .08, bladeL: 1.25, bladeW: .33, bladeT: .08, head: '#c9a64b', metal: '#c9a64b', buttons: 0, flat: 1 } },
  fob: { n: 'Smart key fob', kind: 'box', d: { x: 1.5, y: .55, z: 2.75, r: .25, color: '#1e1e22' } },
  card: { n: 'Credit / key card', kind: 'box', d: { x: 2.125, y: .03, z: 3.37, r: .012, color: '#3c6ef0' } },
  phone: { n: 'Phone (6.1")', kind: 'phone', d: { x: 2.82, y: .31, z: 5.81, r: .34, color: '#2a2a30' } },
  wallet: { n: 'Wallet', kind: 'box', d: { x: 3.6, y: .7, z: 4.4, r: .2, color: '#5a3a24' } },
  aa: { n: 'AA battery', kind: 'cyl', d: { dia: .57, h: 1.97, color: '#d9a21b' } },
  can: { n: 'Soda can', kind: 'cyl', d: { dia: 2.6, h: 4.83, color: '#c8302c', metal: 1 } },
  mug: { n: 'Coffee mug', kind: 'mug', d: { dia: 3.25, h: 3.8, color: '#e9e4da' } },
  quarter: { n: 'Quarter', kind: 'cyl', d: { dia: .955, h: .069, color: '#c0c4c8', metal: 1 } },
  box: { n: 'Custom box', kind: 'box', custom: 1, d: { x: 2, y: 2, z: 2, r: .04, color: '#6aa7ff' } },
  cyl: { n: 'Custom cylinder', kind: 'cyl', custom: 1, d: { dia: 2, h: 4, color: '#6aa7ff' } },
};
export const KEY_TYPES = ['key-car', 'key-ford', 'key-flip', 'key-honda', 'key-plain', 'key-house'];
export const HEAD_COLORS = ['#1c1c1f', '#2b2b30', '#3a3a40', '#4a1f22', '#1f2d44', '#23362a'];

export function objDims(o) { return { ...(OBJECTS[o.type]?.d || {}), ...(o.dims || {}) }; }
// thinnest dimension that goes into a slot
export function objInsert(o) {
  const d = objDims(o), k = OBJECTS[o.type]?.kind;
  if (k === 'key') return { t: d.bladeT, w: d.bladeW, h: d.bladeL, headT: d.headT, headW: d.headW };
  if (k === 'cyl' || k === 'mug') return { t: d.dia, w: d.dia, h: d.h, headT: d.dia, headW: d.dia };
  const arr = [d.x, d.y, d.z]; const t = Math.min(...arr);
  return { t, w: d.x, h: d.z, headT: t, headW: d.x };
}

export function nominalOf(t, w) { const m = NOMINAL.find(n => Math.abs(n[1] - t) < .02 && Math.abs(n[2] - w) < .02); return m ? m[0] : null; }
export function profileName(t, w) { return nominalOf(t, w) || `${fmt(t)} × ${fmt(w)}`; }
export function stockLabel(s) {
  if (s.kind === 'sheet') return `${s.name || 'Sheet'} · ${fmtLen(s.w)} × ${fmtLen(s.len)}`;
  return `${profileName(s.t, s.w)} × ${fmtLen(s.len)}`;
}
export function newTool(type) { const d = TOOLS[type]; const p = {}; d.p.forEach(([k, , , def]) => p[k] = def); return { id: uid('t'), type, name: d.n, p }; }
export function newStock(o = {}) { return { id: uid('s'), kind: 'board', name: '', t: 1.5, w: 3.5, len: 96, qty: 1, mat: 'spf', ...o }; }
export function newPart(o = {}) { return { id: uid('p'), name: 'Part', stock: null, t: 1.5, w: 3.5, l: 12, pos: [0, .75, 0], rot: [0, 0, 0], mat: 'spf', features: [], ...o }; }
export function newProject(name = 'Untitled') { return { id: uid('j'), name, summary: '', parts: [], objects: [], hardware: [], aiSteps: null, stepSrc: 'auto', done: {}, notes: '' }; }

export const FEAT = {
  slot: p => ({ type: 'slot', face: 'top', at: 1, width: .1875, off: 0, span: p.w, depth: Math.round(Math.min(1, p.t * .66) * 16) / 16, count: 1, spacing: 1.5, rep: 'len' }),
  hole: p => ({ type: 'hole', face: 'top', at: Math.round(p.l / 2 * 16) / 16, off: p.w / 2, dia: .375, depth: 0, count: 1, spacing: 2, rep: 'len' }),
  miter: p => ({ type: 'miter', end: 'end', angle: 45, long: 'front', bevel: 0, bevelLong: 'bottom' }),
  screw: p => ({ type: 'screw', face: 'top', at: .75, off: p.w / 2, len: 2.5, gauge: 8, kind: 'wood', count: 1, spacing: 1.5, rep: 'len', into: '' }),
};
export const FACE_NAMES = { top: 'top face', bottom: 'bottom face', front: 'front edge', back: 'back edge', start: 'left end', end: 'right end' };

export function defaultState() {
  const stock = [
    newStock({ id: 's1', t: 1.5, w: 3.5, len: 96, qty: 3, mat: 'spf' }),
    newStock({ id: 's2', t: 1.5, w: 3.5, len: 30, qty: 1, mat: 'spf', name: 'Scrap' }),
    newStock({ id: 's3', t: .75, w: 3.5, len: 96, qty: 2, mat: 'pine' }),
  ];
  const tools = GARAGE_KIT.map(newTool);
  return { v: 1, units: 'in', snap: 1 / 16, gravity: true, stock, tools, projects: [], cur: null, aiDraft: '', aiInc: { stock: 1, tools: 1, design: 1, objects: 1 } };
}
