import { $, $$, uid, deep, esc, units, fmt, fmtIn, fmtLen, frac, parseLen, toast, copyText, download, lsGet, lsSet, clamp } from './util.js';
import { NOMINAL, SHEETS, LENGTHS, MATERIALS, TOOLS, GARAGE_KIT, OBJECTS, KEY_TYPES, HEAD_COLORS, FEAT, FACE_NAMES, objDims, objInsert, profileName, stockLabel, newTool, newStock, newPart, newProject, defaultState, nominalOf } from './data.js';
import { G, setInset, presetRot, orientOf, yawRot, worldSize, overlaps, separate, initScene, sync, fit, setView, focusPart, highlight, clearHighlight, clearMeasure, localToWorld, instances, faceInfo, exportSTL, exportOBJ, worldBox } from './geo.js';
import { cutPlan, autoSteps, mapAISteps, partSVG, boardSVG, screwTotals } from './plan.js';
import { buildPrompt, buildEditPrompt, diffProjects, extractJSON, projectFromAI, toolScanPrompt, lumberScanPrompt, toolsFromAI, lumberFromAI } from './ai.js';
import { I } from './icons.js';

const KEY = 'kerf.lumberlab.v1';
let S;
const ui = { tab: null, sel: null, open: {}, xray: false, measure: false, player: null, aiReply: '', aiPrev: false, viewI: 0 };
const undoS = [], redoS = [];
const P = () => S.projects.find(p => p.id === S.cur) || S.projects[0];
const isDesk = () => matchMedia('(min-width:900px)').matches;

/* ================= platform ================= */
async function saveFile(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  if (ui.dl) { try { await ui.dl.save({ filename: name, data: blob }); toast('Saved ' + name); return; } catch (e) { toast(e?.code === 'declined' || e?.code === 'cancelled' ? 'Download cancelled' : 'Download blocked — try Copy instead', 'err'); return; } }
  download(name, blob); toast('Downloaded');
}
function armConfirm(el, msg) { if (el.dataset.armed) return true; el.dataset.armed = '1'; const old = el.innerHTML; el.innerHTML = msg; setTimeout(() => { if (el.isConnected) { el.innerHTML = old; delete el.dataset.armed; } }, 3000); return false; }
/* ================= state ================= */
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => lsSet(KEY, JSON.stringify(S)), 150); }
function pushUndo() { undoS.push(JSON.stringify(S)); if (undoS.length > 80) undoS.shift(); redoS.length = 0; }
function undo() { if (!undoS.length) return toast('Nothing to undo'); redoS.push(JSON.stringify(S)); S = JSON.parse(undoS.pop()); save(); refresh(); }
function redo() { if (!redoS.length) return toast('Nothing to redo'); undoS.push(JSON.stringify(S)); S = JSON.parse(redoS.pop()); save(); refresh(); }
function commit(fn, opt = {}) { if (opt.undo !== false) pushUndo(); fn && fn(); save(); refresh(opt); }
function refresh(opt = {}) {
  units.mode = S.units;
  const pr = P(); if (ui.sel && !(ui.sel.kind === 'part' ? pr.parts : pr.objects).some(x => x.id === ui.sel.id)) ui.sel = null;
  sync(pr, ui); if (opt.panel !== false) renderPanel(); renderSel(); renderTop();
  if (ui.player && ui.player.open) renderPlayer();
}

function makeObj(type, opt = {}) {
  const o = { id: uid('o'), type, name: (OBJECTS[type]?.n || type).split(' (')[0], pos: [0, 0, 0], rot: [0, 0, 0], seed: Math.floor(Math.random() * 1e6), ...opt };
  if (opt.random && OBJECTS[type]?.kind === 'key') { const d = OBJECTS[type].d; o.dims = { head: d.flat ? d.head : HEAD_COLORS[Math.floor(Math.random() * HEAD_COLORS.length)], bladeL: Math.round(d.bladeL * (.92 + Math.random() * .16) * 100) / 100 }; }
  delete o.random; return o;
}
function fillSlots(proj, p, fi, type) {
  const f = p.features[fi]; if (!f || f.type !== 'slot' || f.face !== 'top') return 0;
  const tag = p.id + ':' + fi; const prev = proj.objects.filter(o => o.slotOf === tag); proj.objects = proj.objects.filter(o => o.slotOf !== tag);
  const keep = type === 'keep'; if (keep) type = !prev.length || new Set(prev.map(o => o.type)).size > 1 ? 'random' : prev[0].type;
  const d = Math.min(f.depth, p.t); let n = 0;
  instances(f).forEach(({ a, o }, i) => {
    const old = keep ? prev[i] : null;
    if (old) { const w = localToWorld(p, [a + f.width / 2, p.t - d, o + f.span / 2]); proj.objects.push({ ...old, pos: [w.x, w.y, w.z], rot: [...p.rot] }); n++; return; }
    const t = type === 'random' ? KEY_TYPES[Math.floor(Math.random() * (KEY_TYPES.length))] : type;
    const ob = makeObj(t, { random: type === 'random', slotOf: tag });
    const w = localToWorld(p, [a + f.width / 2, p.t - d, o + f.span / 2]); ob.pos = [w.x, w.y, w.z]; ob.rot = [...p.rot];
    ob.name = `${ob.name} ${i + 1}`; proj.objects.push(ob); n++;
  });
  return n;
}
function demoProject() {
  const pr = newProject('Key holder'); pr.summary = 'A 12" piece of 2x4 with slots across the top to stand car keys in.';
  const p = newPart({ name: 'Key bar', stock: 's1', l: 12, t: 1.5, w: 3.5, pos: [0, .75, 0], mat: 'spf' });
  const f = { type: 'slot', face: 'top', at: 0, width: .1875, off: 0, span: 3.5, depth: 1, count: 7, spacing: 1.5, rep: 'len' };
  f.at = (p.l - ((f.count - 1) * f.spacing + f.width)) / 2;
  p.features.push(f, { type: 'hole', face: 'back', at: 2, off: .75, dia: .25, depth: 1, count: 2, spacing: 8, rep: 'len' });
  pr.parts.push(p); fillSlots(pr, p, 0, 'random');
  return pr;
}
function load() { const raw = lsGet(KEY); if (raw) try { const s = JSON.parse(raw); if (s && s.v === 1 && Array.isArray(s.projects)) return s; } catch (e) { } return null; }

/* ================= field helpers ================= */
const uUnit = () => units.mode === 'mm' ? 'mm' : 'in';
function fLen(label, path, val, o = {}) { return `<label class="fld"><span>${label}</span><div class="stp"><button type="button" data-step="${path}" data-k="len" data-d="-1">−</button><input data-path="${path}" data-k="len" value="${esc(fmtIn(val, 32))}" inputmode="${units.mode === 'mm' ? 'decimal' : 'text'}" autocomplete="off" enterkeyhint="done"><em>${uUnit()}</em><button type="button" data-step="${path}" data-k="len" data-d="1">+</button></div></label>`; }
function fNum(label, path, val, o = {}) { return `<label class="fld"><span>${label}</span><div class="stp"><button type="button" data-step="${path}" data-k="num" data-d="-1" data-inc="${o.step || 1}" ${o.min != null ? `data-min="${o.min}"` : ''} ${o.max != null ? `data-max="${o.max}"` : ''}>−</button><input data-path="${path}" data-k="num" value="${esc(+(+val).toFixed(2))}" inputmode="decimal" autocomplete="off" enterkeyhint="done" ${o.min != null ? `data-min="${o.min}"` : ''}>${o.unit ? `<em>${o.unit}</em>` : ''}<button type="button" data-step="${path}" data-k="num" data-d="1" data-inc="${o.step || 1}" ${o.min != null ? `data-min="${o.min}"` : ''} ${o.max != null ? `data-max="${o.max}"` : ''}>+</button></div></label>`; }
function fSel(label, path, val, opts, num) { return `<label class="fld"><span>${label}</span><div class="stp"><select data-path="${path}" data-k="sel" ${num ? 'data-numeric="1"' : ''}>${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${I('chev', 16)}&nbsp;</div></label>`; }
function fText(label, path, val, ph = '') { return `<label class="fld"><span>${label}</span><input class="tin" data-path="${path}" data-k="text" value="${esc(val ?? '')}" placeholder="${esc(ph)}" autocomplete="off" enterkeyhint="done"></label>`; }
function fBool(label, path, val) { return `<div class="toggle"><span>${label}</span><button class="sw2 ${val ? 'on' : ''}" data-act="bool" data-path="${path}"></button></div>`; }
function target(path) {
  const parts = path.split(':'); const kind = parts[0], id = parts[1]; const key = parts[parts.length - 1]; let o;
  const pr = P();
  if (kind === 'stock') o = S.stock.find(x => x.id === id); else if (kind === 'tool') o = S.tools.find(x => x.id === id);
  else if (kind === 'part') o = pr.parts.find(x => x.id === id); else if (kind === 'feat') o = pr.parts.find(x => x.id === id)?.features[+parts[2]];
  else if (kind === 'obj') o = pr.objects.find(x => x.id === id); else if (kind === 'proj') o = pr; else if (kind === 'S') o = S;
  if (!o) return [null, null];
  const ks = key.split('.'); for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null) o[ks[i]] = (ks[i] === 'dims' ? {} : []); o = o[ks[i]]; }
  return [o, ks[ks.length - 1], kind, id];
}
function afterSet(kind, id, key, o) {
  if (kind === 'part' && key === 'stock') { const s = S.stock.find(x => x.id === o.stock); if (s) { o.t = s.t; o.w = s.w; o.mat = s.mat; if (o.l > s.len) o.l = s.len; } }
  if (kind === 'part' && (key === 'l' || key === 'w' || key === 't')) o[key] = Math.max(o[key], .0625);
  if (kind === 'feat') { if (key === 'count') o.count = Math.max(1, Math.round(o.count)); if (['width', 'span', 'dia', 'len'].includes(key)) o[key] = Math.max(o[key], 1 / 64); if (key === 'depth') o.depth = Math.max(0, o.depth); }
  if (kind === 'stock' && key === 'qty') o.qty = Math.max(0, Math.round(o.qty));
  if (kind === 'S' && key === 'units') units.mode = S.units;
}
function readInput(el) {
  const k = el.dataset.k; let v = el.value;
  if (k === 'len') { v = parseLen(v); if (isNaN(v)) return null; }
  else if (k === 'num') { v = parseFloat(v); if (isNaN(v)) return null; if (el.dataset.min != null) v = Math.max(+el.dataset.min, v); }
  else if (k === 'sel' && el.dataset.numeric) v = +v;
  return v;
}
function applyPath(path, v) { const [o, key, kind, id] = target(path); if (!o) return; o[key] = v; afterSet(kind, id, key, o); }

/* ================= sheets ================= */
class Sheet {
  constructor(el, { sub = false, onClose } = {}) { this.el = el; this.body = el.querySelector('.sbody'); this.sub = sub; this.onClose = onClose; this.snap = 'half'; this.bind(); }
  setSnap(s) { this.snap = s; if (!this.sub) { this.el.style.setProperty('--h', s === 'full' ? 'calc(100% - 64px - var(--st))' : '56%'); updateInset(); } }
  open(s) { this.isOpen = true; this.setSnap(s || this.snap); this.el.style.setProperty('--dy', '0px'); requestAnimationFrame(() => this.el.classList.add('open')); }
  close() { this.el.classList.remove('open'); this.el.style.setProperty('--dy', '0px'); this.isOpen = false; if (!this.sub) updateInset(); this.onClose && this.onClose(); }
  bind() {
    const el = this.el; let st = null;
    const begin = (y) => { if (isDesk() && !this.sub) return false; st = { y0: y, dy: 0, t: performance.now(), h: el.getBoundingClientRect().height, last: [] }; el.classList.add('drag'); this.body.classList.add('lock'); return true; };
    const move = (y) => { if (!st) return; let dy = y - st.y0; if (dy < 0) dy = this.sub || this.snap === 'full' ? dy * .15 : dy * .5; st.dy = dy; st.last.push([performance.now(), y]); if (st.last.length > 5) st.last.shift(); el.style.setProperty('--dy', dy + 'px'); };
    const end = () => {
      if (!st) return; el.classList.remove('drag'); this.body.classList.remove('lock');
      const L = st.last; const v = L.length > 1 ? (L[L.length - 1][1] - L[0][1]) / Math.max(1, L[L.length - 1][0] - L[0][0]) : 0; const dy = st.dy; st = null;
      el.style.setProperty('--dy', '0px');
      if (dy > 110 || v > .55) { if (!this.sub && this.snap === 'full' && dy < innerHeight * .38 && v < 1.4) this.setSnap('half'); else this.close(); }
      else if ((dy < -50 || v < -.5) && !this.sub) this.setSnap('full');
    };
    const handles = [el.querySelector('.grab'), el.querySelector('.shead')];
    for (const h of handles) {
      if (!h) continue;
      h.addEventListener('pointerdown', e => { if (e.target.closest('button,input,select')) return; if (begin(e.clientY)) { h.setPointerCapture(e.pointerId); } });
      h.addEventListener('pointermove', e => move(e.clientY));
      h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    }
    // swipe down from the top of the scrolled content
    let ty = null, tx = null, mode = null;
    this.body.addEventListener('touchstart', e => { if (isDesk() && !this.sub) return; const t = e.touches[0]; ty = t.clientY; tx = t.clientX; mode = null; }, { passive: true });
    this.body.addEventListener('touchmove', e => {
      if (ty == null) return; const t = e.touches[0]; const dy = t.clientY - ty, dx = t.clientX - tx;
      if (!mode) { if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return; mode = (dy > 0 && Math.abs(dy) > Math.abs(dx) && this.body.scrollTop <= 0 && !e.target.closest('textarea,.hs,pre')) ? 'sheet' : 'scroll'; if (mode === 'sheet') begin(ty); }
      if (mode === 'sheet') { e.preventDefault(); move(t.clientY); }
    }, { passive: false });
    const tend = () => { if (mode === 'sheet') end(); ty = null; mode = null; };
    this.body.addEventListener('touchend', tend); this.body.addEventListener('touchcancel', tend);
  }
}
let main; const subs = [];
function updateInset() { if (!main) return; if (isDesk()) setInset(main.isOpen ? 217 : 0, 0); else setInset(0, main.isOpen && main.snap === 'half' ? innerHeight * .56 * .5 + 20 : 0); }
function openSub(title, html, { mount, wide } = {}) {
  const scrim = document.createElement('div'); scrim.className = 'scrim'; document.body.appendChild(scrim);
  const el = document.createElement('section'); el.className = 'sheet sub';
  el.innerHTML = `<div class="grab"><i></i></div><header class="shead"><h2>${title}</h2><button class="ib" data-act="closeSub">${I('close')}</button></header><div class="sbody"></div>`;
  document.body.appendChild(el);
  const sh = new Sheet(el, { sub: true, onClose: () => { scrim.classList.remove('on'); setTimeout(() => { el.remove(); scrim.remove(); }, 350); const i = subs.indexOf(sh); if (i >= 0) subs.splice(i, 1); } });
  sh.render = h => { sh.body.innerHTML = typeof h === 'function' ? h() : h; mount && mount(sh); };
  sh.render(html); scrim.onclick = () => sh.close();
  subs.push(sh); requestAnimationFrame(() => scrim.classList.add('on')); sh.open();
  return sh;
}
const topSub = () => subs[subs.length - 1];

/* ================= chrome ================= */
const TABS = [['stock', 'Lumber', 'stock'], ['tools', 'Tools', 'tools'], ['design', 'Design', 'cube'], ['build', 'Build', 'build'], ['ai', 'AI', 'ai']];
function renderTabs() { $('#tabs').innerHTML = TABS.map(([k, l, ic]) => `<button class="tab ${ui.tab === k && main.isOpen ? 'on' : ''}" data-act="tab" data-tab="${k}">${I(ic, 21)}<span>${l}</span></button>`).join(''); }
function renderRail() {
  $('#rail').innerHTML = [['undo', 'undo', 'Undo'], ['redo', 'redo', 'Redo'], ['fit', 'fit', 'Fit view'], ['view', 'view', 'Views'], ['xray', 'eye', 'X-ray'], ['measure', 'ruler', 'Measure']]
    .map(([a, ic, l]) => `<button class="ib ${(a === 'xray' && ui.xray) || (a === 'measure' && ui.measure) ? 'on' : ''}" data-act="${a}" aria-label="${l}">${I(ic, 19)}<span class="lbl">${l}</span></button>`).join('');
}
function renderTop() {
  const pr = P(); $('#pname').textContent = pr.name; $('#psub').textContent = `${pr.parts.length} part${pr.parts.length === 1 ? '' : 's'} · ${pr.objects.length} object${pr.objects.length === 1 ? '' : 's'}`;
  $('#proj .logo').innerHTML = I('cube', 17, 2.2);
}
function selItem() { const pr = P(); if (!ui.sel) return null; return (ui.sel.kind === 'part' ? pr.parts : pr.objects).find(x => x.id === ui.sel.id) || null; }
function renderSel() {
  const bar = $('#selbar'), it = selItem();
  const hide = !it || (!isDesk() && main.isOpen) || (ui.player && ui.player.open);
  bar.classList.toggle('hide', !!hide); if (!it) return;
  const isPart = ui.sel.kind === 'part';
  const dims = isPart ? `${fmt(it.l)} × ${fmt(it.w)} × ${fmt(it.t)}` : (() => { const b = worldBox('obj', it.id); if (!b) return ''; const s = b.getSize(new (b.min.constructor)()); return `${fmt(s.x)} × ${fmt(s.z)} × ${fmt(s.y)} tall`; })();
  bar.innerHTML = `<div class="nm"><b>${esc(it.name)}</b><small>${dims}</small></div>
   <button class="ib" data-act="turn" aria-label="Turn 90°">${I('rotate', 19)}</button>
   ${isPart ? `<button class="ib" data-act="onedge" aria-label="Stand on edge">${I('edge', 19)}</button>` : ''}
   <button class="ib" data-act="dup" aria-label="Duplicate">${I('copy', 19)}</button>
   <button class="ib" data-act="del" aria-label="Delete">${I('trash', 19)}</button>
   <span class="sep"></span>
   <button class="ib on" data-act="edit" aria-label="Edit">${I('edit', 19)}</button>`;
}
function openTab(t, snap) { if (ui.tab !== t) main.body.scrollTop = 0; ui.tab = t; main.open(snap || (t === 'design' && ui.sel ? 'half' : main.snap)); document.body.classList.toggle('panel', isDesk()); renderPanel(); renderTabs(); renderSel(); }
function closeMain() { main.close(); }

/* ================= panels ================= */
function renderPanel() {
  if (!main.isOpen) return;
  const sc = main.body.scrollTop; const t = ui.tab;
  const titles = { stock: 'Lumber on hand', tools: 'My tools', design: 'Design', build: 'Build plan', ai: 'AI designer' };
  $('#stitle').textContent = titles[t] || ''; $('#sacts').innerHTML = '';
  main.body.innerHTML = t === 'stock' ? vStock() : t === 'tools' ? vTools() : t === 'design' ? vDesign() : t === 'build' ? vBuild() : vAI();
  main.body.scrollTop = sc;
  if (t === 'ai') { const ta = $('#aitext'); if (ta) ta.addEventListener('input', () => { if (editing()) S.aiEdit = ta.value; else S.aiDraft = ta.value; save(); }); const rp = $('#aireply'); if (rp) rp.addEventListener('input', () => { ui.aiReply = rp.value; }); }
}
const matOpts = () => Object.entries(MATERIALS).map(([k, m]) => [k, m.n]);
function profileValue(s) { if (s.kind === 'sheet') { const i = SHEETS.findIndex(x => Math.abs(x[1] - s.t) < .01); return i >= 0 ? 'sh:' + i : 'custom'; } const n = nominalOf(s.t, s.w); return n ? 'n:' + n : 'custom'; }
const profOpts = () => [...NOMINAL.map(n => ['n:' + n[0], `${n[0]}  (${frac(n[1])} × ${frac(n[2])})`]), ...SHEETS.map((s, i) => ['sh:' + i, s[0] + ' sheet']), ['custom', 'Custom size']];

function vStock() {
  const plan = cutPlan(P(), S); const used = {}; plan.boards.forEach(b => { if (!b.virt) used[b.s.id] = (used[b.s.id] || 0) + 1; });
  const cards = S.stock.map(s => {
    const op = ui.open[s.id]; const m = MATERIALS[s.mat] || MATERIALS.spf; const u = used[s.id] || 0;
    return `<div class="card ${op ? 'open' : ''}"><div class="row tap" data-act="toggle" data-id="${s.id}"><div class="sw" style="background:${m.c}"></div><div class="grow"><b>${esc(s.name ? s.name + ' · ' : '')}${esc(stockLabel(s))}</b><small>${m.n} · ${s.qty} on hand${u ? ` · <span class="acc">${u} used in “${esc(P().name)}”</span>` : ''}</small></div><span class="chev">${I('chev', 18)}</span></div>
    ${op ? `<div class="ed">${fSel('Size', 'stockprof:' + s.id + ':x', profileValue(s), profOpts())}
      <div class="g2">${fLen('Thickness', `stock:${s.id}:t`, s.t)}${fLen(s.kind === 'sheet' ? 'Width' : 'Width', `stock:${s.id}:w`, s.w)}${fLen('Length', `stock:${s.id}:len`, s.len)}${fNum('Quantity', `stock:${s.id}:qty`, s.qty, { min: 0 })}</div>
      <div class="g2">${fSel('Wood', `stock:${s.id}:mat`, s.mat, matOpts())}${fText('Label', `stock:${s.id}:name`, s.name, 'e.g. Scrap pile')}</div>
      <div class="btns"><button class="btn sm" data-act="dupStock" data-id="${s.id}">${I('copy', 16)} Duplicate</button><button class="btn sm danger" data-act="delStock" data-id="${s.id}">${I('trash', 16)} Remove</button></div></div>` : ''}</div>`;
  }).join('');
  return `<button class="btn wide" data-act="scanLumber">${I('camera', 18)} Scan my lumber from photos</button><p class="hint">Everything you have to work with. Sizes are actual (a 2x4 is ${fmt(1.5)} × ${fmt(3.5)}). Add scraps as separate entries — the planner uses them first.</p>
  ${cards || `<div class="empty">No lumber yet.</div>`}
  <button class="btn pri wide" data-act="addStock">${I('plus', 18)} Add lumber</button>
  ${plan.buy.length ? `<div class="warn"><b>This project needs more wood:</b><br>${plan.buy.map(([k, n]) => `${n} × ${esc(k)}`).join('<br>')}</div>` : (P().parts.length ? `<div class="okb">“${esc(P().name)}” fits in what you have — ${plan.boards.length} board${plan.boards.length === 1 ? '' : 's'}, about ${plan.wastePct}% waste.</div>` : '')}`;
}
function toolSummary(t) {
  const d = TOOLS[t.type]; if (!d) return '';
  return d.p.filter(([, , k]) => k !== 'bool').slice(0, 3).map(([k, l, kind]) => kind === 'len' ? `${l.toLowerCase().replace(/ \(.*\)/, '')} ${fmt(t.p[k])}` : kind === 'num' ? `${l.toLowerCase()} ${t.p[k]}` : String(t.p[k]).slice(0, 26)).join(' · ');
}
function vTools() {
  const cards = S.tools.map(t => {
    const d = TOOLS[t.type] || { n: t.type, p: [], ic: 'tools' }; const op = ui.open[t.id];
    return `<div class="card ${op ? 'open' : ''}"><div class="row tap" data-act="toggle" data-id="${t.id}"><div class="tic">${I(d.ic, 19)}</div><div class="grow"><b>${esc(t.name)}</b><small>${esc(toolSummary(t) || d.n)}</small></div><span class="chev">${I('chev', 18)}</span></div>
    ${op ? `<div class="ed">${fText('Name', `tool:${t.id}:name`, t.name)}
      ${d.p.length ? `<div class="g2">${d.p.filter(x => x[2] === 'len' || x[2] === 'num').map(([k, l, kind]) => kind === 'len' ? fLen(l, `tool:${t.id}:p.${k}`, t.p[k]) : fNum(l, `tool:${t.id}:p.${k}`, t.p[k], { step: k.startsWith('max') && !k.includes('Depth') && !k.includes('Cross') ? 1 : 1 })).join('')}</div>` : ''}
      ${d.p.filter(x => x[2] === 'text').map(([k, l]) => fText(l, `tool:${t.id}:p.${k}`, t.p[k], 'comma separated, e.g. 1/4, 1/2')).join('')}
      ${d.p.filter(x => x[2] === 'bool').map(([k, l]) => fBool(l, `tool:${t.id}:p.${k}`, t.p[k])).join('')}
      <div class="btns"><button class="btn sm danger" data-act="delTool" data-id="${t.id}">${I('trash', 16)} Remove</button></div></div>` : ''}</div>`;
  }).join('');
  return `<button class="btn wide" data-act="scanTools">${I('camera', 18)} Scan my tools from photos</button><p class="hint">Every step is planned for these tools — blade kerf, capacities and bit sizes change how cuts are made. Tap a tool to match yours.</p>
  ${cards || `<div class="empty">No tools yet.<br><button class="btn sm" style="margin-top:10px" data-act="garageKit">Add a typical garage kit</button></div>`}
  <button class="btn pri wide" data-act="addTool">${I('plus', 18)} Add tool</button>`;
}
function featSummary(p, f) {
  const n = instances(f).length, x = n > 1 ? ` ×${n}` : '';
  if (f.type === 'slot') return [`Slot${x}`, `${FACE_NAMES[f.face]} · ${fmt(f.width, 32)} wide · ${f.depth >= faceInfo(p, f.face).dlim - .001 ? 'through' : fmt(f.depth, 32) + ' deep'}${n > 1 ? ` · ${fmt(f.spacing, 32)} apart` : ''}`];
  if (f.type === 'hole') return [`Hole${x}`, `${fmt(f.dia, 64)} · ${FACE_NAMES[f.face]} · ${f.depth ? fmt(f.depth, 32) + ' deep' : 'through'}`];
  if (f.type === 'miter') return [`Miter ${f.angle}°${f.bevel ? ' / bevel ' + f.bevel + '°' : ''}`, `${f.end === 'start' ? 'left' : 'right'} end · long point ${f.long}`];
  return [`Screw${x}`, `#${f.gauge} × ${frac(f.len)}" ${f.kind} · ${FACE_NAMES[f.face]}`];
}
const faceOpts = (all) => (all ? ['top', 'bottom', 'front', 'back', 'start', 'end'] : ['top', 'bottom', 'front', 'back']).map(f => [f, FACE_NAMES[f].replace(/^./, c => c.toUpperCase())]);
function axisLabels(face) { if (face === 'start' || face === 'end') return ['Up from bottom', 'From back edge']; if (face === 'front' || face === 'back') return ['From left end', 'Up from bottom']; return ['From left end', 'From back edge']; }
function fitReport(p, fi, f) {
  const tag = p.id + ':' + fi; const objs = P().objects.filter(o => o.slotOf === tag);
  const fi2 = faceInfo(p, f.face); const n = instances(f).length;
  const margin = Math.max(.25, Math.min(f.at, p.l)); const maxN = f.rep === 'across' ? Math.floor((fi2.lim - f.span) / Math.max(f.spacing, .01)) + 1 : Math.max(1, Math.floor((p.l - 2 * margin - f.width) / Math.max(f.spacing, .01)) + 1);
  let h = `<div class="fitbox"><div>${I('info', 16)}<span>At ${fmt(f.spacing, 32)} spacing, up to <b class="acc">${maxN}</b> fit on this ${fmt(p.l)} piece (${fmt(margin, 32)} margins).</span></div>`;
  const types = [...new Set(objs.map(o => o.type))];
  for (const t of types) {
    const o = objs.find(x => x.type === t), ins = objInsert(o);
    const okT = ins.t <= f.width + .001, gap = f.spacing - ins.headT, okW = ins.w <= f.span + .001;
    h += `<div>${okT && okW ? `<span class="grn">${I('check', 16)}</span>` : `<span class="red">${I('close', 16)}</span>`}<span>${esc(OBJECTS[t].n.split(' (')[0])}: ${fmt(ins.t, 64)} thick blade in a ${fmt(f.width, 32)} slot${okT ? '' : ' — too tight'}${okW ? '' : `; ${fmt(ins.w, 32)} wide > ${fmt(f.span, 32)} span`}.${n > 1 && f.rep !== 'across' ? ` Heads ${fmt(ins.headT, 32)} thick → ${gap >= .06 ? `<span class="grn">${fmt(gap, 32)} gap</span>` : `<span class="red">they collide (${fmt(gap, 32)})</span>`}` : ''}</span></div>`;
  }
  return h + '</div>';
}
function featEditor(p, f, i) {
  const pp = `feat:${p.id}:${i}`; const [la, lo] = axisLabels(f.face);
  let h = '';
  if (f.type === 'slot') {
    h += `<div class="g2">${fSel('Face', pp + ':face', f.face, faceOpts())}${fSel('Repeat', pp + ':rep', f.rep || 'len', [['len', 'Along length'], ['across', 'Across']])}</div>
    <div class="g2">${fLen(la, pp + ':at', f.at)}${fLen('Width', pp + ':width', f.width)}${fLen(lo, pp + ':off', f.off)}${fLen('Span across', pp + ':span', f.span)}${fLen('Depth', pp + ':depth', f.depth)}${fNum('Count', pp + ':count', f.count, { min: 1 })}</div>
    ${f.count > 1 ? `<div class="g2">${fLen('Spacing (center–center)', pp + ':spacing', f.spacing)}</div>` : ''}
    <div class="chips"><button class="chip" data-act="slotCenter" data-p="${p.id}" data-i="${i}">Center pattern</button><button class="chip" data-act="slotMax" data-p="${p.id}" data-i="${i}">Max count</button><button class="chip" data-act="slotFull" data-p="${p.id}" data-i="${i}">Full span</button><button class="chip" data-act="slotThru" data-p="${p.id}" data-i="${i}">Through</button></div>
    ${f.face === 'top' ? `<div class="g2" style="align-items:end">${fSel('Fill slots with', 'ui:fill:' + p.id + ':' + i, ui.fill?.[p.id + i] || 'random', [['random', 'Random car keys'], ...Object.entries(OBJECTS).filter(([k, o]) => !o.custom).map(([k, o]) => [k, o.n.split(' (')[0]])])}<button class="btn sm" style="height:40px" data-act="fill" data-p="${p.id}" data-i="${i}">${I('key', 16)} Fill</button></div>` : ''}
    ${fitReport(p, i, f)}`;
  } else if (f.type === 'hole') {
    h += `<div class="g2">${fSel('Face', pp + ':face', f.face, faceOpts(true))}${fSel('Repeat', pp + ':rep', f.rep || 'len', [['len', 'Along length'], ['across', 'Across']])}${fLen(la, pp + ':at', f.at)}${fLen(lo, pp + ':off', f.off)}${fLen('Diameter', pp + ':dia', f.dia)}${fLen('Depth (0 = through)', pp + ':depth', f.depth)}${fNum('Count', pp + ':count', f.count, { min: 1 })}${f.count > 1 ? fLen('Spacing', pp + ':spacing', f.spacing) : ''}</div>`;
  } else if (f.type === 'miter') {
    h += `<div class="g2">${fSel('End', pp + ':end', f.end, [['start', 'Left end'], ['end', 'Right end']])}${fNum('Miter angle', pp + ':angle', f.angle, { step: 1, unit: '°', min: 0, max: 75 })}${fSel('Long point on', pp + ':long', f.long, [['front', 'Front edge'], ['back', 'Back edge']])}${fNum('Bevel angle', pp + ':bevel', f.bevel, { step: 1, unit: '°', min: 0, max: 60 })}${f.bevel ? fSel('Bevel long point', pp + ':bevelLong', f.bevelLong, [['bottom', 'Bottom'], ['top', 'Top']]) : ''}</div>
    <div class="chips">${[0, 15, 22.5, 30, 45].map(a => `<button class="chip ${+f.angle === a ? 'on' : ''}" data-act="setv" data-path="${pp}:angle" data-v="${a}">${a}°</button>`).join('')}</div>`;
  } else {
    h += `<div class="g2">${fSel('Face', pp + ':face', f.face, faceOpts(true))}${fSel('Type', pp + ':kind', f.kind, [['wood', 'Wood screw'], ['deck', 'Deck screw'], ['pocket', 'Pocket-hole'], ['lag', 'Lag screw']])}${fLen(la, pp + ':at', f.at)}${fLen(lo, pp + ':off', f.off)}${fLen('Length', pp + ':len', f.len)}${fSel('Gauge', pp + ':gauge', f.gauge, [[6, '#6'], [8, '#8'], [10, '#10'], [12, '#12'], [14, '#14']], 1)}${fNum('Count', pp + ':count', f.count, { min: 1 })}${f.count > 1 ? fLen('Spacing', pp + ':spacing', f.spacing) : ''}${f.count > 1 ? fSel('Repeat', pp + ':rep', f.rep || 'len', [['len', 'Along length'], ['across', 'Across']]) : ''}${fSel('Into part', pp + ':into', f.into || '', [['', '—'], ...P().parts.filter(q => q.id !== p.id).map(q => [q.id, q.name])])}</div>`;
  }
  h += `<div class="btns"><button class="btn sm" data-act="showFeat" data-p="${p.id}" data-i="${i}">${I('target', 16)} Show</button><button class="btn sm" data-act="dupFeat" data-p="${p.id}" data-i="${i}">${I('copy', 16)}</button><button class="btn sm danger" data-act="delFeat" data-p="${p.id}" data-i="${i}">${I('trash', 16)}</button></div>`;
  return h;
}
function partInspector(p) {
  const pp = `part:${p.id}`; const st = S.stock.find(s => s.id === p.stock);
  return `<div class="card insp">
   <div class="ihead"><input data-path="${pp}:name" data-k="text" value="${esc(p.name)}" enterkeyhint="done"><span class="tag">${esc(profileName(p.t, p.w))}</span><button class="ib" data-act="desel">${I('close', 18)}</button></div>
   <div class="g2">${fSel('From stock', pp + ':stock', p.stock || '', [['', 'Auto-match'], ...S.stock.map(s => [s.id, (s.name ? s.name + ' · ' : '') + stockLabel(s)])])}${fSel('Wood', pp + ':mat', p.mat, matOpts())}</div>
   <div class="g3">${fLen('Length', pp + ':l', p.l)}${fLen('Width', pp + ':w', p.w)}${fLen('Thick', pp + ':t', p.t)}</div>
   ${st && p.l > st.len ? `<div class="warn">Longer than your ${fmtLen(st.len)} boards.</div>` : ''}
   ${(() => { const ov = overlaps().filter(o => o.a === p.id || o.b === p.id); return ov.length ? `<div class="warn">${I('info', 15)} Passes through ${ov.map(o => `“${esc(P().parts.find(q => q.id === (o.a === p.id ? o.b : o.a))?.name || '')}” by ${fmt(o.depth)}`).join(', ')} — real boards can't do that. <button class="btn sm" style="margin-top:8px" data-act="pushApart">Push apart</button></div>` : ''; })()}
   <div class="hs" style="margin-top:12px"><button class="chip" data-act="orient" data-o="flat">Lay flat</button><button class="chip" data-act="orient" data-o="edge">On edge</button><button class="chip" data-act="orient" data-o="up">Upright</button><button class="chip" data-act="turn">Turn 90°</button><button class="chip" data-act="floor">Drop to floor</button><button class="chip" data-act="dup">Duplicate</button><button class="chip" data-act="del" style="color:var(--red)">Delete</button></div>
   <div class="feat ${ui.open.pos ? 'open' : ''}"><div class="row tap" data-act="toggle" data-id="pos"><div class="fi">${I('move', 15)}</div><div class="grow"><b>Position & rotation</b><small>${(() => { const o = orientOf(p.rot); return o ? `${o.orient === 'upright' ? 'Upright' : o.orient === 'edge' ? 'On edge' : 'Flat'}${o.turn % 180 ? ', turned' : ''}` : 'Custom angle'; })()} · x ${fmt(p.pos[0])} · y ${fmt(p.pos[1])} · z ${fmt(p.pos[2])}</small></div><span class="chev">${I('chev', 18)}</span></div>
   ${ui.open.pos ? `<div class="ed"><div class="g3">${fLen('X (right)', pp + ':pos.0', p.pos[0])}${fLen('Y (up)', pp + ':pos.1', p.pos[1])}${fLen('Z (front)', pp + ':pos.2', p.pos[2])}</div><details style="margin-top:8px"><summary class="hint" style="cursor:pointer">Exact rotation (degrees)</summary><div class="g3">${fNum('Tilt X', pp + ':rot.0', p.rot[0], { step: 15, unit: '°' })}${fNum('Turn Y', pp + ':rot.1', p.rot[1], { step: 15, unit: '°' })}${fNum('Roll Z', pp + ':rot.2', p.rot[2], { step: 15, unit: '°' })}</div></details><p class="hint" style="margin-top:8px">Tip: tap a selected piece in 3D and drag it. It snaps to ${fmt(S.snap, 64)} and to other parts' edges${S.gravity ? ', and stacks on what\'s below' : ''}.</p></div>` : ''}</div>
   <div class="sech" style="margin-top:14px"><h3>Cuts & hardware</h3></div>
   ${p.features.map((f, i) => { const [a, b] = featSummary(p, f); const k = 'f' + p.id + i; const op = ui.open[k]; return `<div class="feat ${op ? 'open' : ''}"><div class="row tap" data-act="toggle" data-id="${k}"><div class="fi ${f.type}">${f.type[0].toUpperCase()}</div><div class="grow"><b>${a}</b><small>${esc(b)}</small></div><span class="chev">${I('chev', 18)}</span></div>${op ? `<div class="ed">${featEditor(p, f, i)}</div>` : ''}</div>`; }).join('') || '<p class="hint">No cuts yet. Add slots, holes, miters or screws.</p>'}
   <div class="chips">${['slot', 'hole', 'miter', 'screw'].map(t => `<button class="chip" data-act="addFeat" data-t="${t}">${I('plus', 15)} ${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
  </div>`;
}
function objInspector(o) {
  const pp = `obj:${o.id}`; const def = OBJECTS[o.type] || OBJECTS.box; const d = objDims(o);
  const dimKeys = def.kind === 'key' ? [['bladeL', 'Blade length'], ['bladeW', 'Blade width'], ['bladeT', 'Blade thick'], ['headH', 'Head height'], ['headW', 'Head width'], ['headT', 'Head thick']] : (def.kind === 'cyl' || def.kind === 'mug') ? [['dia', 'Diameter'], ['h', 'Height']] : [['x', 'Width (X)'], ['z', 'Depth (Z)'], ['y', 'Height (Y)']];
  return `<div class="card insp">
   <div class="ihead"><input data-path="${pp}:name" data-k="text" value="${esc(o.name)}" enterkeyhint="done"><span class="tag">to scale</span><button class="ib" data-act="desel">${I('close', 18)}</button></div>
   <p class="hint" style="margin:2px 0 0">${esc(def.n)}${o.slotOf ? ' · placed in a slot' : ''}</p>
   <div class="g3">${fLen('X', pp + ':pos.0', o.pos[0])}${fLen('Y (bottom)', pp + ':pos.1', o.pos[1])}${fLen('Z', pp + ':pos.2', o.pos[2])}</div>
   <div class="g3">${fNum('Tilt X', pp + ':rot.0', o.rot[0], { step: 15, unit: '°' })}${fNum('Turn Y', pp + ':rot.1', o.rot[1], { step: 15, unit: '°' })}${fNum('Roll Z', pp + ':rot.2', o.rot[2], { step: 15, unit: '°' })}</div>
   <div class="sech" style="margin-top:14px"><h3>Real dimensions</h3></div>
   <div class="g3">${dimKeys.map(([k, l]) => fLen(l, `${pp}:dims.${k}`, d[k])).join('')}</div>
   ${def.custom || def.kind === 'box' || def.kind === 'cyl' ? `<label class="fld"><span>Color</span><input type="color" class="tin" data-path="${pp}:dims.color" data-k="text" value="${esc(d.color || '#6aa7ff')}" style="padding:4px"></label>` : ''}
   <div class="chips">${def.kind === 'key' ? `<button class="chip" data-act="rekey">${I('dice', 15)} Different key</button>` : ''}<button class="chip" data-act="turn">Turn 90°</button><button class="chip" data-act="floor">Drop to floor</button><button class="chip" data-act="dup">Duplicate</button><button class="chip" data-act="del" style="color:var(--red)">Delete</button></div>
  </div>`;
}
function vDesign() {
  const pr = P(); const it = selItem();
  let h = it ? (ui.sel.kind === 'part' ? partInspector(it) : objInspector(it)) : `<p class="hint">Tap a piece in 3D (or below) to edit it. Tap it again and drag to move it.</p>`;
  h += `<div class="sec"><div class="sech"><h3>Parts · ${pr.parts.length}</h3><button class="chip" data-act="addPart">${I('plus', 15)} Part</button></div><div class="list">
   ${pr.parts.map(p => `<div class="row tap ${ui.sel?.id === p.id ? 'sel' : ''}" data-act="sel" data-kind="part" data-id="${p.id}"><div class="sw" style="background:${(MATERIALS[p.mat] || MATERIALS.spf).c}"></div><div class="grow"><b>${esc(p.name)}</b><small>${esc(profileName(p.t, p.w))} · ${fmt(p.l)} long${p.features.length ? ` · ${p.features.length} cut${p.features.length > 1 ? 's' : ''}` : ''}</small></div><button class="ib" data-act="focus" data-kind="part" data-id="${p.id}">${I('target', 18)}</button></div>`).join('') || '<div class="empty">No parts yet.</div>'}</div></div>
  <div class="sec"><div class="sech"><h3>Objects to scale · ${pr.objects.length}</h3><button class="chip" data-act="randKey">${I('dice', 15)} Key</button><button class="chip" data-act="addObj">${I('plus', 15)} Object</button></div><div class="list">
   ${pr.objects.map(o => `<div class="row tap ${ui.sel?.id === o.id ? 'sel' : ''}" data-act="sel" data-kind="obj" data-id="${o.id}"><div class="sw" style="background:${objDims(o).head || objDims(o).color || '#888'}"></div><div class="grow"><b>${esc(o.name)}</b><small>${esc((OBJECTS[o.type]?.n || '').split(' (')[0])}</small></div><button class="ib" data-act="focus" data-kind="obj" data-id="${o.id}">${I('target', 18)}</button></div>`).join('') || '<div class="empty">Add real-world objects (car keys, phone, mug…) to check what fits.</div>'}
   ${pr.objects.length > 1 ? `<button class="btn sm ghost danger" data-act="clearObjs">Remove all objects</button>` : ''}</div></div>`;
  return h;
}
function getSteps(plan) { const pr = P(); if (pr.stepSrc === 'ai' && pr.aiSteps?.length) return mapAISteps(pr, S); return autoSteps(pr, S, plan || cutPlan(pr, S)); }
function vBuild() {
  const pr = P(); if (!pr.parts.length) return `<div class="empty">Add parts in Design (or import an AI design) to get a cut list and steps.</div>`;
  const plan = cutPlan(pr, S); const steps = getSteps(plan); const doneN = steps.filter((s, i) => pr.done[doneKey(s, i)]).length;
  const sec = (k, title, body, def) => { const op = ui.open[k] ?? def; return `<div class="card ${op ? 'open' : ''}"><div class="row tap" data-act="toggleD" data-id="${k}" data-def="${def ? 1 : 0}"><div class="grow"><b>${title}</b></div><span class="chev">${I('chev', 18)}</span></div>${op ? `<div class="ed">${body}</div>` : ''}</div>`; };
  const cuts = pr.parts.map(p => { const b = plan.boards.find(b => b.cuts.some(c => c.p === p)); const notes = [b && b.s.kind !== 'sheet' && p.w < b.s.w - .02 ? 'rip' : '', ...p.features.map(f => f.type === 'miter' && (f.angle || f.bevel) ? 'miter' : f.type === 'slot' ? `${instances(f).length} slot` : f.type === 'hole' ? `${instances(f).length} hole` : '')].filter(Boolean); return `<tr><td><b>${esc(p.name)}</b></td><td>${fmt(p.l)} × ${fmt(p.w)} × ${fmt(p.t)}</td><td>${b ? '#' + b.no + (b.virt ? ' (buy)' : '') : '—'}</td><td class="mut">${notes.join(', ')}</td></tr>`; }).join('');
  const hw = [...screwTotals(pr).map(s => `${s.qty} × ${esc(s.label)}`), ...pr.hardware.map(h => `${esc(h.qty)} × ${esc(h.item)}${h.note ? ` <span class="mut">— ${esc(h.note)}</span>` : ''}`)];
  return `<div class="stat"><div><b>${pr.parts.length}</b><small>parts</small></div><div><b>${plan.boards.length}</b><small>boards</small></div><div><b>${steps.length}</b><small>steps</small></div><div><b>${plan.wastePct}%</b><small>waste</small></div></div>
  ${pr.summary ? `<p class="hint">${esc(pr.summary)}</p>` : ''}
  <button class="btn pri wide" style="height:52px;font-size:16px" data-act="play" data-i="${Math.min(doneN, steps.length - 1)}">${I('play', 18)} ${doneN ? `Continue — step ${Math.min(doneN + 1, steps.length)} of ${steps.length}` : `Start building · ${steps.length} steps`}</button>
  ${pr.aiSteps?.length ? `<div class="seg"><button class="${pr.stepSrc !== 'ai' ? 'on' : ''}" data-act="stepSrc" data-v="auto">Tool-aware steps</button><button class="${pr.stepSrc === 'ai' ? 'on' : ''}" data-act="stepSrc" data-v="ai">AI's steps</button></div>` : ''}
  ${(() => { const ov = overlaps(); const nm = id => esc(pr.parts.find(q => q.id === id)?.name || ''); return ov.length ? `<div class="warn"><b>Parts pass through each other:</b><br>${ov.map(o => `“${nm(o.a)}” and “${nm(o.b)}” overlap by ${fmt(o.depth)}`).join('<br>')}<br><small class="mut">Select one and tap “Push apart”, or ask the AI to fix it.</small></div>` : ''; })()}
  ${plan.buy.length ? `<div class="warn"><b>Buy before you start:</b><br>${plan.buy.map(([k, n]) => `${n} × ${esc(k)}`).join('<br>')}</div>` : ''}
  ${sec('b-cut', 'Cut list', `<table class="cl"><tr><th>Part</th><th>Size</th><th>Board</th><th></th></tr>${cuts}</table><button class="btn sm" style="margin-top:10px" data-act="copyCuts">${I('copy', 15)} Copy cut list</button>`, true)}
  ${sec('b-boards', `Board layouts · kerf ${fmt(plan.kerf)}`, plan.boards.map(b => `<div style="margin:8px 0 2px;font-size:13px"><b>#${b.no}</b> ${esc(stockLabel(b.s))}${b.virt ? ' <span class="red">· buy</span>' : ''} <span class="mut">· ${b.s.kind === 'sheet' ? '' : fmt(Math.max(0, b.waste)) + ' left'}</span></div><div class="svgw">${boardSVG(b)}</div>`).join(''), true)}
  ${hw.length ? sec('b-hw', 'Hardware', hw.map(x => `<div style="padding:4px 0">${x}</div>`).join(''), false) : ''}
  ${sec('b-steps', `All steps · ${doneN}/${steps.length} done`, `<div class="list">${steps.map((s, i) => `<div class="row tap" data-act="play" data-i="${i}"><button class="ib ${pr.done[doneKey(s, i)] ? 'on' : ''}" data-act="doneT" data-i="${i}">${pr.done[doneKey(s, i)] ? I('check', 18) : `<b style="font-size:13px">${i + 1}</b>`}</button><div class="grow"><b style="white-space:normal">${esc(s.title)}</b><small>${esc(s.tool?.name || '')}</small></div></div>`).join('')}</div>${doneN ? `<button class="btn sm ghost" data-act="resetDone">Reset progress</button>` : ''}`, false)}
  ${sec('b-exp', 'Export & share', `<div class="btns"><button class="btn sm" data-act="exp" data-f="stl">${I('down', 15)} STL (in)</button><button class="btn sm" data-act="exp" data-f="stlmm">${I('down', 15)} STL (mm)</button><button class="btn sm" data-act="exp" data-f="obj">${I('down', 15)} OBJ</button><button class="btn sm" data-act="exp" data-f="json">${I('down', 15)} Project file</button><button class="btn sm" data-act="print">${I('print', 15)} Printable plan</button></div>${fBool('Include objects (keys etc.) in 3D files', 'S::expObj', S.expObj)}`, false)}`;
}
const doneKey = (s, i) => `${P().stepSrc || 'auto'}:${i}:${s.title}`;
const IDEAS = ['Key holder that stands 8 car keys upright in slots, cut from one 2x4', 'Wall shelf 24" wide with a hidden French cleat', 'Workbench 48" × 24" × 36" tall from 2x4s and a plywood top', 'Desk caddy with a phone slot, key slots and a wallet tray', 'Raised garden bed 4\' × 2\' from 2x6s', 'Picture frame for an 8×10 photo with 45° miters', 'Two-tier shoe rack for 8 pairs', 'Plant stand with 3 staggered levels'];
const TWEAKS = ['Make it 2" longer', 'Add one more slot', 'Space the slots wider for big key fobs', 'Make the slots 1/4" deeper', 'Add 2 holes to hang it on a wall', 'Use pocket screws instead of face screws', 'Make it fit on my scrap 2x4', 'Add a back rail screwed on behind it'];
const editing = () => S.aiMode === 'edit' && P().parts.length > 0;
const promptNow = () => editing() ? buildEditPrompt(S, P(), S.aiEdit, S.aiInc) : buildPrompt(S, P(), S.aiDraft, S.aiInc);
function vAI() {
  const inc = S.aiInc, ed = editing(), has = P().parts.length > 0;
  return `<div class="seg" style="margin-bottom:10px"><button class="${ed ? '' : 'on'}" data-act="aiMode" data-v="new">New design</button><button class="${ed ? 'on' : ''}" data-act="aiMode" data-v="edit" ${has ? '' : 'disabled style="opacity:.4"'}>Edit this build</button></div>
  <p class="hint">${ed ? `Tell it what to change on “${esc(P().name)}”. Only that changes — you'll see every difference before it's applied.` : 'Describe anything. Kerf packs your lumber, tools and design into the request, and the design comes back in 3D with tool-by-tool steps.'}</p>
  <textarea class="ta" id="aitext" style="min-height:${ed ? 90 : 120}px" placeholder="${ed ? 'e.g. make it 14&quot; long and add one more slot' : 'e.g. A key holder that fits 8 car keys standing up, made from my 2x4 scrap, wall-mounted with 2 screws…'}">${esc(ed ? S.aiEdit : S.aiDraft)}</textarea>
  <div class="hs">${(ed ? TWEAKS : IDEAS).map((t, i) => `<button class="chip" data-act="idea" data-i="${i}">${esc(ed ? t : t.split(' ').slice(0, 4).join(' ') + '…')}</button>`).join('')}</div>
  <div class="sech" style="margin-top:6px"><h3>Include</h3></div>
  <div class="chips">${[['stock', 'Lumber'], ['tools', 'Tools'], ...(ed ? [] : [['design', 'Current design']]), ['objects', 'Objects list']].map(([k, l]) => `<button class="chip ${inc[k] ? 'on' : ''}" data-act="aiInc" data-k="${k}">${inc[k] ? I('check', 14) : ''}${l}</button>`).join('')}</div>
  ${ui.sample ? `<button class="btn pri wide" style="height:52px;font-size:16px" data-act="aiAsk">${ui.aiBusy ? `${I('close', 18)} Stop` : `${I(ed ? 'wand' : 'ai', 19)} ${ed ? 'Make the change with Claude' : 'Design it with Claude'}`}</button>${ui.aiBusy ? `<div class="okb" id="aistat">Claude is thinking… (can take up to a minute)</div>` : ''}<p class="hint" style="text-align:center;margin:0 0 4px">or send it to any AI yourself</p>` : ''}
  <button class="btn ${ui.sample ? '' : 'pri'} wide" data-act="aiCopy">${I('copy', 18)} Copy prompt</button>
  <div class="g2"><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="https://claude.ai/new" data-act="aiOpen" data-t="claude">${I('link', 16)} Claude</a><a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="https://chatgpt.com/" data-act="aiOpen" data-t="chatgpt">${I('link', 16)} ChatGPT</a></div>
  <button class="btn sm ghost" style="margin-top:6px" data-act="aiPrev">${ui.aiPrev ? 'Hide' : 'Preview'} prompt</button>
  ${ui.aiPrev ? `<pre class="prev">${esc(promptNow())}</pre>` : ''}
  <div class="sech" style="margin-top:18px"><h3>Paste the AI's reply</h3></div>
  <textarea class="ta" id="aireply" style="min-height:96px;font-size:13px" placeholder="Paste the whole reply (or just the \`\`\`json block)">${esc(ui.aiReply)}</textarea>
  <div class="btns">${ed ? `<button class="btn sm pri" data-act="aiImport" data-m="edit">${I('check', 15)} Review & apply</button>` : `<button class="btn sm pri" data-act="aiImport" data-m="new">Import as new project</button><button class="btn sm" data-act="aiImport" data-m="replace">Replace current</button>`}</div>`;
}

/* ================= pickers ================= */
function pickStock() {
  const st = { prof: 'n:2x4', len: 96, qty: 1, mat: 'spf', custom: false };
  const sh = openSub('Add lumber', '', {
    mount: s => { }
  });
  const render = () => sh.render(() => {
    const isSheet = st.prof.startsWith('sh:');
    return `<div class="sech"><h3>Size</h3></div><div class="chips">${NOMINAL.map(n => `<button class="chip ${st.prof === 'n:' + n[0] ? 'on' : ''}" data-act="ps" data-k="prof" data-v="n:${n[0]}">${n[0]}</button>`).join('')}${SHEETS.map((s, i) => `<button class="chip ${st.prof === 'sh:' + i ? 'on' : ''}" data-act="ps" data-k="prof" data-v="sh:${i}">${s[0]}</button>`).join('')}</div>
    <div class="sech" style="margin-top:10px"><h3>${isSheet ? 'Sheet' : 'Length'}</h3></div>
    ${isSheet ? `<p class="hint">Full sheet 4' × 8' (edit after adding for partial sheets).</p>` : `<div class="chips">${LENGTHS.map(l => `<button class="chip ${st.len === l ? 'on' : ''}" data-act="ps" data-k="len" data-v="${l}">${fmtLen(l)}</button>`).join('')}</div>
    <div class="g2">${`<label class="fld"><span>Or exact length</span><div class="stp"><input id="pslen" value="${esc(fmtIn(st.len))}" data-k="len"><em>${uUnit()}</em></div></label>`}</div>`}
    <div class="g2"><label class="fld"><span>Quantity</span><div class="stp"><button data-act="ps" data-k="qty" data-v="${Math.max(1, st.qty - 1)}">−</button><input value="${st.qty}" readonly><button data-act="ps" data-k="qty" data-v="${st.qty + 1}">+</button></div></label>
    <label class="fld"><span>Wood</span><div class="stp"><select id="psmat">${matOpts().map(([k, l]) => `<option value="${k}" ${k === st.mat ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label></div>
    <button class="btn pri wide" data-act="psAdd">${I('plus', 18)} Add ${st.qty} × ${st.prof.startsWith('n:') ? st.prof.slice(2) + ' × ' + fmtLen(st.len) : SHEETS[+st.prof.slice(3)][0]}</button>`;
  });
  sh.st = st; sh.kind = 'stock'; sh.rerender = render; render();
  sh.body.addEventListener('change', e => { if (e.target.id === 'pslen') { const v = parseLen(e.target.value); if (v > 0) { st.len = v; render(); } } if (e.target.id === 'psmat') st.mat = e.target.value; });
}
function pickTool() {
  const cats = {}; Object.entries(TOOLS).forEach(([k, t]) => (cats[t.cat] = cats[t.cat] || []).push([k, t]));
  const sh = openSub('Add tools', '');
  const render = () => sh.render(() => `<p class="hint" style="margin-top:0">Tap everything you own. You can fine-tune each one after.</p>${Object.entries(cats).map(([c, list]) => `<div class="sech" style="margin:12px 2px 6px"><h3>${c}</h3></div><div class="tgrid">${list.map(([k, t]) => { const have = S.tools.filter(x => x.type === k).length; return `<button class="tpick ${have ? 'have' : ''}" data-act="ptAdd" data-t="${k}">${have ? `<span class="bdg">${I('check', 12, 3)}</span>` : ''}${I(t.ic, 24)}<span>${t.n}</span></button>`; }).join('')}</div>`).join('')}<button class="btn pri wide" data-act="closeSub">Done</button>`);
  sh.rerender = render; render();
}
function pickPart() {
  const sh = openSub('Add a part', '');
  sh.render(() => `<p class="hint" style="margin-top:0">Pick a board from your lumber, or a standard size.</p><div class="list">${S.stock.map(s => `<div class="row tap" data-act="ppAdd" data-s="${s.id}"><div class="sw" style="background:${(MATERIALS[s.mat] || MATERIALS.spf).c}"></div><div class="grow"><b>${esc(s.name ? s.name + ' · ' : '')}${esc(stockLabel(s))}</b><small>adds a ${fmt(Math.min(12, s.len))} piece — set the length after</small></div>${I('plus', 18)}</div>`).join('')}</div>
   <div class="sech" style="margin-top:12px"><h3>Standard sizes</h3></div><div class="chips">${NOMINAL.map(n => `<button class="chip" data-act="ppAdd" data-n="${n[0]}">${n[0]}</button>`).join('')}<button class="chip" data-act="ppAdd" data-n="ply">3/4" ply panel</button></div>`);
}
function pickObj() {
  const sh = openSub('Add a real-world object', '');
  sh.render(() => `<p class="hint" style="margin-top:0">True-to-size reference objects. Edit any dimension after adding.</p><div class="list">${Object.entries(OBJECTS).map(([k, o]) => `<div class="row tap" data-act="poAdd" data-t="${k}"><div class="sw" style="background:${o.d.head || o.d.color}"></div><div class="grow"><b>${esc(o.n.split(' (')[0])}</b><small>${esc(o.n.includes('(') ? o.n.split(' (')[1].replace(')', '') : o.kind === 'key' ? `${fmt(o.d.bladeL + o.d.headH)} long` : o.kind === 'cyl' || o.kind === 'mug' ? `${fmt(o.d.dia)} dia × ${fmt(o.d.h)}` : `${fmt(o.d.x)} × ${fmt(o.d.z)} × ${fmt(o.d.y)}`)}</small></div>${I('plus', 18)}</div>`).join('')}</div>`);
}
function openProjects() {
  const sh = openSub('Projects & settings', '');
  const render = () => sh.render(() => `<div class="list">${S.projects.map(p => `<div class="row tap ${p.id === S.cur ? 'sel' : ''}" data-act="pjOpen" data-id="${p.id}"><div class="tic">${I('cube', 18)}</div><div class="grow"><b>${esc(p.name)}</b><small>${p.parts.length} parts · ${p.objects.length} objects</small></div>${p.id === S.cur ? `<span class="acc">${I('check', 18)}</span>` : ''}</div>`).join('')}</div>
   ${fText('Rename current project', 'proj::name', P().name)}
   <div class="btns"><button class="btn sm" data-act="pjNew">${I('plus', 15)} New</button><button class="btn sm" data-act="pjDup">${I('copy', 15)} Duplicate</button><button class="btn sm" data-act="pjImport">${I('up', 15)} Import file</button><button class="btn sm" data-act="exp" data-f="json">${I('down', 15)} Export</button>${S.projects.length > 1 ? `<button class="btn sm danger" data-act="pjDel">${I('trash', 15)} Delete</button>` : ''}</div>
   <div class="sech" style="margin-top:18px"><h3>Settings</h3></div>
   <label class="fld"><span>Units</span></label><div class="seg"><button class="${S.units === 'in' ? 'on' : ''}" data-act="setv" data-path="S::units" data-v="in" data-str="1">Inches (fractions)</button><button class="${S.units === 'mm' ? 'on' : ''}" data-act="setv" data-path="S::units" data-v="mm" data-str="1">Millimeters</button></div>
   <label class="fld"><span>Drag snap</span></label><div class="seg">${[[1 / 16, '1/16'], [1 / 8, '1/8'], [1 / 4, '1/4'], [1, '1"'], [0, 'Off']].map(([v, l]) => `<button class="${Math.abs(S.snap - v) < 1e-6 ? 'on' : ''}" data-act="setv" data-path="S::snap" data-v="${v}">${l}</button>`).join('')}</div>
   ${fBool('Stack pieces when dragging (gravity)', 'S::gravity', S.gravity)}
   <div class="btns" style="margin-top:14px"><button class="btn sm ghost" data-act="pjDemo">Add the key-holder demo</button><button class="btn sm ghost danger" data-act="resetAll">Reset everything</button></div>
   <p class="hint" style="margin-top:14px">Saved on this device automatically. Use Export to back up or move a project to another device. Add to Home Screen for a full-screen app.</p>`);
  sh.rerender = render; render();
}

/* ================= step player ================= */
function openPlayer(i) { const steps = getSteps(); ui.player = { open: true, i: clamp(i | 0, 0, steps.length - 1) }; renderPlayer(); $('#player').classList.add('on'); $('#backstep').style.display = 'none'; renderSel(); }
function closePlayer() { if (!ui.player) return; ui.player.open = false; $('#player').classList.remove('on'); renderSel(); }
function renderPlayer() {
  const pr = P(), steps = getSteps(), i = ui.player.i, s = steps[i]; if (!s) return closePlayer();
  const part = pr.parts.find(p => p.id === s.partId);
  const plan = s.board != null ? cutPlan(pr, S) : null; const board = plan?.boards[s.board];
  const done = pr.done[doneKey(s, i)];
  const tdef = s.tool && TOOLS[s.tool.type];
  $('#player').innerHTML = `<header><button class="ib" data-act="closePlayer">${I('close')}</button><div class="pg"><i style="width:${(i + 1) / steps.length * 100}%"></i></div><span class="cnt">${i + 1} / ${steps.length}</span></header>
  <div class="pb" id="pbody">
   ${s.tool ? `<div class="ptool"><span class="tic">${I(tdef?.ic || 'tools', 17)}</span><b>${esc(s.tool.name)}</b></div>` : ''}
   <h2>${esc(s.title)}</h2>
   ${s.settings?.length ? `<div class="sets">${s.settings.map(([k, v]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
   ${s.place ? `<div class="pbox"><h5>Place the wood</h5><p>${esc(s.place)}</p></div>` : ''}
   ${board ? `<div class="svgw">${boardSVG(board, 600)}</div>` : part ? `<div class="svgw">${partSVG(part, s.feat ?? -1, 600)}</div>` : ''}
   ${s.meas?.length ? `<div class="pbox"><h5>Measure & mark</h5><ul>${s.meas.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
   ${s.how?.length ? `<div class="pbox"><h5>How</h5><ol class="how">${s.how.map(m => `<li>${esc(m)}</li>`).join('')}</ol></div>` : ''}
   ${s.safety ? `<div class="pbox safe"><h5>Safety</h5><p>${esc(s.safety)}</p></div>` : ''}
   ${s.check ? `<div class="pbox chk"><h5>Check</h5><p>${esc(s.check)}</p></div>` : ''}
   ${part ? `<button class="btn wide" data-act="show3d">${I('target', 17)} Show in 3D</button>` : ''}
  </div>
  <footer><button class="btn nav" data-act="pnav" data-d="-1" ${i ? '' : 'disabled style="opacity:.35"'}>${I('left')}</button><button class="btn ${done ? '' : 'pri'}" data-act="pdone">${done ? I('check', 18) + ' Done — next' : 'Mark done & next'}</button><button class="btn nav" data-act="pnav" data-d="1" ${i < steps.length - 1 ? '' : 'disabled style="opacity:.35"'}>${I('right')}</button></footer>`;
  const pb = $('#pbody'); let sx = null, sy = null;
  pb.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  pb.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null; if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6) navStep(dx < 0 ? 1 : -1); }, { passive: true });
}
function navStep(d) { const n = getSteps().length; ui.player.i = clamp(ui.player.i + d, 0, n - 1); renderPlayer(); $('#pbody').scrollTop = 0; }

/* ================= print ================= */
function printPlan() {
  const pr = P(), plan = cutPlan(pr, S), steps = getSteps(plan);
  $('#print').innerHTML = `<h1>${esc(pr.name)}</h1><p>${esc(pr.summary || '')}</p>
  <h2>Cut list</h2><table><tr><th>Part</th><th>L</th><th>W</th><th>T</th></tr>${pr.parts.map(p => `<tr><td>${esc(p.name)}</td><td>${fmt(p.l)}</td><td>${fmt(p.w)}</td><td>${fmt(p.t)}</td></tr>`).join('')}</table>
  <h2>Boards</h2>${plan.boards.map(b => `<p><b>#${b.no}</b> ${esc(stockLabel(b.s))}${b.virt ? ' (buy)' : ''}</p>${boardSVG(b, 640).replace(/#9a958c/g, '#444')}`).join('')}
  <h2>Steps</h2>${steps.map((s, i) => `<div class="st"><b>${i + 1}. ${esc(s.title)}</b>${s.tool ? ` — <i>${esc(s.tool.name)}</i>` : ''}${s.settings.length ? `<p>${s.settings.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join(' · ')}</p>` : ''}${s.place ? `<p><b>Place:</b> ${esc(s.place)}</p>` : ''}${s.meas.length ? `<ul>${s.meas.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}${s.how.length ? `<ol>${s.how.map(m => `<li>${esc(m)}</li>`).join('')}</ol>` : ''}${s.safety ? `<p><b>Safety:</b> ${esc(s.safety)}</p>` : ''}</div>`).join('')}`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(pr.name)} plan</title><style>body{font:15px/1.45 system-ui,sans-serif;max-width:820px;margin:24px auto;padding:0 16px;color:#111}h1{font-size:26px}h2{font-size:18px;margin:22px 0 8px;border-bottom:1px solid #999}.st{page-break-inside:avoid;border:1px solid #ccc;border-radius:8px;padding:10px 12px;margin:10px 0}svg{max-width:100%;height:auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:4px 6px;text-align:left}</style></head><body>${$('#print').innerHTML}</body></html>`;
  $('#print').innerHTML = '';
  const base = pr.name.replace(/[^\w\- ]+/g, '').trim() || 'kerf';
  saveFile(`${base} build plan.html`, html, 'text/html');
}

/* ================= actions ================= */
const sel = () => selItem();
function orientPart(it, o) { const cur = orientOf(it.rot); it.rot = presetRot(o === 'up' ? 'upright' : o, cur ? cur.turn : 0); }
function dropToFloor(kind, it) { sync(P(), ui); const b = worldBox(kind, it.id); if (b) it.pos[1] += -b.min.y; }
function findSpot() { const pr = P(); if (!pr.parts.length && !pr.objects.length) return [0, 0]; let maxZ = -Infinity; for (const p of pr.parts) { const bb = worldBox('part', p.id); if (bb) maxZ = Math.max(maxZ, bb.max.z); } return [0, (isFinite(maxZ) ? maxZ : 0) + 3]; }
const A = {
  tab: el => { const t = el.dataset.tab; if (ui.tab === t && main.isOpen) { closeMain(); } else openTab(t); renderTabs(); },
  closeSheet: () => { closeMain(); },
  closeSub: () => topSub()?.close(),
  projects: () => openProjects(),
  undo, redo,
  fit: () => fit(), view: () => { const v = ['iso', 'top', 'front', 'side'][ui.viewI = (ui.viewI + 1) % 4]; setView(v); toast({ iso: '3D view', top: 'Top view', front: 'Front view', side: 'Side view' }[v]); },
  xray: () => { ui.xray = !ui.xray; renderRail(); sync(P(), ui); },
  measure: () => { ui.measure = !ui.measure; G.measure.on = ui.measure; if (!ui.measure) clearMeasure(); else toast('Tap two points to measure'); renderRail(); },
  toggle: el => { const id = el.dataset.id; ui.open[id] = !ui.open[id]; renderPanel(); },
  toggleD: el => { const id = el.dataset.id; ui.open[id] = !(ui.open[id] ?? el.dataset.def === '1'); renderPanel(); },
  bool: el => commit(() => { const [o, k, kind, id] = target(el.dataset.path); if (o) { o[k] = !o[k]; afterSet(kind, id, k, o); } }),
  setv: el => commit(() => { const v = el.dataset.str ? el.dataset.v : +el.dataset.v; applyPath(el.dataset.path, v); }) || topSub()?.rerender?.(),
  // stock
  addStock: () => pickStock(),
  ps: el => { const sh = topSub(); const k = el.dataset.k; sh.st[k] = k === 'prof' ? el.dataset.v : +el.dataset.v; sh.rerender(); },
  psAdd: () => { const sh = topSub(), st = sh.st; commit(() => { let s; if (st.prof.startsWith('sh:')) { const x = SHEETS[+st.prof.slice(3)]; s = newStock({ kind: 'sheet', name: x[0], t: x[1], w: 48, len: 96, qty: st.qty, mat: x[2] }); } else { const n = NOMINAL.find(n => n[0] === st.prof.slice(2)); s = newStock({ t: n[1], w: n[2], len: st.len, qty: st.qty, mat: st.mat }); } S.stock.push(s); }); toast('Added to your lumber'); sh.close(); },
  dupStock: el => commit(() => { const s = S.stock.find(x => x.id === el.dataset.id); S.stock.push({ ...deep(s), id: uid('s') }); }),
  delStock: el => commit(() => { S.stock = S.stock.filter(x => x.id !== el.dataset.id); P().parts.forEach(p => { if (p.stock === el.dataset.id) p.stock = null; }); }),
  // tools
  addTool: () => pickTool(),
  garageKit: () => commit(() => { GARAGE_KIT.forEach(t => S.tools.push(newTool(t))); }),
  ptAdd: el => { commit(() => S.tools.push(newTool(el.dataset.t))); toast(`${TOOLS[el.dataset.t].n} added`); topSub()?.rerender(); },
  delTool: el => commit(() => { S.tools = S.tools.filter(x => x.id !== el.dataset.id); }),
  // design
  sel: el => { ui.sel = { kind: el.dataset.kind, id: el.dataset.id }; clearHighlight(); refresh(); },
  desel: () => { ui.sel = null; refresh(); },
  focus: el => { ui.sel = { kind: el.dataset.kind, id: el.dataset.id }; refresh(); const b = worldBox(el.dataset.kind, el.dataset.id); if (b) fit(b.expandByScalar(el.dataset.kind === 'obj' ? 2 : 1.5)); if (!isDesk()) closeMain(); },
  edit: () => openTab('design', 'half'),
  addPart: () => pickPart(),
  ppAdd: el => {
    let p; const sid = el.dataset.s, n = el.dataset.n;
    if (sid) { const s = S.stock.find(x => x.id === sid); p = newPart({ name: `Part ${P().parts.length + 1}`, stock: s.id, t: s.t, w: s.kind === 'sheet' ? 12 : s.w, l: Math.min(12, s.len), mat: s.mat }); }
    else if (n === 'ply') p = newPart({ name: `Panel ${P().parts.length + 1}`, t: .71875, w: 12, l: 24, mat: 'ply' });
    else { const x = NOMINAL.find(q => q[0] === n); p = newPart({ name: `Part ${P().parts.length + 1}`, t: x[1], w: x[2], l: 12 }); }
    const [px, pz] = findSpot(); p.pos = [px, p.t / 2, pz + p.w / 2];
    commit(() => P().parts.push(p)); ui.sel = { kind: 'part', id: p.id }; topSub()?.close(); refresh(); fit(); if (!main.isOpen || ui.tab !== 'design') openTab('design');
  },
  addObj: () => pickObj(),
  poAdd: el => { const o = makeObj(el.dataset.t); const [x, z] = findSpot(); o.pos = [x, 0, z + 1]; commit(() => P().objects.push(o)); ui.sel = { kind: 'obj', id: o.id }; topSub()?.close(); refresh(); fit(); },
  randKey: () => { const t = KEY_TYPES[Math.floor(Math.random() * KEY_TYPES.length)]; const o = makeObj(t, { random: true }); const [x, z] = findSpot(); o.pos = [x + (Math.random() - .5) * 4, 0, z + 1]; o.rot = [0, 0, 90]; o.pos[1] = .3; commit(() => P().objects.push(o)); ui.sel = { kind: 'obj', id: o.id }; refresh(); const it = sel(); dropToFloor('obj', it); refresh(); toast(o.name); },
  rekey: () => commit(() => { const o = sel(); const t = KEY_TYPES[Math.floor(Math.random() * KEY_TYPES.length)]; const n = makeObj(t, { random: true }); Object.assign(o, { type: t, dims: n.dims, seed: n.seed, name: n.name }); }),
  clearObjs: () => commit(() => { P().objects = []; }),
  dup: () => { const it = sel(); if (!it) return; const c = deep(it); c.id = uid(ui.sel.kind === 'part' ? 'p' : 'o'); c.name = it.name + ' copy'; delete c.slotOf; const b = worldBox(ui.sel.kind, it.id); c.pos[2] += b ? (b.max.z - b.min.z) + 1 : 2; commit(() => (ui.sel.kind === 'part' ? P().parts : P().objects).push(c)); ui.sel = { kind: ui.sel.kind, id: c.id }; refresh(); },
  del: () => { const it = sel(); if (!it) return; const k = ui.sel.kind; commit(() => { if (k === 'part') { P().parts = P().parts.filter(x => x.id !== it.id); P().objects = P().objects.filter(o => !o.slotOf?.startsWith(it.id + ':')); } else P().objects = P().objects.filter(x => x.id !== it.id); }); ui.sel = null; refresh(); toast('Deleted — Undo to restore'); },
  turn: () => { const it = sel(); if (!it) return; commit(() => { it.rot = yawRot(it.rot, 90); }); if (ui.sel.kind === 'part') { const np = separate(it.id); if (np) { it.pos = np; save(); refresh(); } } },
  onedge: () => { const it = sel(); if (!it) return; const o = orientOf(it.rot); commit(() => orientPart(it, o?.orient === 'edge' ? 'flat' : 'edge')); dropToFloor('part', it); const np = separate(it.id); if (np) it.pos = np; save(); refresh(); },
  pushApart: () => { const it = sel(); if (!it) return; pushUndo(); const np = separate(it.id); if (np) { it.pos = np; save(); refresh(); toast('Pushed apart'); } },
  orient: el => { const it = sel(); if (it) { commit(() => orientPart(it, el.dataset.o)); dropToFloor('part', it); const np = separate(it.id); if (np) it.pos = np; save(); refresh(); } },
  floor: () => { const it = sel(); if (it) { pushUndo(); dropToFloor(ui.sel.kind, it); save(); refresh(); } },
  addFeat: el => { const p = sel(); if (!p) return; commit(() => p.features.push(FEAT[el.dataset.t](p))); ui.open['f' + p.id + (p.features.length - 1)] = true; renderPanel(); highlight(p, p.features.length - 1); },
  dupFeat: el => { const p = P().parts.find(x => x.id === el.dataset.p); commit(() => p.features.splice(+el.dataset.i + 1, 0, deep(p.features[+el.dataset.i]))); },
  delFeat: el => { const p = P().parts.find(x => x.id === el.dataset.p); const i = +el.dataset.i; commit(() => { p.features.splice(i, 1); P().objects = P().objects.filter(o => o.slotOf !== p.id + ':' + i); }); },
  showFeat: el => { const p = P().parts.find(x => x.id === el.dataset.p); focusPart(p); highlight(p, +el.dataset.i); if (!isDesk()) main.setSnap('half'); },
  slotCenter: el => { const p = P().parts.find(x => x.id === el.dataset.p), f = p.features[+el.dataset.i]; commit(() => { const n = instances(f).length; if (f.rep === 'across') f.off = Math.max(0, (faceInfo(p, f.face).lim - ((n - 1) * f.spacing + f.span)) / 2); else f.at = Math.max(0, (p.l - ((n - 1) * f.spacing + f.width)) / 2); refill(p, +el.dataset.i); }); },
  slotMax: el => { const p = P().parts.find(x => x.id === el.dataset.p), f = p.features[+el.dataset.i]; commit(() => { const m = Math.max(.25, Math.min(f.at, p.l / 3)); if (f.rep === 'across') f.count = Math.max(1, Math.floor((faceInfo(p, f.face).lim - f.span) / Math.max(f.spacing, .01)) + 1); else { f.count = Math.max(1, Math.floor((p.l - 2 * m - f.width) / Math.max(f.spacing, .01)) + 1); f.at = (p.l - ((f.count - 1) * f.spacing + f.width)) / 2; } refill(p, +el.dataset.i); }); toast(`${p.features[+el.dataset.i].count} slots`); },
  slotFull: el => { const p = P().parts.find(x => x.id === el.dataset.p), f = p.features[+el.dataset.i]; commit(() => { f.off = 0; f.span = faceInfo(p, f.face).lim; refill(p, +el.dataset.i); }); },
  slotThru: el => { const p = P().parts.find(x => x.id === el.dataset.p), f = p.features[+el.dataset.i]; commit(() => { f.depth = faceInfo(p, f.face).dlim; refill(p, +el.dataset.i); }); },
  fill: el => { const p = P().parts.find(x => x.id === el.dataset.p); const i = +el.dataset.i; const t = (ui.fill || {})[p.id + i] || 'random'; let n = 0; commit(() => { n = fillSlots(P(), p, i, t); }); toast(n ? `Placed ${n} in the slots` : 'Fill works on top-face slots'); },
  // build
  play: (el, e) => { if (e?.target.closest('[data-act="doneT"]')) return; openPlayer(+el.dataset.i || 0); },
  doneT: el => { const steps = getSteps(); const i = +el.dataset.i; const k = doneKey(steps[i], i); commit(() => { P().done[k] = !P().done[k]; }, { undo: false }); },
  resetDone: () => commit(() => { P().done = {}; }),
  stepSrc: el => commit(() => { P().stepSrc = el.dataset.v; }, { undo: false }),
  copyCuts: async () => { const pr = P(), plan = cutPlan(pr, S); const txt = `${pr.name} — cut list\n` + pr.parts.map(p => `${p.name}: ${fmt(p.l)} × ${fmt(p.w)} × ${fmt(p.t)}`).join('\n') + '\n\nBoards:\n' + plan.boards.map(b => `#${b.no} ${stockLabel(b.s)}${b.virt ? ' (buy)' : ''}: ` + b.cuts.map(c => `${c.p.name} ${fmt(c.len ?? c.l)}`).join(', ')).join('\n'); toast(await copyText(txt) ? 'Cut list copied' : 'Copy failed'); },
  exp: el => { const f = el.dataset.f, pr = P(), base = pr.name.replace(/[^\w\- ]+/g, '').trim() || 'kerf'; sync(pr, { ...ui, xray: false });
    let name, data, type;
    if (f === 'json') { name = `${base}.kerf.json`; data = JSON.stringify({ kerfProject: 1, project: pr, stock: S.stock, tools: S.tools }, null, 1); type = 'application/json'; }
    else if (f === 'stl' || f === 'stlmm') { name = `${base} ${f === 'stl' ? 'inches' : 'mm'}.stl`; data = exportSTL(S.expObj, f === 'stlmm'); type = 'model/stl'; }
    else { name = `${base}.obj`; data = exportOBJ(S.expObj, false); type = 'text/plain'; }
    sync(pr, ui); saveFile(name, data, type); },
  print: () => printPlan(),
  closePlayer: () => closePlayer(),
  pnav: el => navStep(+el.dataset.d),
  pdone: () => { const steps = getSteps(); const i = ui.player.i; const k = doneKey(steps[i], i); P().done[k] = true; save(); if (i < steps.length - 1) navStep(1); else { closePlayer(); toast('All steps done — nice build!'); refresh(); } },
  show3d: () => { const s = getSteps()[ui.player.i]; const p = P().parts.find(x => x.id === s.partId); closePlayer(); if (main.isOpen && !isDesk()) closeMain(); if (p) { ui.sel = { kind: 'part', id: p.id }; refresh({ panel: false }); focusPart(p); highlight(p, s.feat ?? -1); } const b = $('#backstep'); b.innerHTML = `${I('left', 16)} Back to step ${ui.player.i + 1}`; b.style.display = 'flex'; },
  backstep: () => { $('#backstep').style.display = 'none'; openPlayer(ui.player?.i || 0); },
  // AI
  idea: el => { if (editing()) S.aiEdit = TWEAKS[+el.dataset.i]; else S.aiDraft = IDEAS[+el.dataset.i]; save(); renderPanel(); },
  aiMode: el => { S.aiMode = el.dataset.v; save(); renderPanel(); },
  aiInc: el => { S.aiInc[el.dataset.k] = S.aiInc[el.dataset.k] ? 0 : 1; save(); renderPanel(); },
  aiPrev: () => { ui.aiPrev = !ui.aiPrev; renderPanel(); },
  aiCopy: async () => { toast(await copyText(promptNow()) ? 'Prompt copied — paste it into any AI chat' : 'Copy failed — use Preview and copy by hand'); },
  aiOpen: el => { const t = promptNow(); copyText(t); const url = el.dataset.t === 'claude' ? 'https://claude.ai/new?q=' : 'https://chatgpt.com/?q='; const full = url + encodeURIComponent(t); el.href = full.length < 14000 ? full : url.split('?')[0]; toast(full.length < 14000 ? 'Opening with your prompt' : 'Prompt copied — paste it in'); },
  aiAsk: async () => {
    if (ui.aiBusy) { ui.aiAbort?.abort(); return; }
    const ed = editing();
    if (!(ed ? S.aiEdit : S.aiDraft).trim()) return toast(ed ? 'Say what to change first' : 'Describe what you want to build first', 'err');
    const text = await runSample(promptNow() + '\n\nReply with the ```json block first, then at most 3 short sentences.', { render: () => { if (ui.tab === 'ai') renderPanel(); } });
    if (!text) return;
    ui.aiReply = text; renderPanel();
    A.aiImport({ dataset: { m: ed ? 'edit' : 'new' } });
  },
  aiImport: el => {
    const txt = (ui.aiReply || $('#aireply')?.value || '').trim(); if (!txt) return toast('Paste the AI reply first', 'err');
    if (el.dataset.m === 'edit') return reviewEdit(txt);
    try {
      const obj = extractJSON(txt);
      if (obj.kerfProject && obj.project) return importProjectFile(obj);
      const np = projectFromAI(obj, S);
      commit(() => { if (el.dataset.m === 'replace') { np.id = P().id; S.projects[S.projects.indexOf(P())] = np; } else S.projects.push(np); S.cur = np.id; });
      ui.sel = null; ui.aiReply = ''; refresh(); setTimeout(() => fit(), 50);
      toast(`Imported “${np.name}” — ${np.parts.length} parts${np.aiSteps ? `, ${np.aiSteps.length} steps` : ''}`);
      if (!isDesk()) main.setSnap('half');
    } catch (e) { toast(e.message, 'err'); }
  },
  applyEdit: () => { const sh = topSub(); const np = sh?.np; if (!np) return; commit(() => { const i = S.projects.findIndex(p => p.id === np.id); refillAll(np); S.projects[i] = np; }); ui.aiReply = ''; S.aiEdit = ''; save(); sh.close(); refresh(); const ov = overlaps().length; toast(ov ? `Applied — ${ov} overlap${ov > 1 ? 's' : ''} to fix (see Build tab)` : 'Changes applied — Undo to go back', ov ? 'err' : ''); },
  // scanning
  scanTools: () => openScan('tools'),
  scanLumber: () => openScan('lumber'),
  scanDelFile: el => { const st = topSub().scan; const f = st.files.splice(+el.dataset.i, 1)[0]; if (f?._u) URL.revokeObjectURL(f._u); topSub().rerender(); },
  scanRun: async () => { if (ui.aiBusy) { ui.aiAbort?.abort(); return; } const sh = topSub(), st = sh.scan; if (!st.files.length) return; const text = await runSample(scanPrompt(st), { images: st.files, stat: '#scanstat', render: () => sh.rerender() }); if (text) parseScan(st, text); },
  scanCopy: async () => { toast(await copyText(scanPrompt(topSub().scan)) ? 'Scan prompt copied' : 'Copy failed'); },
  scanRead: () => { const st = topSub().scan; const t = ($('#scanreply')?.value || st.reply || '').trim(); if (!t) return toast('Paste the reply first', 'err'); parseScan(st, t); },
  scanBack: () => { const sh = topSub(); sh.scan.items = null; sh.rerender(); },
  scanToggle: el => { const st = topSub().scan; const it = st.items[+el.dataset.i]; it.on = !it.on; topSub().rerender(); },
  scanAct: el => { const st = topSub().scan; st.items[+el.dataset.i].action = el.dataset.v; topSub().rerender(); },
  scanSave: () => {
    const sh = topSub(), st = sh.scan; const pick = st.items.filter(x => x.on); let flagged = 0;
    commit(() => {
      for (const it of pick) {
        if (it.unsure.length) flagged++;
        if (st.kind === 'tools') {
          const ex = it.action === 'update' && S.tools.find(x => x.id === it.target);
          if (ex) { ex.name = it.name; ex.p = { ...ex.p, ...it.p }; } else { const t = newTool(it.type); t.name = it.name; t.p = { ...t.p, ...it.p }; S.tools.push(t); }
        } else {
          const ex = it.action === 'update' && S.stock.find(x => x.id === it.target);
          if (ex) ex.qty += it.qty; else S.stock.push(newStock({ kind: it.kind, t: it.t, w: it.w, len: it.len, qty: it.qty, mat: it.mat, name: it.name }));
        }
      }
    });
    sh.close(); openTab(st.kind === 'tools' ? 'tools' : 'stock');
    toast(`Saved ${pick.length}${flagged ? ` — double-check ${flagged} flagged` : ''}`);
  },
  // projects
  pjOpen: el => { S.cur = el.dataset.id; ui.sel = null; save(); refresh(); topSub()?.rerender(); setTimeout(() => fit(), 30); },
  pjNew: () => { const p = newProject('Project ' + (S.projects.length + 1)); commit(() => { S.projects.push(p); S.cur = p.id; }); ui.sel = null; topSub()?.rerender(); refresh(); },
  pjDup: () => { const c = deep(P()); c.id = uid('j'); c.name += ' copy'; commit(() => { S.projects.push(c); S.cur = c.id; }); topSub()?.rerender(); },
  pjDel: el => { if (!armConfirm(el, 'Tap again to delete')) return; commit(() => { S.projects = S.projects.filter(p => p.id !== S.cur); S.cur = S.projects[0].id; }); ui.sel = null; topSub()?.rerender(); refresh(); },
  pjDemo: () => { const d = demoProject(); commit(() => { S.projects.push(d); S.cur = d.id; }); topSub()?.rerender(); refresh(); fit(); },
  pjImport: () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json,text/plain'; inp.onchange = async () => { const f = inp.files[0]; if (!f) return; try { const obj = JSON.parse(await f.text()); if (obj.kerfProject) importProjectFile(obj); else { const np = projectFromAI(obj, S); commit(() => { S.projects.push(np); S.cur = np.id; }); refresh(); fit(); toast('Imported'); } topSub()?.rerender(); } catch (e) { toast('Not a valid project file', 'err'); } }; inp.click(); },
  resetAll: el => { if (!armConfirm(el, 'Tap again — erases everything')) return; pushUndo(); S = defaultState(); const d = demoProject(); S.projects = [d]; S.cur = d.id; save(); topSub()?.close(); refresh(); fit(); },
};
function refill(p, i) { const tag = p.id + ':' + i; if (!P().objects.some(o => o.slotOf === tag)) return; fillSlots(P(), p, i, 'keep'); }
function refillAll(pr) { const tags = [...new Set(pr.objects.filter(o => o.slotOf).map(o => o.slotOf))]; for (const tag of tags) { const [pid, fi] = tag.split(':'); const p = pr.parts.find(x => x.id === pid); const f = p?.features[+fi]; if (f && f.type === 'slot' && f.face === 'top') fillSlots(pr, p, +fi, 'keep'); else pr.objects = pr.objects.filter(o => o.slotOf !== tag); } }
async function runSample(prompt, opts = {}) {
  if (!ui.sample) return null;
  ui.aiBusy = true; ui.aiAbort = new AbortController(); opts.render?.();
  const o = { modelTier: 'complex', signal: ui.aiAbort.signal, cache: false, onText: ({ text }) => { ui.aiStream = text; const el = $(opts.stat || '#aistat'); if (el) el.textContent = `Writing… ${(text.length / 1000).toFixed(1)}k characters`; } };
  if (opts.images?.length) o.images = opts.images;
  try { const res = await ui.sample(prompt, o); return res.text; }
  catch (e) {
    const c = e?.code;
    if (c === 'cancelled') toast('Stopped');
    else if (c === 'not_granted' || c === 'sampling_disabled' || c === 'not_declared' || c === 'capability_disabled') { ui.sample = null; toast('Claude isn\'t available here — use Copy prompt instead', 'err'); }
    else if (c === 'images_unavailable') { ui.imgOk = false; toast('Photos can\'t be sent from here — use the copy steps below', 'err'); }
    else if (c === 'image_rejected') toast('A photo couldn\'t be read — try JPEG or PNG, or fewer photos', 'err');
    else if (c === 'rate_limited') toast(e.reason === 'usage_limit' ? 'You\'ve hit your Claude usage limit for now' : 'Too many requests — wait a minute and try again', 'err');
    else if (c === 'refused') toast('Claude declined that one — try rewording', 'err');
    else toast('Claude couldn\'t finish — try again', 'err');
    return null;
  } finally { ui.aiBusy = false; ui.aiStream = ''; opts.render?.(); }
}
function reviewEdit(txt) {
  let np; try { np = projectFromAI(extractJSON(txt), S, P()); } catch (e) { toast(e.message, 'err'); return; }
  const diff = diffProjects(P(), np, v => fmt(v)); const said = np._changes || []; delete np._changes;
  const sh = openSub('Review changes', `${said.length ? `<div class="sech"><h3>The AI says it</h3></div><ul class="chg">${said.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
   <div class="sech"><h3>What actually changes</h3></div>${diff.length ? `<ul class="chg">${diff.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : '<div class="warn">The reply doesn\'t change anything in the design.</div>'}
   <p class="hint">Your keys stay in their slots and your checked-off steps are kept. You can Undo after applying.</p>
   <div class="g2"><button class="btn" data-act="closeSub">Cancel</button><button class="btn pri" data-act="applyEdit" ${diff.length ? '' : 'disabled style="opacity:.4"'}>${I('check', 17)} Apply</button></div>`);
  sh.np = np;
}
/* ---------- photo scanning ---------- */
function openScan(kind) {
  const st = { kind, files: [], items: null, note: '', reply: '' };
  const sh = openSub(kind === 'tools' ? 'Scan my tools' : 'Scan my lumber', '');
  sh.scan = st; sh.rerender = () => sh.render(() => scanView(st)); sh.rerender();
  sh.body.addEventListener('change', e => { if (e.target.id === 'scanfiles') { st.files = [...st.files, ...e.target.files].slice(0, ui.imgMax || 10); sh.rerender(); } });
  sh.body.addEventListener('input', e => { if (e.target.id === 'scannote') st.note = e.target.value; if (e.target.id === 'scanreply') st.reply = e.target.value; });
}
const scanPrompt = st => st.kind === 'tools' ? toolScanPrompt(st.note) : lumberScanPrompt(st.note);
function scanView(st) {
  const T = st.kind === 'tools';
  if (st.items) {
    const rows = st.items.map((it, i) => {
      const sum = T ? (TOOLS[it.type].p.filter(x => x[2] !== 'bool').slice(0, 3).map(([k, l, kind]) => kind === 'len' ? `${l.toLowerCase().replace(/ \(.*\)/, '')} ${fmt(it.p[k])}` : kind === 'num' ? `${l.toLowerCase()} ${it.p[k]}` : String(it.p[k]).slice(0, 24)).join(' · ')) : `${MATERIALS[it.mat]?.n || it.mat} · ${it.qty} piece${it.qty > 1 ? 's' : ''}`;
      const title = T ? it.name : `${it.name ? it.name + ' · ' : ''}${stockLabel(it)}`;
      const tgt = it.target ? (T ? S.tools.find(x => x.id === it.target)?.name : stockLabel(S.stock.find(x => x.id === it.target) || it)) : '';
      return `<div class="card"><div class="row"><button class="chk2 ${it.on ? 'on' : ''}" data-act="scanToggle" data-i="${i}">${it.on ? I('check', 16, 3) : ''}</button><div class="grow"><b style="white-space:normal">${esc(title)}</b><small style="white-space:normal">${esc(sum)}</small>${it.unsure.length ? `<small class="red" style="white-space:normal">Check: ${esc(it.unsure.join(', '))}</small>` : ''}${it.note ? `<small style="white-space:normal">${esc(it.note)}</small>` : ''}</div></div>
        ${it.target ? `<div style="padding:0 12px 10px"><div class="seg"><button class="${it.action === 'update' ? 'on' : ''}" data-act="scanAct" data-i="${i}" data-v="update">${T ? 'Update' : 'Add to'} “${esc(String(tgt).slice(0, 22))}”</button><button class="${it.action === 'add' ? 'on' : ''}" data-act="scanAct" data-i="${i}" data-v="add">Add new</button></div></div>` : ''}</div>`;
    }).join('');
    const n = st.items.filter(x => x.on).length;
    return `<p class="hint" style="margin-top:0">Here's what was found. Untick anything wrong — you can fine-tune every value after saving.</p>${rows || '<div class="empty">Nothing recognized. Try clearer photos of labels.</div>'}
      <div class="g2" style="margin-top:8px"><button class="btn" data-act="scanBack">Back</button><button class="btn pri" data-act="scanSave" ${n ? '' : 'disabled style="opacity:.4"'}>Save ${n}</button></div>`;
  }
  const tips = T ? 'Best results: one photo per tool showing its <b>label or spec plate</b> (model number, blade size, max depth). Lay bit sets out flat so the sizes are readable.' : 'Best results: photograph board ends (the stamps) and lay a tape measure along the pile so lengths can be read.';
  let h = `<p class="hint" style="margin-top:0">${tips}</p>`;
  if (ui.sample && ui.imgOk) {
    h += `<div class="thumbs">${st.files.map((f, i) => { f._u = f._u || URL.createObjectURL(f); return `<div><img src="${f._u}" alt=""><button data-act="scanDelFile" data-i="${i}">${I('close', 13, 2.6)}</button></div>`; }).join('')}</div>
      <label class="btn wide" style="cursor:pointer">${I('camera', 18)} ${st.files.length ? 'Add more photos' : 'Take or choose photos'}<input type="file" id="scanfiles" accept="${esc((ui.imgTypes || ['image/*']).join(','))}" multiple hidden></label>
      <input class="tin" id="scannote" placeholder="Anything to add? e.g. “router is a Bosch 1617”" value="${esc(st.note)}">
      <button class="btn pri wide" data-act="scanRun" ${st.files.length || ui.aiBusy ? '' : 'disabled style="opacity:.4"'}>${ui.aiBusy ? `${I('close', 17)} Stop` : `${I('wand', 18)} Identify with Claude`}</button>
      ${ui.aiBusy ? `<div class="okb" id="scanstat">Claude is looking at your photos… (up to a minute)</div>` : ''}
      <div class="or">or use another AI app</div>`;
  }
  h += `<ol class="steps3"><li><button class="btn sm" data-act="scanCopy">${I('copy', 15)} Copy the scan prompt</button></li><li>Open the Claude or ChatGPT app, attach your photos, paste the prompt and send.</li><li>Paste the whole reply here:</li></ol>
    <textarea class="ta" id="scanreply" style="min-height:90px;font-size:13px" placeholder="Paste the reply…">${esc(st.reply)}</textarea>
    <button class="btn wide" data-act="scanRead">Read reply</button>`;
  return h;
}
function parseScan(st, text) {
  let list; try { const obj = extractJSON(text); list = st.kind === 'tools' ? toolsFromAI(obj) : lumberFromAI(obj); } catch (e) { toast(e.message, 'err'); return; }
  if (!list.length) { toast('No ' + st.kind + ' found in that reply', 'err'); return; }
  st.items = list.map(it => {
    const tgt = st.kind === 'tools' ? S.tools.find(x => x.type === it.type) : S.stock.find(x => x.kind === it.kind && Math.abs(x.t - it.t) < .03 && Math.abs(x.w - it.w) < .03 && Math.abs(x.len - it.len) < .5);
    return { ...it, on: !it.unsure.includes('owned?'), target: tgt?.id || null, action: tgt ? 'update' : 'add' };
  });
  topSub()?.rerender();
}
function importProjectFile(obj) {
  const pr = obj.project; pr.id = uid('j');
  commit(() => {
    for (const s of obj.stock || []) if (!S.stock.some(x => x.id === s.id)) S.stock.push(s);
    for (const t of obj.tools || []) if (!S.tools.some(x => x.id === t.id)) S.tools.push(t);
    S.projects.push(pr); S.cur = pr.id;
  });
  refresh(); fit(); toast(`Opened “${pr.name}”`);
}

/* ================= events ================= */
function bindEvents() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act; if (A[a]) { if (el.tagName !== 'A') e.preventDefault(); if (a !== 'play' || !e.target.closest('[data-act="doneT"]')) A[a](el, e); }
    if (a === 'doneT') e.stopPropagation();
  });
  document.addEventListener('change', e => {
    const el = e.target; const path = el.dataset?.path; if (!path) return;
    if (path.startsWith('ui:fill:')) { const [, , pid, i] = path.split(':'); ui.fill = ui.fill || {}; ui.fill[pid + i] = el.value; return; }
    if (path.startsWith('stockprof:')) { const id = path.split(':')[1]; const s = S.stock.find(x => x.id === id); const v = el.value; commit(() => { if (v.startsWith('n:')) { const n = NOMINAL.find(q => q[0] === v.slice(2)); Object.assign(s, { kind: 'board', t: n[1], w: n[2] }); if (s.len > 240) s.len = 96; } else if (v.startsWith('sh:')) { const x = SHEETS[+v.slice(3)]; Object.assign(s, { kind: 'sheet', t: x[1], w: 48, len: 96, mat: x[2], name: x[0] }); } else s.kind = 'board'; }); return; }
    const v = readInput(el); if (v == null) { toast('Couldn\'t read that number', 'err'); renderPanel(); return; }
    const [o, key] = target(path); if (o && JSON.stringify(o[key]) === JSON.stringify(v)) return;
    commit(() => applyPath(path, v), { panel: true });
    if (path.startsWith('feat:')) { const [, pid, i] = path.split(':'); const p = P().parts.find(x => x.id === pid); if (p && p.features[+i]?.type === 'slot' && /:(at|width|off|span|depth|count|spacing|rep|face)$/.test(path)) { refill(p, +i); save(); refresh(); } }
    if (path === 'proj::name') topSub()?.rerender?.();
  });
  document.addEventListener('keydown', e => {
    if (e.target.matches('input,textarea')) { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') A.del();
    else if (e.key === 'Escape') { if (ui.player?.open) closePlayer(); else if (topSub()) topSub().close(); else { ui.sel = null; refresh(); } }
    else if (e.key.toLowerCase() === 'r') A.turn();
    else if (e.key.toLowerCase() === 'f') fit();
    else if (ui.player?.open && e.key === 'ArrowRight') navStep(1); else if (ui.player?.open && e.key === 'ArrowLeft') navStep(-1);
  });
  // steppers with press-and-hold
  const stepOnce = btn => {
    const path = btn.dataset.step, k = btn.dataset.k, d = +btn.dataset.d; const [o, key, kind, id] = target(path); if (!o) return;
    let v = +o[key] || 0;
    if (k === 'len') { const inc = units.mode === 'mm' ? 1 / 25.4 : 1 / 16; v = Math.round((v + d * inc) / inc) * inc; }
    else { const inc = +btn.dataset.inc || 1; v = Math.round((v + d * inc) * 1000) / 1000; if (btn.dataset.min != null) v = Math.max(+btn.dataset.min, v); if (btn.dataset.max != null) v = Math.min(+btn.dataset.max, v); }
    o[key] = v; afterSet(kind, id, key, o);
    const inp = btn.parentElement.querySelector('input'); if (inp) inp.value = k === 'len' ? fmtIn(o[key], 32) : +(+o[key]).toFixed(2);
    if (kind === 'feat') { const p = P().parts.find(x => x.id === id); if (p && p.features[+path.split(':')[2]]?.type === 'slot') refill(p, +path.split(':')[2]); }
    sync(P(), ui);
  };
  let hold = null;
  const stopHold = () => { if (!hold) return; clearTimeout(hold.t); hold = null; save(); refresh(); };
  document.addEventListener('pointerdown', e => {
    const btn = e.target.closest('[data-step]'); if (!btn) return; e.preventDefault();
    if (hold) stopHold();
    if (document.activeElement?.matches?.('input,select')) document.activeElement.blur();
    const b2 = document.querySelector(`[data-step="${btn.dataset.step}"][data-d="${btn.dataset.d}"]`) || btn; // blur may re-render the panel
    pushUndo(); stepOnce(b2);
    try { b2.setPointerCapture(e.pointerId); } catch (err) { }
    hold = { id: e.pointerId, start: performance.now(), n: 0 };
    const rep = () => { if (!hold) return; if (!b2.isConnected || performance.now() - hold.start > 5000 || ++hold.n > 60) return stopHold(); stepOnce(b2); hold.t = setTimeout(rep, 80); };
    hold.t = setTimeout(rep, 450);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'touchend', 'touchcancel', 'mouseup', 'contextmenu', 'dragstart']) document.addEventListener(ev, e => { if (hold && (ev === 'contextmenu' || ev === 'dragstart')) e.preventDefault(); stopHold(); }, true);
  document.addEventListener('pointerout', e => { if (hold && e.target.closest?.('[data-step]') && !e.target.contains(e.relatedTarget)) stopHold(); }, true);
  addEventListener('blur', stopHold); document.addEventListener('visibilitychange', stopHold);
  addEventListener('resize', () => { document.body.classList.toggle('panel', isDesk() && main.isOpen); updateInset(); renderSel(); });
}

/* ================= init ================= */
function init() {
  S = load();
  if (!S) { S = defaultState(); const d = demoProject(); S.projects = [d]; S.cur = d.id; save(); }
  S.aiInc = S.aiInc || { stock: 1, tools: 1, design: 1, objects: 1 }; S.aiEdit = S.aiEdit || ''; S.aiMode = S.aiMode || 'new'; if (S.expObj == null) S.expObj = false; if (S.gravity == null) S.gravity = true;
  units.mode = S.units;
  main = new Sheet($('#sheet'), { onClose: () => { document.body.classList.remove('panel'); renderTabs(); renderSel(); } });
  $('#sheet [data-act="closeSheet"]').innerHTML = I('close');
  initScene($('#stage'), {
    getSel: () => ui.sel, snap: () => S.snap, gravity: () => S.gravity,
    select: s => { ui.sel = s; clearHighlight(); refresh(); },
    moved: (kind, id, pos) => { const it = (kind === 'part' ? P().parts : P().objects).find(x => x.id === id); if (!it) return; commit(() => { it.pos = pos.map(v => Math.round(v * 10000) / 10000); if (kind === 'obj') delete it.slotOf; }); },
    dragging: () => { },
    measured: () => { },
  });
  renderTabs(); renderRail(); bindEvents(); refresh();
  try { if (typeof claude !== 'undefined' && claude.use) { claude.use('sample').then(async sm => { ui.sample = sm; if (sm) { try { const lim = await sm.limits(); ui.imgOk = !!lim?.images; ui.imgMax = lim?.images?.maxCount || 10; ui.imgTypes = lim?.images?.mediaTypes; } catch (e) { ui.imgOk = false; } } if (main.isOpen) renderPanel(); topSub()?.rerender?.(); }).catch(() => { }); claude.use('downloads').then(d => { ui.dl = d; }).catch(() => { }); } } catch (e) { }
  setTimeout(() => fit(null, new (G.cam.position.constructor)(1, .85, 1.25)), 60);
}
init();
