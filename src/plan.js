import { fmt, fmtLen, frac, units, esc, parseInchList } from './util.js';
import { profileName, nominalOf, stockLabel, FACE_NAMES, TOOLS, MATERIALS } from './data.js';
import { instances, faceInfo, miterXAt, worldBox } from './geo.js';

const STD = [96, 120, 144, 192];
export const tool = (S, type) => S.tools.find(t => t.type === type);
export function pickTool(S, types, ok = () => true) { for (const ty of types) { const t = S.tools.find(x => x.type === ty && ok(x)); if (t) return t; } return null; }
export function sawKerf(S) { const t = pickTool(S, ['miter', 'table', 'circular', 'track', 'handsaw', 'jigsaw', 'bandsaw']); return t?.p?.kerf ?? .125; }

/* ============ cut plan ============ */
function compat(s, p) {
  if (Math.abs(s.t - p.t) > .03) return false;
  if (s.kind === 'sheet') return (p.l <= s.len + .001 && p.w <= s.w + .001) || (p.w <= s.len + .001 && p.l <= s.w + .001);
  return s.w >= p.w - .01 && s.len >= p.l - .001;
}
function sheetPlace(b, p, kerf) {
  const L = b.s.len, W = b.s.w;
  for (const [pl, pw] of [[p.l, p.w], [p.w, p.l]]) {
    for (const sh of b.shelves) if (pw <= sh.h + .001 && sh.x + pl <= L + .001) return { sh, x: sh.x, y: sh.y, l: pl, w: pw, newShelf: false };
    const y = b.shelves.reduce((a, s) => a + s.h + kerf, 0);
    if (y + pw <= W + .001 && pl <= L + .001) return { sh: null, x: 0, y, l: pl, w: pw, newShelf: true };
  }
  return null;
}
export function cutPlan(proj, S) {
  const kerf = sawKerf(S), inst = [];
  S.stock.forEach(s => { for (let i = 0; i < (s.qty || 0); i++) inst.push({ s, i, cuts: [], used: 0, open: false, shelves: [], virt: false }); });
  const parts = [...proj.parts].sort((a, b) => (b.l * b.w) - (a.l * a.w) || b.l - a.l);
  const virt = [];
  const tryPlace = (pool, p) => {
    let best = null, bestScore = Infinity, bestPos = null;
    for (const b of pool) {
      if (!compat(b.s, p)) continue;
      const pref = p.stock && b.s.id === p.stock ? -500 : 0;
      if (b.s.kind === 'sheet') {
        const pos = sheetPlace(b, p, kerf); if (!pos) continue;
        const score = (b.open ? 0 : 10000) + pos.y + pref; if (score < bestScore) { bestScore = score; best = b; bestPos = pos; }
      } else {
        const need = p.l + (b.cuts.length ? kerf : 0), left = b.s.len - b.used - need;
        if (left < -1e-6) continue;
        const score = (b.open ? 0 : 10000) + left + pref; if (score < bestScore) { bestScore = score; best = b; }
      }
    }
    if (!best) return false;
    if (best.s.kind === 'sheet') {
      const pos = bestPos; if (pos.newShelf) { pos.sh = { y: pos.y, h: pos.w, x: 0 }; best.shelves.push(pos.sh); }
      best.cuts.push({ p, x: pos.sh.x, y: pos.sh.y, l: pos.l, w: pos.w }); pos.sh.x += pos.l + kerf;
    } else { const start = best.used + (best.cuts.length ? kerf : 0); best.cuts.push({ p, start, len: p.l, rip: p.w < best.s.w - .02 }); best.used = start + p.l; }
    best.open = true; return true;
  };
  const unplaced = [];
  for (const p of parts) {
    if (tryPlace(inst, p)) continue;
    if (tryPlace(virt, p)) continue;
    const sheetish = p.w > 11.5 || (p.t < 1 && p.w > 7.3);
    let s;
    if (sheetish) s = { id: 'buy', kind: 'sheet', name: `${frac(p.t)}" ${p.t < .8 ? 'plywood' : 'panel'}`, t: p.t, w: 48, len: 96, mat: p.mat };
    else { const nom = NOMINAL_FIT(p); s = { id: 'buy', kind: 'board', t: nom[0], w: nom[1], len: STD.find(x => x >= p.l) || Math.ceil(p.l / 12) * 12, mat: p.mat }; }
    const b = { s, i: virt.length, cuts: [], used: 0, open: false, shelves: [], virt: true }; virt.push(b);
    if (!tryPlace([b], p)) unplaced.push(p);
  }
  const boards = inst.filter(b => b.open).concat(virt);
  boards.forEach((b, i) => { b.no = i + 1; b.waste = b.s.kind === 'sheet' ? (b.s.len * b.s.w - b.cuts.reduce((a, c) => a + c.l * c.w, 0)) : b.s.len - b.used; });
  // consumed = what you actually cut into; leftovers 12"+ (or big sheet remainders) go back on the pile
  const lumberUsed = boards.reduce((a, b) => { if (b.s.kind === 'sheet') { const hUsed = b.shelves.reduce((x, s) => x + s.h + kerf, 0); const rem = b.s.w - hUsed; return a + b.s.len * (rem >= 12 ? hUsed : b.s.w) * b.s.t; } const left = b.s.len - b.used; return a + (left >= 12 ? b.used + kerf : b.s.len) * b.s.w * b.s.t; }, 0);
  const partVol = proj.parts.reduce((a, p) => a + p.l * p.w * p.t, 0);
  const buy = {}; for (const b of virt) { const k = stockLabel(b.s); buy[k] = (buy[k] || 0) + 1; }
  return { kerf, boards, buy: Object.entries(buy), unplaced, wastePct: lumberUsed ? Math.max(0, Math.round((1 - partVol / lumberUsed) * 100)) : 0 };
}
function NOMINAL_FIT(p) { // smallest standard profile that covers the part
  const list = [[.75, 1.5], [.75, 2.5], [.75, 3.5], [.75, 5.5], [.75, 7.25], [.75, 9.25], [.75, 11.25], [1.5, 1.5], [1.5, 2.5], [1.5, 3.5], [1.5, 5.5], [1.5, 7.25], [1.5, 9.25], [1.5, 11.25], [3.5, 3.5], [3.5, 5.5], [5.5, 5.5]];
  return list.find(([t, w]) => Math.abs(t - p.t) < .03 && w >= p.w - .01) || list.find(([t, w]) => t >= p.t - .01 && w >= p.w - .01) || [p.t, p.w];
}

/* ============ helpers for text ============ */
const F = (v, d = 16) => fmt(v, d);
const deg = v => `${+(+v).toFixed(1)}°`;
const PILOT = { 6: 3 / 32, 7: 7 / 64, 8: 1 / 8, 9: 9 / 64, 10: 9 / 64, 12: 5 / 32, 14: 3 / 16 };
const CLEAR = { 6: 9 / 64, 7: 5 / 32, 8: 11 / 64, 9: 3 / 16, 10: 3 / 16, 12: 7 / 32, 14: 1 / 4 };
const pname = p => p.name || 'Part';
const profOf = p => profileName(p.t, p.w);
function nearBit(list, d) { const s = [...list].sort((a, b) => a - b); const ex = s.find(b => Math.abs(b - d) <= 1 / 64 + 1e-6); if (ex) return { bit: ex, exact: true }; const up = s.find(b => b > d); return up ? { bit: up, exact: false, over: true } : (s.length ? { bit: s[s.length - 1], exact: false, over: false } : null); }
function acrossWord(face) { return face === 'front' || face === 'back' ? 'up from the bottom face' : 'from the back edge'; }

/* ============ step generation ============ */
export function autoSteps(proj, S, plan) {
  const steps = [];
  const has = t => tool(S, t);
  const sq = has('square'), clampT = has('clamps');
  // 1. gather
  const scr = screwTotals(proj);
  steps.push({
    title: 'Gather lumber, hardware & tools', tool: null, settings: [],
    place: 'Lay every board you need on sawhorses or a flat bench. Sight down each board and set aside any that are badly bowed or twisted for the shortest parts.',
    meas: plan.boards.map(b => `Board ${b.no}: ${stockLabel(b.s)}${b.virt ? ' — BUY' : ''} → ${b.s.kind === 'sheet' ? b.cuts.length + ' parts' : b.cuts.map(c => F(c.len)).join(', ')}`),
    how: [...scr.map(s => `${s.qty} × ${s.label}`), ...(proj.hardware || []).map(h => `${h.qty || ''} × ${h.item}${h.note ? ' — ' + h.note : ''}`), `Tools: ${S.tools.map(t => t.name).join(', ') || 'none listed'}`],
    safety: 'Safety glasses and hearing protection on for every power-tool step.', check: plan.buy.length ? `You still need to buy: ${plan.buy.map(([k, n]) => n + ' × ' + k).join(', ')}` : 'Everything comes from lumber you already have.'
  });
  // 2. crosscut each board
  for (const b of plan.boards) {
    if (b.s.kind === 'sheet') { steps.push(sheetStep(S, b)); continue; }
    steps.push(crosscutStep(S, b, sq));
  }
  // 3. rips
  for (const b of plan.boards) for (const c of b.cuts || []) if (b.s.kind !== 'sheet' && (c.p.w < b.s.w - .02 || c.p.t < b.s.t - .02)) steps.push(ripStep(S, c.p, b.s));
  // 4. features per part
  for (const p of proj.parts) {
    p.features.forEach((f, i) => {
      if (f.type === 'miter' && (f.angle || f.bevel)) steps.push(miterStep(S, p, f, i));
    });
    p.features.forEach((f, i) => { if (f.type === 'slot') steps.push(slotStep(S, p, f, i)); });
    p.features.forEach((f, i) => { if (f.type === 'hole') steps.push(holeStep(S, p, f, i)); });
  }
  // 5. pocket holes
  const pockets = proj.parts.flatMap(p => p.features.map((f, i) => ({ p, f, i })).filter(x => x.f.type === 'screw' && x.f.kind === 'pocket'));
  for (const x of pockets) steps.push(pocketStep(S, x.p, x.f, x.i));
  // 6. sand
  if (has('sander')) { const gr = has('sander').p.grits || '120, 220'; steps.push({ title: 'Sand before assembly', tool: has('sander'), settings: [['Grits', gr]], place: 'Clamp each part flat (or use a sanding mat). Sand faces that will be hard to reach after assembly first.', meas: [], how: [`Work through ${gr}; keep the sander flat and moving with the grain.`, 'Break sharp edges lightly by hand. Don\'t round over faces that will be glued or that slots must stay crisp on.'], safety: 'Wear a dust mask.', check: 'Run your hand over the surface — no fuzz or scratches across the grain.' }); }
  // 7. assembly
  steps.push(...assemblySteps(S, proj, clampT));
  // 8. test fit
  if (proj.objects.length) steps.push({ title: 'Test-fit your objects', tool: null, settings: [], place: 'Place each real object where it sits in the 3D model.', meas: proj.objects.slice(0, 12).map(o => o.name || o.type), how: ['If a key/blade is tight, wrap sandpaper around a putty knife or card scraper and sand the slot walls a few strokes.', 'If it\'s loose, a strip of felt tape on one slot wall tightens it up.'], safety: '', check: 'Everything sits where the model says, with even gaps.' });
  return steps.map((s, i) => ({ ...s, id: 's' + i }));
}

function crosscutStep(S, b, sq) {
  const s = b.s, prof = profileName(s.t, s.w);
  const canMiter = t => s.w <= (t.p.maxCross || 5.5) + .01 || (t.p.maxDepth || 0) >= s.w;
  const tl = pickTool(S, ['miter'], canMiter) || pickTool(S, ['track', 'circular', 'table', 'handsaw', 'jigsaw', 'bandsaw']);
  const kerf = tl?.p?.kerf ?? .125;
  const marks = []; let cum = 0;
  b.cuts.forEach((c, k) => { cum = c.start + c.len; marks.push(`${pname(c.p)}: ${F(c.len)} long${c.p.features.some(f => f.type === 'miter' && (f.angle || f.bevel)) ? ' (cut ~1/4" long — mitered later)' : ''} → cut line at ${F(cum)} from the factory end`); });
  const settings = [], how = []; let place = '';
  const onEdge = tl?.type === 'miter' && s.w > (tl.p.maxCross || 5.5) + .01;
  switch (tl?.type) {
    case 'miter':
      settings.push(['Miter', '0°'], ['Bevel', '0°'], ['Depth stop', 'off (full depth)']);
      place = `${onEdge ? `Stand the ${prof} ON EDGE (the ${F(s.t)} face down) — it's wider than your saw's ${F(tl.p.maxCross)} flat capacity.` : `Lay the ${prof} FLAT (${F(s.w)} face down) on the saw table.`} Push the back edge tight against the fence. Support the long end level with the table (scrap blocks, a stand or a sawhorse) so it can't tip. Slide the board so the blade sits on the WASTE side of your mark — the mark stays on the piece you keep.`;
      how.push('Square off ~1/4" from the factory end first (factory ends are rarely square).', 'Measure from that fresh end, mark with a "V" and draw a square line across.', 'Lower the blade with the saw OFF to confirm the teeth are just on the waste side of the line.', 'Hold the board against the fence with your hand at least 6" from the blade, squeeze the trigger, let it reach full speed, cut, and let the blade stop before lifting.', 'Measure the next part from the new fresh end and repeat.');
      break;
    case 'circular': case 'track':
      settings.push(['Depth', F(Math.min(s.t + .25, tl.p.maxDepth || 2.375))], ['Bevel', '0°']);
      place = `Lay the ${prof} across two sawhorses (or on 2x4 sleepers on the floor) with the cut line just past a support so the offcut drops free without pinching the blade. Clamp it if it wiggles.`;
      how.push(`Hold your speed square's lip against the far edge as a fence and run the saw shoe along it.`, 'Line up the blade-side notch on the shoe (usually "0°") with the waste side of your mark.', 'Start the saw before it touches the wood, push steadily, keep your other hand on the square.');
      break;
    case 'table':
      settings.push(['Blade height', F(s.t + .125)], ['Miter gauge', '90°'], ['Rip fence', 'move it out of the way']);
      place = `Lay the board flat against the miter gauge (add a wooden face to the gauge for support). Clamp a stop block to the rip fence IN FRONT of the blade and use it only to set length — the board must not touch the fence during the cut.`;
      how.push('Set the stop block so the distance from the block to the blade\'s left teeth equals the part length.', 'Butt the end on the block, slide it forward off the block, then push through with the miter gauge.');
      break;
    case 'jigsaw': settings.push(['Base', '0°'], ['Orbital', '0 (smooth)']); place = 'Clamp the board to the bench with the cut line hanging past the edge.'; how.push('Use a speed square as a fence for the base.', 'Let the saw do the work; don\'t force it or the blade bends.'); break;
    case 'handsaw': place = 'Clamp the board to a sawhorse with the cut line just past the end.'; how.push('Start the kerf on the waste side with a few light pull strokes against your thumb knuckle.', 'Keep the saw at ~45° and check square with your speed square.'); break;
    default: place = 'You have no saw in your tool list — add one in Tools.';
  }
  return {
    title: `Crosscut board ${b.no}: ${stockLabel(s)}${b.virt ? ' (to buy)' : ''}`, tool: tl, settings, place,
    meas: [...marks, `Leftover: ${F(Math.max(0, b.waste))}`, ...(b.cuts.length > 1 ? [`Each cut eats ${F(kerf)} of blade kerf — already counted.`] : [])],
    how, safety: 'Never cross your arms or reach behind the blade. Short pieces (under ~6") — clamp them instead of holding.',
    check: 'Measure every part after cutting; it should be within 1/32" of the length shown.', board: b.no - 1
  };
}
function sheetStep(S, b) {
  const tl = pickTool(S, ['track', 'table', 'circular', 'jigsaw']);
  return {
    title: `Break down sheet ${b.no}: ${stockLabel(b.s)}${b.virt ? ' (to buy)' : ''}`, tool: tl,
    settings: tl ? [['Depth', F(b.s.t + .25)], ['Bevel', '0°']] : [],
    place: 'Lay the sheet on a sheet of rigid foam or 2x4 sleepers on the floor so both sides of every cut are supported. Good face DOWN for a circular/track saw (cleaner top edge), good face UP on a table saw.',
    meas: b.cuts.map(c => `${pname(c.p)}: ${F(c.l)} × ${F(c.w)} at ${F(c.x)} along, ${F(c.y)} across`),
    how: ['Make the long rips first (full-length strips), then crosscut the strips into parts.', tl?.type === 'circular' ? `Clamp a straight board as a guide offset by your shoe offset (${F(tl.p.shoe || 1.5)}) from the cut line.` : 'Cut on the waste side of every line.'],
    safety: 'Support the offcut so it doesn\'t sag and pinch the blade.', check: 'Check each part for square by measuring both diagonals — they should match.', board: b.no - 1
  };
}
function ripStep(S, p, s) {
  const needW = p.w < s.w - .02, needT = p.t < s.t - .02;
  const tl = pickTool(S, ['table', 'bandsaw', 'track', 'circular', 'jigsaw', 'handsaw']);
  const settings = [], how = []; let place = '';
  const target = needW ? p.w : p.t, thick = needW ? s.t : s.w;
  switch (tl?.type) {
    case 'table': settings.push(['Fence', `${F(target, 32)} (to the blade teeth)`], ['Blade height', F(thick + .125)], ['Bevel', '0°']); place = `Stand to the left of the blade. Put the ${pname(p)} flat on the table with its straightest edge against the fence.`; how.push('Measure the fence setting from the fence to a tooth that leans TOWARD the fence.', 'Make a test rip on scrap and measure; adjust.', 'Feed steadily, keep it tight to the fence, finish the last 8" with a push stick. Riving knife on.'); break;
    case 'bandsaw': settings.push(['Fence', F(target, 32)], ['Guide height', '1/4" above the wood']); place = 'Straightest edge against the fence.'; how.push('Feed slowly; push stick at the end.'); break;
    case 'circular': case 'track': settings.push(['Depth', F(thick + .25)], ['Guide offset', `${F(target)} + ${F(tl.p.shoe || 1.5)} (shoe) = ${F(target + (tl.p.shoe || 1.5))}`]); place = 'Clamp the board on sawhorses with a sacrificial board under it. Clamp a straight board on top as a guide.'; how.push(`Measure YOUR saw: distance from the edge of the shoe to the blade (entered as ${F(tl.p.shoe || 1.5)}).`, 'Run the shoe tight along the guide for the full length.'); break;
    default: place = 'Clamp securely, cut slightly wide and sand/plane to the line.';
  }
  return { title: `Rip ${pname(p)} to ${needW ? 'width ' + F(p.w) : 'thickness ' + F(p.t)}`, tool: tl, settings, place, meas: [`Final ${needW ? 'width' : 'thickness'}: ${F(target, 32)}`, `Starting from ${profileName(s.t, s.w)} (${F(needW ? s.w : s.t)})`], how, safety: 'Never rip freehand. Keep hands out of the blade path.', check: `Measure at both ends and the middle: ${F(target, 32)}.`, partId: p.id };
}
function miterStep(S, p, f, fi) {
  const a = +f.angle || 0, b = +f.bevel || 0;
  const okM = t => a <= (t.p.maxMiter || 50) && b <= (t.p.maxBevel || 45) && (p.w <= (t.p.maxCross || 5.5) || t.p.sliding);
  const tl = pickTool(S, ['miter'], okM) || pickTool(S, ['table', 'circular', 'track', 'jigsaw', 'handsaw']);
  const endName = f.end === 'start' ? 'left' : 'right';
  const longEdge = f.long === 'back' ? 'back edge' : 'front edge';
  const settings = [], how = []; let place = '';
  const shortBy = Math.tan(a * Math.PI / 180) * p.w;
  switch (tl?.type) {
    case 'miter':
      settings.push(['Miter', a ? `${deg(a)} ${f.end === 'start' ? (f.long === 'back' ? 'left' : 'right') : (f.long === 'front' ? 'left' : 'right')}` : '0°'], ['Bevel', b ? `${deg(b)} (blade tilted)` : '0°']);
      place = `Lay ${pname(p)} flat with its top face UP and its back edge against the fence, ${endName} end toward the blade.`;
      how.push(`Unlock the miter table and swing it to ${deg(a)} (use the detent if your saw has one at that angle), then lock it.`, ...(b ? [`Unlock the bevel and tilt the blade to ${deg(b)}, lock it.`] : []), `Mark the long point: ${F(p.l)} measured along the ${longEdge}.`, `The opposite edge will be ${F(shortBy)} shorter.`, 'Cut a test piece of scrap first and check the angle with your speed square.');
      break;
    case 'table': settings.push(['Miter gauge', deg(a)], ['Blade tilt', deg(b)], ['Blade height', F(p.t + .125)]); place = `Hold ${pname(p)} against the miter gauge face, ${endName} end toward the blade.`; how.push('Use a clamp or sandpaper on the gauge face to stop creep at steep angles.'); break;
    case 'circular': case 'track': settings.push(['Bevel', deg(b)], ['Depth', F(p.t + .25)], ['Speed square', `pivot set to ${deg(a)}`]); place = `Clamp ${pname(p)} on sawhorses, top face up.`; how.push(`Hold the speed square's pivot corner on the edge and rotate until the ${deg(a)} mark meets the edge; run the shoe along the square.`, `Long point is on the ${longEdge}.`); break;
    default: settings.push(['Angle', deg(a)]); place = 'Clamp securely.'; how.push('Lay out the angle with a speed square and cut on the waste side.');
  }
  return { title: `Miter the ${endName} end of ${pname(p)} — ${deg(a)}${b ? ' / bevel ' + deg(b) : ''}`, tool: tl, settings, place, meas: [`Long point at ${F(p.l)} on the ${longEdge}`, `Short point ${F(p.l - shortBy)}`], how, safety: 'Angled cuts want to pull the board — hold it firmly or clamp it to the fence.', check: 'Dry-fit against the mating part; close any gap by shaving the long point.', partId: p.id, feat: fi };
}
function classify(p, f) {
  const fi = faceInfo(p, f.face);
  const o0 = f.off <= .01, o1 = f.off + f.span >= fi.lim - .01, a0 = f.at <= .01, a1 = f.at + f.width >= p.l - .01;
  const through = f.depth >= fi.dlim - .001;
  if (o0 && o1) return { kind: 'cross', through, fi };
  if (a0 && a1) return { kind: 'groove', through, fi };
  if (o0 || o1) return { kind: 'notch', through, fi };
  return { kind: 'stopped', through, fi };
}
function slotPositions(p, f) {
  return instances(f).map(({ a, o }, i) => f.rep === 'across' ? `#${i + 1}: ${F(o, 32)} → ${F(o + f.span, 32)} ${acrossWord(f.face)}` : `#${i + 1}: ${F(a, 32)} → ${F(a + f.width, 32)} from the left end`);
}
function slotStep(S, p, f, fi) {
  const { kind, through, fi: face } = classify(p, f);
  const d = Math.min(f.depth, face.dlim), W = f.width, n = instances(f).length;
  const ts = tool(S, 'table'), ms = tool(S, 'miter'), cs = tool(S, 'circular') || tool(S, 'track'), rt = tool(S, 'router'), hs = tool(S, 'handsaw'), js = tool(S, 'jigsaw'), bs = tool(S, 'bandsaw'), ch = tool(S, 'chisel'), mt = tool(S, 'multitool'), dr = tool(S, 'drillpress') || tool(S, 'drill');
  const bits = rt ? parseInchList(rt.p.bits) : []; const exact = bits.find(b => Math.abs(b - W) <= 1 / 64); const fitB = bits.filter(b => b <= W + 1 / 128).sort((a, b) => b - a)[0];
  const tsOk = ts && d <= (ts.p.maxDepth || 3);
  const msOk = ms && ms.p.depthStop && (f.span <= (ms.p.maxCross || 5.5) || ms.p.sliding);
  let method;
  if (kind === 'cross') method = (ts && tsOk && ts.p.dado && W <= ts.p.dadoMax && W > ts.p.kerf * 1.3) ? 'table' : (exact ? 'router' : tsOk ? 'table' : msOk ? 'miter' : fitB ? 'router' : cs ? 'circular' : hs ? 'handsaw' : mt ? 'multitool' : js ? 'jigsaw' : null);
  else if (kind === 'groove') method = exact ? 'router-groove' : tsOk ? 'table-groove' : fitB ? 'router-groove' : cs ? 'circular-groove' : mt ? 'multitool' : null;
  else if (kind === 'notch') method = through ? (bs ? 'band' : js ? 'jig-notch' : hs ? 'handsaw' : mt ? 'multitool' : null) : (fitB && rt ? 'router-plunge' : hs && ch ? 'handsaw' : mt ? 'multitool' : dr && ch ? 'drill-chisel' : null);
  else method = through ? (js && dr ? 'jig-through' : fitB ? 'router-plunge' : dr && ch ? 'drill-chisel' : mt ? 'multitool' : null) : (fitB && rt?.p?.plunge ? 'router-plunge' : dr && ch ? 'drill-chisel' : mt ? 'multitool' : fitB ? 'router-plunge' : null);
  const faceUp = FACE_NAMES[f.face];
  const settings = [], how = []; let place = '', tl = null, passes = [];
  const kerfPasses = (k) => { if (W <= k + .003) return [0]; const m = Math.ceil((W - k) / (k * .85)); const arr = []; for (let i = 0; i <= m; i++) arr.push(i * (W - k) / m); return arr; };
  const firstA = instances(f)[0];
  const depthTxt = through ? 'all the way through' : F(d, 32);
  switch (method) {
    case 'table': {
      tl = ts; const dado = ts.p.dado && W <= ts.p.dadoMax && W > ts.p.kerf * 1.3;
      const k = dado ? W : ts.p.kerf; passes = dado ? [0] : kerfPasses(k);
      settings.push(['Blade height', through ? F(d + .125) : F(d, 32)], ['Miter gauge', '90°'], ...(dado ? [['Dado width', F(W, 32)]] : [['Passes per slot', String(passes.length)]]));
      place = `Flip ${pname(p)} so its ${faceUp} faces DOWN on the table (a table saw cuts from below). Hold the back edge against the miter gauge — screw a scrap 2x4 to the gauge as a taller backer so the blade exits into it. Your slot lines must be on the edge you can see.`;
      how.push(`Mark both sides of every slot on the face, then carry the lines around onto the visible edge with a square.`, `Set blade height to ${F(d, 32)}: measure from the table to the top of a tooth at the highest point, then cut a test notch in scrap and check it with a ruler.`);
      if (passes.length === 1) how.push(dado ? 'One pass per slot with the dado stack.' : `Your blade kerf (${F(k, 32)}) matches the slot — one pass per slot.`);
      else how.push(`For each slot: pass 1 — left side of the teeth kisses the slot's LEFT line. Last pass — right side of the teeth kisses the RIGHT line.${passes.length > 2 ? ` Then nibble the ${passes.length - 2} middle pass${passes.length > 3 ? 'es' : ''}.` : ''}`, `Blade-left-teeth positions from the left end for slot 1: ${passes.map(x => F(firstA.a + x, 32)).join(', ')}${n > 1 ? ` — add ${F(f.spacing, 32)} for each next slot.` : ''}`);
      if (n > 1 && f.rep !== 'across') how.push(`Speed tip: clamp a stop block to the miter-gauge backer. Cut the same pass on all ${n} slots using a ${F(f.spacing, 32)} spacer block between the stop and the board, then move to the next pass.`);
      break;
    }
    case 'miter': {
      tl = ms; passes = kerfPasses(ms.p.kerf);
      settings.push(['Miter', '0°'], ['Bevel', '0°'], ['Depth stop', `teeth stop ${F(d, 32)} below the top`], ['Passes per slot', String(passes.length)]);
      place = `Lay ${pname(p)} with its ${faceUp} UP and its back edge against the fence. Put a 3/4" scrap between the board and the fence so the blade reaches full depth at the back of the board.`;
      how.push(`Draw a depth line ${F(d, 32)} down on both edges. With the saw unplugged, lower the blade next to the board and turn the depth-stop screw until the lowest tooth sits on the line. Lock the nut.`, `Make a test cut on scrap and measure the depth.`, `For each slot: first kerf with the blade's left teeth on the LEFT line, last kerf with the right teeth on the RIGHT line${passes.length > 2 ? `, then ${passes.length - 2} in the middle` : ''}.`, `Blade-left-teeth positions for slot 1: ${passes.map(x => F(firstA.a + x, 32)).join(', ')}${n > 1 ? `; add ${F(f.spacing, 32)} per slot.` : ''}`, ...(ch ? ['Pare the bottom flat with a chisel narrower than the slot, bevel up.'] : []));
      break;
    }
    case 'router': case 'router-groove': case 'router-plunge': {
      tl = rt; const bit = method === 'router-plunge' ? fitB : (exact || fitB); const depthPasses = Math.max(1, Math.ceil(d / (rt.p.pass || .25)));
      const dlist = Array.from({ length: depthPasses }, (_, i) => F(d * (i + 1) / depthPasses, 32));
      const offset = (rt.p.base || 6) / 2 - bit / 2;
      settings.push(['Bit', `${F(bit, 64)} straight`], ['Depth passes', dlist.join(' → ')], ['Guide offset', `${F(offset, 32)} from the slot edge`], ['Speed', bit <= .5 ? 'high (≈22,000 rpm)' : 'medium (≈18,000 rpm)']);
      place = `Clamp ${pname(p)} ${faceUp} up. ${p.w < 6 ? 'Clamp scrap pieces of the same thickness on both sides (or gang several parts together) so the router base sits flat.' : ''}`;
      how.push(`Clamp a straight board (or your speed square for short cross slots) parallel to the slot, ${F(offset, 32)} away from the slot's ${bit < W - 1 / 64 ? 'first' : ''} edge (half your ${F(rt.p.base || 6)} base minus half the bit).`, bit < W - 1 / 64 ? `Bit is ${F(bit, 64)} and the slot is ${F(W, 32)}: rout along the first edge, then move the guide ${F(W - bit, 32)} and rout again.` : 'Bit matches the slot width — one path per slot.', `Rout in ${depthPasses} depth step${depthPasses > 1 ? 's' : ''}: ${dlist.join(', ')}.`, 'Feed so the bit pulls the base INTO the guide (left-to-right when the guide is behind the router).', ...(method === 'router-plunge' ? ['Clamp stop blocks at both ends of the slot so the plunge can\'t overshoot.', `Router leaves rounded ends (radius ${F(bit / 2, 32)}) — square them with a chisel if needed.`] : []));
      break;
    }
    case 'table-groove': {
      tl = ts; passes = kerfPasses(ts.p.kerf);
      settings.push(['Blade height', F(d, 32)], ['Fence (first pass)', `${F(f.off, 32)} from fence to blade`], ['Passes', String(passes.length)]);
      place = `${pname(p)} ${faceUp} DOWN, back edge against the rip fence.`;
      how.push(`Fence positions (fence → nearest teeth): ${passes.map(x => F(f.off + x, 32)).join(', ')}.`, 'Feed full length with a push stick; hold it flat with a featherboard if you have one.');
      break;
    }
    case 'circular': case 'circular-groove': {
      tl = cs; settings.push(['Depth', F(d, 32)], ['Bevel', '0°'], ['Kerf spacing', '≈1/8"']);
      place = `Clamp ${pname(p)} ${faceUp} up to the bench. Clamp scrap of the same thickness tight on both sides so the shoe has a flat surface.`;
      how.push(`Set blade depth to ${F(d, 32)} — check with a ruler from the shoe to a tooth.`, `Use a speed square as a fence for each kerf: first on the left line, last on the right line, then every ~1/8" between.`, 'Knock the thin fins out with a chisel or flat screwdriver and pare the bottom flat.');
      break;
    }
    case 'handsaw': {
      tl = hs; settings.push(['Depth line', F(d, 32)]); place = `Clamp ${pname(p)} ${faceUp} up.`; how.push('Mark the depth line on both edges.', 'Saw down both slot lines (on the waste side) to the depth line; add a few kerfs in between.', ch ? 'Chop out the waste with a chisel, bevel down, then pare flat bevel up.' : 'Clean out with a sharp utility knife and sandpaper on a thin stick.'); break;
    }
    case 'jig-notch': case 'band': {
      tl = method === 'band' ? bs : js; place = `Clamp ${pname(p)} with the notch overhanging the bench.`; how.push('Cut both side lines into the corner, then curve in to remove the waste, then square up the corner.'); break;
    }
    case 'jig-through': {
      tl = js; const bitd = dr ? (parseInchList(dr.p.bits).filter(b => b <= Math.min(W, f.span)).sort((a, b) => b - a)[0] || .375) : .375; settings.push(['Starter hole', F(bitd, 32)], ['Base', '0°']); place = `Clamp ${pname(p)} ${faceUp} up with a scrap underneath.`; how.push(`Drill a ${F(bitd, 32)} hole inside each corner (touching both lines).`, 'Drop the jigsaw blade in a hole and cut line-to-line; file the corners square.'); break;
    }
    case 'drill-chisel': {
      tl = dr; const bitd = parseInchList(dr.p.bits).filter(b => b <= W).sort((a, b) => b - a)[0] || W; settings.push(['Bit', F(bitd, 64)], ['Depth', depthTxt]); place = `Clamp ${pname(p)} ${faceUp} up.`; how.push(`Wrap tape on the bit ${F(d, 32)} from the tip as a depth flag.`, 'Drill a row of overlapping holes inside the lines.', ch ? 'Pare the walls straight with a chisel.' : 'Clean up with a file.'); break;
    }
    case 'multitool': { tl = mt; place = `Clamp ${pname(p)} ${faceUp} up.`; how.push('Plunge straight down on each line to the depth mark, then clear the middle.'); break; }
    default: place = 'Add a saw, router or drill + chisel in Tools so I can plan this cut.';
  }
  const title = `${kind === 'groove' ? 'Groove' : kind === 'cross' ? (n > 1 ? `${n} slots` : 'Slot') : kind === 'notch' ? 'Notch' : (n > 1 ? `${n} stopped slots` : 'Stopped slot')} in ${pname(p)} — ${F(W, 32)} wide × ${depthTxt} deep`;
  return { title, tool: tl, settings, place, meas: [`On the ${faceUp}, measured from the left end:`, ...slotPositions(p, f), `Width ${F(W, 32)} · depth ${depthTxt} · across ${F(f.span)} (${F(f.off)} ${acrossWord(f.face)})`], how, safety: method?.startsWith('table') ? 'The blade guard can\'t be used for non-through cuts — go slow and keep hands 6" away. Never stand directly behind the blade.' : 'Clamp the work; keep both hands on the tool.', check: 'Slide the real object (or a scrap) into the first slot before cutting the rest.', partId: p.id, feat: fi };
}
function holeStep(S, p, f, fi) {
  const tl = tool(S, 'drillpress') || tool(S, 'drill');
  const face = faceInfo(p, f.face); const through = !f.depth || f.depth >= face.dlim - .001;
  const bits = tl ? [...parseInchList(tl.p.bits), ...parseInchList(tl.p.spade || tl.p.forstner)] : [];
  const nb = nearBit(bits, f.dia);
  const settings = [['Bit', nb ? `${F(nb.bit, 64)}${nb.exact ? '' : ' (closest you have)'}` : F(f.dia, 64)], ['Depth', through ? 'through' : F(f.depth, 32)]];
  if (tl?.type === 'drillpress') settings.push(['Speed', f.dia > .5 ? 'slow (≈500 rpm)' : 'medium (≈1500 rpm)']);
  const pos = instances(f).map(({ a, o }, i) => f.face === 'start' || f.face === 'end' ? `#${i + 1}: ${F(a)} up from bottom, ${F(o)} from back edge` : `#${i + 1}: ${F(a, 32)} from the left end, ${F(o, 32)} ${acrossWord(f.face)}`);
  const how = ['Mark each center with an awl so the bit doesn\'t wander.'];
  if (tl?.type === 'drillpress') how.push('Set the depth stop' + (through ? ' so the bit goes 1/8" into a scrap backer.' : ` to ${F(f.depth, 32)}.`), 'Clamp the part to the table or against a fence.');
  else how.push(through ? 'Clamp a scrap under the part so the exit doesn\'t splinter, or stop when the tip pokes through and finish from the other side.' : `Wrap painter\'s tape on the bit ${F(f.depth, 32)} from the cutting edge (not the tip) as a depth flag.`, 'Keep the drill plumb — stand a speed square next to the bit as a guide.');
  if (nb && !nb.exact) how.push(nb.over ? `You don't have a ${F(f.dia, 64)} bit; ${F(nb.bit, 64)} makes the hole ${F(nb.bit - f.dia, 64)} oversize.` : `Your largest bit is ${F(nb.bit, 64)} — enlarge with a file/rasp or add a bigger bit.`);
  return { title: `Drill ${instances(f).length} × ${F(f.dia, 64)} hole${instances(f).length > 1 ? 's' : ''} in ${pname(p)}`, tool: tl, settings, place: `Lay ${pname(p)} ${FACE_NAMES[f.face]} up, clamped down.`, meas: pos, how, safety: f.dia >= .75 ? 'Large bits grab — brace the drill with two hands, clamp the part.' : 'Clamp small parts; never hold them by hand on a drill press.', check: 'Test with the bolt/dowel/object that goes in.', partId: p.id, feat: fi };
}
function pocketStep(S, p, f, fi) {
  const tl = tool(S, 'pocket') || tool(S, 'drill');
  const set = p.t >= 1.4 ? '1 1/2"' : p.t >= .7 ? '3/4"' : '1/2"';
  const screw = p.t >= 1.4 ? '2 1/2" coarse-thread' : p.t >= .7 ? '1 1/4" coarse-thread' : '1" fine';
  return { title: `Drill pocket holes in ${pname(p)}`, tool: tl, settings: [['Jig thickness', set], ['Drill collar', set + ' setting'], ['Screws', screw]], place: `Clamp the jig to the ${FACE_NAMES[f.face]} of ${pname(p)} at each hole location; pocket holes go on the hidden face.`, meas: instances(f).map(({ a, o }, i) => `#${i + 1}: ${F(a)} from left end, ${F(o)} ${acrossWord(f.face)}`), how: ['Set the stop collar on the stepped bit using the jig\'s gauge.', 'Drill at full speed, push until the collar hits the guide.'], safety: 'Keep fingers clear of the jig opening.', check: 'Hole exits through the end/edge you\'re joining.', partId: p.id, feat: fi };
}
function screwTotals(proj) {
  const m = {}; for (const p of proj.parts) for (const f of p.features) if (f.type === 'screw') { const k = `#${f.gauge} × ${frac(f.len)}" ${f.kind === 'pocket' ? 'pocket-hole' : f.kind === 'deck' ? 'deck' : f.kind === 'lag' ? 'lag' : 'wood'} screws`; m[k] = (m[k] || 0) + instances(f).length; }
  return Object.entries(m).map(([label, qty]) => ({ label, qty }));
}
export { screwTotals };
function relation(pb, pa) {
  const A = worldBox('part', pa.id), B = worldBox('part', pb.id); if (!A || !B) return null;
  const ov = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > .05;
  const oX = ov(A.min.x, A.max.x, B.min.x, B.max.x), oY = ov(A.min.y, A.max.y, B.min.y, B.max.y), oZ = ov(A.min.z, A.max.z, B.min.z, B.max.z);
  const t = .08; let rel = null;
  if (Math.abs(B.min.y - A.max.y) < t && oX && oZ) rel = 'on top of'; else if (Math.abs(B.max.y - A.min.y) < t && oX && oZ) rel = 'underneath';
  else if (Math.abs(B.min.x - A.max.x) < t && oY && oZ) rel = 'against the right end of'; else if (Math.abs(B.max.x - A.min.x) < t && oY && oZ) rel = 'against the left end of';
  else if (Math.abs(B.min.z - A.max.z) < t && oX && oY) rel = 'against the front of'; else if (Math.abs(B.max.z - A.min.z) < t && oX && oY) rel = 'against the back of';
  else if (oX && oY && oZ) rel = 'overlapping (check your model!)';
  if (!rel) return null;
  return { rel, dx: B.min.x - A.min.x, dy: B.min.y - A.min.y, dz: B.min.z - A.min.z };
}
function assemblySteps(S, proj, clampT) {
  if (proj.parts.length < 2 && !proj.parts.some(p => p.features.some(f => f.type === 'screw'))) return [];
  const out = []; const placed = [];
  const order = [...proj.parts].sort((a, b) => { const A = worldBox('part', a.id), B = worldBox('part', b.id); return (A?.min.y ?? 0) - (B?.min.y ?? 0) || (A?.min.x ?? 0) - (B?.min.x ?? 0); });
  const drv = tool(S, 'impact') || tool(S, 'drill'); const dr = tool(S, 'drill');
  const bits = dr ? parseInchList(dr.p.bits) : [];
  order.forEach((p, idx) => {
    let place, meas = [];
    if (!idx) place = `Set ${pname(p)} on a flat bench as the base. Everything else is measured off it (front view = looking at the front of the model).`;
    else {
      let r = null, ref = null; for (const q of placed) { r = relation(p, q); if (r) { ref = q; break; } }
      if (r) { place = `Put ${pname(p)} ${r.rel} ${pname(ref)}.`; meas.push(`Its left end sits ${F(Math.abs(r.dx))} ${r.dx >= 0 ? 'right of' : 'left of'} ${pname(ref)}'s left end`, `Its back sits ${F(Math.abs(r.dz))} ${r.dz >= 0 ? 'in front of' : 'behind'} ${pname(ref)}'s back`, ...(Math.abs(r.dy) > .05 ? [`Its bottom is ${F(Math.abs(r.dy))} ${r.dy >= 0 ? 'above' : 'below'} ${pname(ref)}'s bottom`] : [])); }
      else place = `Position ${pname(p)} as shown in the 3D model (tap "Show in 3D").`;
    }
    placed.push(p);
    const screws = p.features.map((f, i) => ({ f, i })).filter(x => x.f.type === 'screw');
    const how = [];
    if (idx && clampT) how.push(`Clamp ${pname(p)} in position so it can't shift while you drive screws.`);
    if (idx) how.push('Optional: a thin bead of wood glue on the mating faces makes the joint much stronger.');
    const settings = [];
    for (const { f } of screws) {
      const into = proj.parts.find(q => q.id === f.into);
      if (f.kind === 'pocket') { how.push(`Drive ${instances(f).length} pocket screws (${f.len}") through the pocket holes${into ? ' into ' + pname(into) : ''}. Clamp flush first.`); continue; }
      const pil = PILOT[f.gauge] || 1 / 8, clr = CLEAR[f.gauge] || 11 / 64; const pb = nearBit(bits, pil), cb = nearBit(bits, clr);
      settings.push(['Pilot bit', F(pb?.bit || pil, 64)], ['Clearance bit', F(cb?.bit || clr, 64)]);
      how.push(`${instances(f).length} × #${f.gauge} × ${frac(f.len)}" screws through the ${FACE_NAMES[f.face]}${into ? ' into ' + pname(into) : ''}:`, ...instances(f).map(({ a, o }, i) => `   • ${F(a)} from the left end, ${F(o)} ${acrossWord(f.face)}`), `Drill a ${F(cb?.bit || clr, 64)} clearance hole through ${pname(p)}, then a ${F(pb?.bit || pil, 64)} pilot into the next part (in hardwood go 1/64" bigger).`, tool(S, 'drill')?.p?.countersink ? 'Countersink each hole so the head sits flush.' : 'Drive until the head is just flush — stop before it crushes the wood.');
      if (f.len > p.t + .5 && into && f.len > p.t + into.t) how.push(`⚠ ${frac(f.len)}" is longer than both pieces together (${F(p.t + into.t)}) — it will poke through.`);
    }
    if (drv && screws.length) settings.push(['Driver', drv.type === 'impact' ? 'impact, low speed to start' : 'drill clutch ≈ 8–12']);
    if (idx || screws.length) out.push({ title: idx ? `Attach ${pname(p)}` : `Start assembly: ${pname(p)}`, tool: screws.length ? drv : (clampT || null), settings, place, meas, how, safety: 'Keep your free hand out of the screw\'s path in case the bit slips.', check: `Check square with your speed square${tool(S, 'level') ? ' and level' : ''} before the glue sets.`, partId: p.id });
  });
  return out;
}

export function mapAISteps(proj, S) {
  return (proj.aiSteps || []).map((s, i) => {
    const tl = S.tools.find(t => t.id === s.tool) || S.tools.find(t => t.type === s.tool) || S.tools.find(t => (t.name || '').toLowerCase() === String(s.tool || '').toLowerCase()) || (s.tool ? { name: String(s.tool), type: 'x' } : null);
    const part = proj.parts.find(p => p.id === s.part || p.name === s.part);
    return { id: 'a' + i, title: s.title || `Step ${i + 1}`, tool: tl, settings: Object.entries(s.settings || {}).map(([k, v]) => [k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()), String(v)]), place: s.placement || '', meas: [].concat(s.measurements || []), how: [].concat(s.instructions || []), safety: s.safety || '', check: s.check || '', partId: part?.id, feat: Number.isInteger(s.feature) ? s.feature : undefined };
  });
}

/* ============ SVG diagrams ============ */
const C = { wood: '#e0c08e', woodS: '#8a6638', cut: '#2b1d12', hi: '#f2a541', txt: '#cfc8bd', dim: '#8fb8d8' };
export function partSVG(p, hi = -1, W = 340) {
  const pad = 16, lab = Math.max(14, W / 28); const sc = Math.min((W - 2 * pad) / Math.max(p.l, .1), W * .3 / Math.max(p.w, .1), W * .16 / Math.max(p.t, .1));
  const L = p.l * sc, TW = p.w * sc, TT = Math.max(p.t * sc, 4); const gap = Math.max(34, W / 15); const y0 = pad + lab, y1 = y0 + TW + gap;
  const H = y1 + TT + 30 + W / 25; const X = x => pad + x * sc;
  const mit = p.features.filter(f => f.type === 'miter' && (f.angle || f.bevel));
  const endX = (side, y, z) => { const f = mit.find(m => (m.end === 'start') === (side === 's')); return f ? miterXAt(p, f, y, z) : (side === 's' ? 0 : p.l); };
  let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif" font-size="10">`;
  const fs = Math.max(10, W / 40); s = s.replace('font-size="10"', `font-size="${fs}"`);
  s += `<text x="${W - pad}" y="${pad + 2}" fill="${C.txt}" font-weight="700" letter-spacing=".08em" text-anchor="end">TOP VIEW</text>`;
  s += `<polygon points="${X(endX('s', p.t, 0))},${y0} ${X(endX('e', p.t, 0))},${y0} ${X(endX('e', p.t, p.w))},${y0 + TW} ${X(endX('s', p.t, p.w))},${y0 + TW}" fill="${C.wood}" stroke="${C.woodS}"/>`;
  s += `<text x="${W - pad}" y="${y1 - 8}" fill="${C.txt}" font-weight="700" letter-spacing=".08em" text-anchor="end">FRONT VIEW</text>`;
  s += `<polygon points="${X(endX('s', p.t, p.w))},${y1} ${X(endX('e', p.t, p.w))},${y1} ${X(endX('e', 0, p.w))},${y1 + TT} ${X(endX('s', 0, p.w))},${y1 + TT}" fill="${C.wood}" stroke="${C.woodS}"/>`;
  p.features.forEach((f, i) => {
    const isHi = i === hi, col = isHi ? C.hi : C.cut;
    for (const { a, o } of instances(f)) {
      if (f.type === 'slot') {
        if (f.face === 'top' || f.face === 'bottom') {
          s += `<rect x="${X(a)}" y="${y0 + o * sc}" width="${Math.max(f.width * sc, 1)}" height="${Math.min(f.span, p.w - o) * sc}" fill="${col}" opacity="${f.face === 'bottom' ? .45 : .9}"/>`;
          const d = Math.min(f.depth, p.t); const yy = f.face === 'top' ? y1 : y1 + TT - d * sc;
          s += `<rect x="${X(a)}" y="${yy}" width="${Math.max(f.width * sc, 1)}" height="${d * sc}" fill="${col}" opacity=".55"/>`;
        } else {
          s += `<rect x="${X(a)}" y="${y1 + (p.t - o - Math.min(f.span, p.t - o)) * sc}" width="${Math.max(f.width * sc, 1)}" height="${Math.min(f.span, p.t - o) * sc}" fill="${col}" opacity="${f.face === 'back' ? .45 : .9}"/>`;
          const d = Math.min(f.depth, p.w); const yy = f.face === 'front' ? y0 + TW - d * sc : y0;
          s += `<rect x="${X(a)}" y="${yy}" width="${Math.max(f.width * sc, 1)}" height="${d * sc}" fill="${col}" opacity=".4"/>`;
        }
      } else if (f.type === 'hole' || f.type === 'screw') {
        const r = f.type === 'hole' ? Math.max(f.dia / 2 * sc, 1.5) : 2.6;
        let cx, cy;
        if (f.face === 'top' || f.face === 'bottom') { cx = X(a); cy = y0 + o * sc; }
        else if (f.face === 'front' || f.face === 'back') { cx = X(a); cy = y1 + (p.t - o) * sc; }
        else { cx = X(f.face === 'start' ? 0 : p.l); cy = y0 + o * sc; }
        s += f.type === 'hole' ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" ${f.face === 'bottom' || f.face === 'back' ? 'opacity=".5"' : ''}/>` : `<g stroke="${isHi ? C.hi : '#55606b'}" stroke-width="1.4"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#c7ccd3"/><path d="M${cx - 1.8} ${cy}h3.6M${cx} ${cy - 1.8}v3.6"/></g>`;
      }
    }
    if (f.type === 'miter' && isHi) { const side = f.end === 'start' ? 's' : 'e'; s += `<line x1="${X(endX(side, p.t, 0))}" y1="${y0}" x2="${X(endX(side, p.t, p.w))}" y2="${y0 + TW}" stroke="${C.hi}" stroke-width="3"/>`; }
  });
  // dims
  const yd = y1 + TT + 12 + W / 60;
  s += `<g stroke="${C.dim}" fill="${C.dim}"><line x1="${X(0)}" y1="${yd}" x2="${X(p.l)}" y2="${yd}"/><line x1="${X(0)}" y1="${yd - 4}" x2="${X(0)}" y2="${yd + 4}"/><line x1="${X(p.l)}" y1="${yd - 4}" x2="${X(p.l)}" y2="${yd + 4}"/></g>`;
  s += `<text x="${X(p.l / 2)}" y="${yd + W / 34}" fill="${C.dim}" text-anchor="middle">${esc(fmt(p.l))} long · ${esc(fmt(p.w))} wide · ${esc(fmt(p.t))} thick</text>`;
  const f = p.features[hi];
  if (f && (f.type === 'slot' || f.type === 'hole' || f.type === 'screw') && !(f.face === 'start' || f.face === 'end') && f.rep !== 'across') {
    const a = f.at, yy = y0 - 6; s += `<g stroke="${C.hi}" fill="${C.hi}"><line x1="${X(0)}" y1="${yy}" x2="${X(a)}" y2="${yy}"/><line x1="${X(a)}" y1="${yy - 3}" x2="${X(a)}" y2="${yy + 3}"/></g><text x="${X(a / 2)}" y="${yy - 3}" fill="${C.hi}" text-anchor="middle" font-weight="700">${esc(fmt(a, 32))}</text>`;
    if (instances(f).length > 1) s += `<text x="${X(a + f.spacing)}" y="${yy - 3}" fill="${C.hi}" font-weight="700">+${esc(fmt(f.spacing, 32))} each</text>`;
  }
  return s + '</svg>';
}
export function boardSVG(b, W = 340) {
  const pad = 10, H = b.s.kind === 'sheet' ? Math.round((W - 2 * pad) * b.s.w / b.s.len) + 2 * pad : 54, sc = (W - 2 * pad) / b.s.len;
  const hues = ['#e7c48c', '#d8a96a', '#efd3a3', '#c99a5e', '#e2b77d', '#f0cf98'];
  let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif" font-size="9">`;
  s += `<defs><pattern id="hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="6" stroke="#5a4a3a" stroke-width="2"/></pattern></defs>`;
  if (b.s.kind === 'sheet') {
    s += `<rect x="${pad}" y="${pad}" width="${b.s.len * sc}" height="${b.s.w * sc}" fill="url(#hatch)" stroke="#6b5a48"/>`;
    b.cuts.forEach((c, i) => { s += `<rect x="${pad + c.x * sc}" y="${pad + c.y * sc}" width="${c.l * sc}" height="${c.w * sc}" fill="${hues[i % 6]}" stroke="#6b4a26"/>`; if (c.l * sc > 30) s += `<text x="${pad + (c.x + c.l / 2) * sc}" y="${pad + (c.y + c.w / 2) * sc + 3}" text-anchor="middle" fill="#2b1d12">${esc((c.p.name || '').slice(0, 14))}</text>`; });
  } else {
    const bh = 26, y = 8; s += `<rect x="${pad}" y="${y}" width="${b.s.len * sc}" height="${bh}" fill="url(#hatch)" stroke="#6b5a48" rx="2"/>`;
    b.cuts.forEach((c, i) => { const x = pad + c.start * sc, w = c.len * sc; s += `<rect x="${x}" y="${y}" width="${w}" height="${bh}" fill="${hues[i % 6]}" stroke="#6b4a26"/>`; if (w > 26) s += `<text x="${x + w / 2}" y="${y + 11}" text-anchor="middle" fill="#2b1d12" font-weight="700">${esc((c.p.name || '').slice(0, Math.max(3, Math.floor(w / 6))))}</text><text x="${x + w / 2}" y="${y + 21}" text-anchor="middle" fill="#2b1d12">${esc(fmt(c.len))}</text>`; });
    s += `<text x="${pad}" y="${y + bh + 13}" fill="#9a958c">0</text><text x="${pad + b.s.len * sc}" y="${y + bh + 13}" fill="#9a958c" text-anchor="end">${esc(fmt(b.s.len))}</text>`;
  }
  return s + '</svg>';
}
