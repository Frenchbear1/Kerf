import { uid, frac, parseInches } from './util.js';
import { TOOLS, OBJECTS, MATERIALS, profileName, newProject, newPart, FEAT } from './data.js';

const r3 = v => Math.round(v * 1000) / 1000;
function stockLine(s) { return `- ${s.id}: ${s.kind === 'sheet' ? `${s.name || 'sheet'} ${r3(s.t)}" thick, ${r3(s.w)}" × ${r3(s.len)}"` : `${profileName(s.t, s.w)} (actual ${r3(s.t)}" × ${r3(s.w)}") × ${r3(s.len)}" long`}, qty ${s.qty}, ${MATERIALS[s.mat]?.n || s.mat}${s.name && s.kind !== 'sheet' ? ` ("${s.name}")` : ''}`; }
function toolLine(t) {
  const d = TOOLS[t.type]; const ps = (d?.p || []).map(([k, label, kind]) => { const v = t.p[k]; if (v === '' || v == null) return null; return `${label}: ${kind === 'len' ? r3(v) + '"' : kind === 'bool' ? (v ? 'yes' : 'no') : v}`; }).filter(Boolean);
  return `- ${t.id}: ${t.name}${t.name !== d?.n ? ` (${d?.n})` : ''}${ps.length ? ' — ' + ps.join('; ') : ''}`;
}
export function designJSON(proj) {
  return {
    name: proj.name, parts: proj.parts.map(p => ({ id: p.id, name: p.name, stock: p.stock || undefined, l: r3(p.l), w: r3(p.w), t: r3(p.t), mat: p.mat, pos: p.pos.map(r3), rot: p.rot.map(r3), features: p.features })),
    objects: proj.objects.map(o => ({ type: o.type, name: o.name, pos: o.pos.map(r3), rot: o.rot.map(r3), ...(o.dims ? { dims: o.dims } : {}) }))
  };
}
export function buildPrompt(S, proj, text, inc) {
  const L = [];
  L.push(`You are a master woodworker and CAD assistant. Design the project below so I can build it with the lumber and tools I own. If something must be bought, say so in "hardware" and in your explanation.`);
  L.push(`\n## What I want to build\n${text?.trim() || '(describe your project here)'}`);
  L.push(`\n## Units\nAll numbers are decimal INCHES. Lumber uses ACTUAL sizes (a 2x4 is 1.5 × 3.5, a 1x4 is 0.75 × 3.5).`);
  if (inc.stock) L.push(`\n## My lumber inventory (use these stock ids)\n${S.stock.map(stockLine).join('\n') || '- (none listed)'}`);
  if (inc.tools) L.push(`\n## My tools (use these tool ids in steps; only plan cuts these tools can do)\n${S.tools.map(toolLine).join('\n') || '- (none listed)'}`);
  if (inc.design && proj.parts.length) L.push(`\n## My current design in the app (edit or replace it)\n\`\`\`json\n${JSON.stringify(designJSON(proj))}\n\`\`\``);
  if (inc.objects) L.push(`\n## Real-world objects the app can place to scale (use in "objects")\n${Object.entries(OBJECTS).map(([k, o]) => `- ${k}: ${o.n}`).join('\n')}\nCustom items: {"type":"box","dims":{"x":..,"y":..,"z":..},"name":".."} or {"type":"cyl","dims":{"dia":..,"h":..}}. Objects are positioned by their BOTTOM-CENTER. Keys stand blade-down (blade tip at the origin), blade thickness along X.`);
  L.push(`\n## What to return
Return ONE fenced \`\`\`json code block that matches the schema below. I paste it into my app ("Kerf"), which renders it in 3D, builds the cut list and board layouts, and walks me through your steps. After the block you may add a short explanation.

\`\`\`
{
  "kerf": 1,
  "name": "Project name",
  "summary": "one or two sentences",
  "parts": [{
    "id": "A", "name": "Key bar", "stock": "s1", "mat": "spf",
    "l": 12, "w": 3.5, "t": 1.5,
    "pos": [0, 0.75, 0], "rot": [0, 0, 0],
    "features": [
      {"type":"slot","face":"top","at":1.5,"width":0.1875,"off":0,"span":3.5,"depth":1,"count":6,"spacing":1.5,"rep":"len"},
      {"type":"hole","face":"top","at":6,"off":1.75,"dia":0.375,"depth":0,"count":1,"spacing":0,"rep":"len"},
      {"type":"miter","end":"end","angle":45,"long":"front","bevel":0,"bevelLong":"bottom"},
      {"type":"screw","face":"top","at":0.75,"off":1.75,"len":2.5,"gauge":8,"kind":"wood","count":2,"spacing":2,"rep":"across","into":"B"}
    ]
  }],
  "objects": [{"type":"key-car","pos":[0,0.5,0],"rot":[0,0,0]}],
  "hardware": [{"item":"#8 × 2-1/2\\" wood screws","qty":8,"note":""}],
  "steps": [{
    "title": "Crosscut the key bar",
    "tool": "<tool id from my list>",
    "part": "A", "feature": null,
    "settings": {"miter":"0°","bevel":"0°","bladeHeight":"","fence":"","stopBlock":"","depthStop":"","bit":"","speed":"","passes":""},
    "placement": "Exactly how to put the wood on/against the tool: which face down, which edge to the fence, which end toward the blade, where to clamp, what supports the offcut.",
    "measurements": ["Mark at 12\\" from the factory end", "..."],
    "instructions": ["...", "..."],
    "safety": "...",
    "check": "How to verify the result"
  }]
}
\`\`\`

## Geometry rules (important — the app draws exactly what you send)
- Each part is a rectangular board: l = length along its local X, t = thickness along local Y (up when lying flat), w = width along local Z.
- "pos" = world position of the part's CENTER. The floor is y = 0, so a 2x4 lying flat on the floor has y = 0.75. +X = right, +Y = up, +Z = toward the viewer (front).
- "rot" = degrees about X, Y, Z (applied in that order) around the center. [0,0,90] stands a board upright; [90,0,0] stands it on its edge.
- Feature coordinates are measured on the unrotated part from its LEFT end (x = 0) and BACK edge (z = 0):
  - faces: top, bottom (the wide faces), front, back (the narrow edges), start (left end), end (right end).
  - top/bottom: at = distance from the left end, off = distance from the back edge.
  - front/back: at = distance from the left end, off = height up from the bottom face.
  - start/end: at = height up from the bottom face, off = distance from the back edge.
- slot = rectangular cut-out (dado, groove, notch, rabbet, mortise): "width" runs along the length, "span" runs across the face, "depth" goes into the face (depth ≥ thickness = through). count/spacing repeat it center-to-center; rep "len" repeats along the length, "across" repeats across the face.
- hole: depth 0 = through. screw: drawn from the face inward, "into" = id of the part it bites into, kind wood|deck|pocket|lag.
- miter: angle = degrees off square as read on a miter-saw scale; "long" = which edge keeps the full length (front|back); bevel = blade tilt; bevelLong = top|bottom.
- Parts must touch where they join (no gaps or overlaps) so the app can describe the assembly.

## Step rules
- Use only my stock ids and my tool ids. Give every cut on MY tools with exact settings: miter/bevel angles, blade height, fence or stop-block distance (to which side of the blade), router bit + depth per pass + guide offset, drill bit + depth, number of passes, and kerf allowance.
- For every step, "placement" must say exactly how the wood sits on the tool and which way it faces.
- Order: break down lumber → rip → miters → slots/notches → holes → sanding → assembly → finishing.
- Minimise waste and fit the parts on my boards. Flag anything my tools can't do and give the best workaround.`);
  return L.join('\n');
}

export function extractJSON(text) {
  const t = String(text || '');
  const fence = [...t.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1]).filter(x => x.includes('{'));
  const cands = fence.length ? fence : [t];
  for (const c of cands) {
    const s = c.indexOf('{'), e = c.lastIndexOf('}'); if (s < 0 || e < s) continue;
    const raw = c.slice(s, e + 1);
    try { return JSON.parse(raw); } catch (err) {
      try { return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1').replace(/\/\/[^\n]*/g, '')); } catch (e2) { }
    }
  }
  throw new Error('Couldn\'t find valid JSON in that reply. Make sure you copied the whole ```json block.');
}
const num = (v, d = 0) => { const n = +v; return isFinite(n) ? n : d; };
const vec = (v, d = [0, 0, 0]) => Array.isArray(v) && v.length >= 3 ? v.slice(0, 3).map((x, i) => num(x, d[i])) : d.slice();
const FACES = ['top', 'bottom', 'front', 'back', 'start', 'end'];
function normFeat(f, p) {
  const type = String(f.type || '').toLowerCase();
  const base = FEAT[type] ? FEAT[type](p) : null; if (!base) return null;
  const out = { ...base };
  for (const k of Object.keys(base)) if (f[k] != null) out[k] = typeof base[k] === 'number' ? num(f[k], base[k]) : String(f[k]);
  if (out.face && !FACES.includes(out.face)) out.face = 'top';
  if (type === 'slot' && f.span == null) { out.span = ['front', 'back'].includes(out.face) ? p.t : p.w; out.off = num(f.off, 0); }
  if (out.count < 1) out.count = 1;
  return out;
}
export function projectFromAI(obj, S, base) {
  if (!obj || !Array.isArray(obj.parts)) throw new Error('The JSON has no "parts" list.');
  const proj = newProject(String(obj.name || base?.name || 'AI design').slice(0, 60)); proj.summary = String(obj.summary ?? base?.summary ?? '');
  if (base) { proj.id = base.id; proj.done = { ...base.done }; proj.stepSrc = base.stepSrc; proj.aiSteps = base.aiSteps; }
  const idMap = {};
  let x = 0;
  obj.parts.forEach((q, i) => {
    const st = S.stock.find(s => s.id === q.stock);
    const p = newPart({ name: String(q.name || q.id || `Part ${i + 1}`), stock: st ? st.id : null, l: num(q.l, 12), w: num(q.w, st?.w ?? 3.5), t: num(q.t, st?.t ?? 1.5), mat: MATERIALS[q.mat] ? q.mat : (st?.mat || 'spf') });
    if (Array.isArray(q.pos)) p.pos = vec(q.pos); else { p.pos = [x + p.l / 2, p.t / 2, 0]; x += p.l + 2; }
    p.rot = vec(q.rot);
    if (base && q.id != null && base.parts.some(b => b.id === String(q.id)) && !proj.parts.some(x => x.id === String(q.id))) p.id = String(q.id);
    idMap[q.id ?? i] = p.id; p._aiId = q.id;
    p.features = (q.features || []).map(f => normFeat(f, p)).filter(Boolean);
    proj.parts.push(p);
  });
  for (const p of proj.parts) for (const f of p.features) if (f.type === 'screw' && f.into) f.into = idMap[f.into] || '';
  if (base && !Array.isArray(obj.objects)) proj.objects = JSON.parse(JSON.stringify(base.objects));
  else proj.objects = (obj.objects || []).filter(o => OBJECTS[o.type]).map(o => ({ id: uid('o'), type: o.type, name: String(o.name || OBJECTS[o.type].n), pos: vec(o.pos), rot: vec(o.rot), seed: Math.floor(Math.random() * 1e6), ...(o.dims && typeof o.dims === 'object' ? { dims: Object.fromEntries(Object.entries(o.dims).map(([k, v]) => [k, typeof v === 'number' ? v : (isNaN(+v) ? v : +v)])) } : {}) }));
  if (base && !Array.isArray(obj.hardware)) proj.hardware = JSON.parse(JSON.stringify(base.hardware || []));
  else proj.hardware = (obj.hardware || []).map(h => ({ item: String(h.item || h.name || ''), qty: h.qty ?? '', note: String(h.note || '') })).filter(h => h.item);
  if (Array.isArray(obj.steps) && obj.steps.length) {
    proj.aiSteps = obj.steps.map(s => ({ ...s, part: idMap[s.part] || s.part }));
    proj.stepSrc = 'ai';
  }
  proj.parts.forEach(p => delete p._aiId);
  proj._changes = Array.isArray(obj.changes) ? obj.changes.map(String).slice(0, 30) : [];
  return proj;
}

/* ---------- edit mode ---------- */
export function buildEditPrompt(S, proj, request, inc) {
  const full = buildPrompt(S, proj, '', { ...inc, design: 0 });
  const schema = full.slice(full.indexOf('\n## What to return'));
  const L = [];
  L.push(`You are a master woodworker and CAD assistant editing an existing design in my app "Kerf". Make ONLY the change I ask for.`);
  L.push(`\n## Change I want\n${request?.trim() || '(describe the change here)'}`);
  L.push(`\n## Units\nAll numbers are decimal INCHES. Lumber uses ACTUAL sizes (a 2x4 is 1.5 × 3.5).`);
  if (inc.stock) L.push(`\n## My lumber inventory (stock ids)\n${S.stock.map(stockLine).join('\n') || '- (none listed)'}`);
  if (inc.tools) L.push(`\n## My tools (tool ids)\n${S.tools.map(toolLine).join('\n') || '- (none listed)'}`);
  L.push(`\n## Current design — the source of truth\n\`\`\`json\n${JSON.stringify({ ...designJSON(proj), summary: proj.summary || undefined, hardware: proj.hardware?.length ? proj.hardware : undefined })}\n\`\`\``);
  L.push(schema);
  L.push(`\n## Edit rules (these override anything above)
- Return the COMPLETE updated design in one \`\`\`json block, same schema.
- Keep every existing part "id" exactly. Keep every value I did not ask to change exactly as it is — same numbers, same feature order.
- New parts get new short ids. To delete a part, leave it out.
- Leave out "objects" unless my request is about them (the app keeps its current objects). Leave out "steps" unless I ask for them.
- Add "changes": ["one short sentence per change, with the numbers"].
- If the change forces other changes (a longer shelf needs a longer rail, a deeper slot needs a thicker board), make them and list them in "changes".
- If my lumber or tools can't do it, still make the best version and say so in "changes".`);
  return L.join('\n');
}
export function diffProjects(a, b, fmt) {
  const out = []; const F = v => fmt(v);
  const near = (x, y) => Math.abs((+x || 0) - (+y || 0)) < 1 / 64;
  const ga = new Map(a.parts.map(p => [p.id, p]));
  for (const p of b.parts) {
    const o = ga.get(p.id);
    if (!o) { out.push(`+ New part “${p.name}” — ${F(p.l)} × ${F(p.w)} × ${F(p.t)}`); continue; }
    const ch = [];
    if (o.name !== p.name) ch.push(`renamed to “${p.name}”`);
    for (const [k, n] of [['l', 'length'], ['w', 'width'], ['t', 'thickness']]) if (!near(o[k], p[k])) ch.push(`${n} ${F(o[k])} → ${F(p[k])}`);
    if (o.mat !== p.mat) ch.push(`wood ${o.mat} → ${p.mat}`);
    if (o.pos.some((v, i) => !near(v, p.pos[i]))) ch.push('moved');
    if (o.rot.some((v, i) => Math.abs(v - p.rot[i]) > .5)) ch.push('rotated');
    const n = Math.max(o.features.length, p.features.length);
    for (let i = 0; i < n; i++) {
      const fo = o.features[i], fn = p.features[i];
      if (!fo) { ch.push(`added ${fn.type}${fn.count > 1 ? ' ×' + fn.count : ''}`); continue; }
      if (!fn) { ch.push(`removed ${fo.type} #${i + 1}`); continue; }
      if (fo.type !== fn.type) { ch.push(`${fo.type} #${i + 1} → ${fn.type}`); continue; }
      const d = [];
      for (const k of Object.keys(fn)) {
        if (k === 'type' || JSON.stringify(fo[k]) === JSON.stringify(fn[k])) continue;
        if (typeof fn[k] === 'number' && typeof fo[k] === 'number') { if (near(fo[k], fn[k])) continue; d.push(['count', 'gauge', 'angle', 'bevel'].includes(k) ? `${k} ${fo[k]} → ${fn[k]}` : `${k} ${F(fo[k])} → ${F(fn[k])}`); }
        else d.push(`${k} ${fo[k] ?? '—'} → ${fn[k] ?? '—'}`);
      }
      if (d.length) ch.push(`${fn.type} #${i + 1}: ${d.join(', ')}`);
    }
    if (ch.length) out.push(`“${p.name}”: ${ch.join('; ')}`);
  }
  for (const p of a.parts) if (!b.parts.some(x => x.id === p.id)) out.push(`− Removed part “${p.name}”`);
  if (a.objects.length !== b.objects.length) out.push(`Objects: ${a.objects.length} → ${b.objects.length}`);
  return out;
}

/* ---------- photo scanning ---------- */
export function toolScanPrompt(note) {
  const types = Object.entries(TOOLS).map(([k, t]) => `- ${k} (${t.n})${t.p.length ? ': ' + t.p.map(([key, label, kind]) => `${key} = ${label}${kind === 'len' ? ' [inches]' : kind === 'bool' ? ' [true/false]' : kind === 'text' ? ' [text]' : ''}`).join('; ') : ''}`).join('\n');
  return `You are identifying woodworking tools in photos for a project-planning app. List every distinct tool you can see and its real specs.
- Read brand and model from labels and spec plates. If you recognize the model, use the manufacturer's published specs.
- If you can't be sure of a value, give the typical value for that kind of tool and put the key in "unsure". Don't skip a tool because a spec is unknown.
- Drill bits, spade/Forstner bits and router bits: put their sizes on the matching tool as comma-separated fractions (drill.bits, drill.spade, router.bits). If the bits' tool isn't pictured, still add that tool with "unsure": ["owned?"].
- Ignore duplicates of the same tool.
${note?.trim() ? `\nThe owner adds: ${note.trim()}\n` : ''}
Tool types (use these exact "type" values) and their param keys:
${types}

Reply with ONLY this JSON:
{"tools":[{"type":"miter","name":"DeWalt DWS713 10\\" miter saw","params":{"bladeDia":10,"kerf":0.125,"maxCross":6,"maxDepth":3.5,"maxMiter":50,"maxBevel":48,"depthStop":false,"sliding":false},"unsure":["kerf"],"note":"one short line"}]}`;
}
export function lumberScanPrompt(note) {
  return `You are taking inventory of lumber in photos for a woodworking planning app.
- Group identical pieces and count them. Use nominal names (1x2 … 2x12, 4x4, 6x6) with ACTUAL sizes in inches (2x4 = 1.5 × 3.5, 1x4 = 0.75 × 3.5). Sheets (plywood/MDF): kind "sheet", t = actual thickness, w and len of the sheet (full sheet 48 × 96).
- Estimate lengths from a tape measure, end stamps or nearby objects; common lengths are 96, 120, 144, 192. Put "len" in "unsure" if guessed.
- mat is one of: spf, pine, treated, cedar, oak, walnut, maple, poplar, ply, mdf (use stamps like "SPF", "KD", green tint = treated).
${note?.trim() ? `\nThe owner adds: ${note.trim()}\n` : ''}
Reply with ONLY this JSON:
{"stock":[{"profile":"2x4","kind":"board","t":1.5,"w":3.5,"len":96,"qty":6,"mat":"spf","name":"","unsure":["len"],"note":"one short line"}]}`;
}
const toNum = v => typeof v === 'number' ? v : parseInches(String(v ?? '').replace(/[^\d./\s'"-]/g, ' ').trim());
export function toolsFromAI(obj) {
  const list = Array.isArray(obj?.tools) ? obj.tools : Array.isArray(obj) ? obj : [];
  return list.filter(t => TOOLS[t?.type]).map(t => {
    const d = TOOLS[t.type], p = {};
    for (const [k, , kind, def] of d.p) {
      const v = t.params?.[k];
      if (v == null || v === '') { p[k] = def; continue; }
      if (kind === 'bool') p[k] = v === true || /^(true|yes|1)$/i.test(String(v));
      else if (kind === 'text') p[k] = String(v);
      else { const n = toNum(v); p[k] = isFinite(n) && n > 0 ? n : def; }
    }
    return { type: t.type, name: String(t.name || d.n).slice(0, 80), p, unsure: [].concat(t.unsure || []).map(String), note: String(t.note || '') };
  });
}
export function lumberFromAI(obj) {
  const list = Array.isArray(obj?.stock) ? obj.stock : Array.isArray(obj) ? obj : [];
  return list.map(x => {
    const kind = x.kind === 'sheet' ? 'sheet' : 'board';
    const t = toNum(x.t), w = toNum(x.w), len = toNum(x.len);
    if (!(t > 0 && w > 0 && len > 0)) return null;
    return { kind, t, w, len, qty: Math.max(1, Math.round(+x.qty || 1)), mat: MATERIALS[x.mat] ? x.mat : (kind === 'sheet' ? 'ply' : 'spf'), name: String(x.name || (kind === 'sheet' ? x.profile || 'Sheet' : '')).slice(0, 40), unsure: [].concat(x.unsure || []).map(String), note: String(x.note || '') };
  }).filter(Boolean);
}
