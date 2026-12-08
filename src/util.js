export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const uid = (p = 'i') => p + Math.random().toString(36).slice(2, 8);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const deep = o => JSON.parse(JSON.stringify(o));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const units = { mode: 'in' };

export function frac(v, den = 16) {
  if (v == null || isNaN(v)) return '0';
  const neg = v < 0; v = Math.abs(v);
  let w = Math.floor(v + 1e-9); let n = Math.round((v - w) * den);
  if (n >= den) { w++; n = 0; }
  let d = den; while (n && n % 2 === 0 && d > 1) { n /= 2; d /= 2; }
  const fr = n ? `${n}/${d}` : '';
  const s = w && fr ? `${w} ${fr}` : w ? `${w}` : (fr || '0');
  return (neg && s !== '0' ? '-' : '') + s;
}
const r1 = v => +v.toFixed(1);
export function fmt(v, den = 16) {
  if (v == null || isNaN(v)) return '—';
  if (units.mode === 'mm') { const mm = v * 25.4; return (Math.abs(mm) < 100 ? r1(mm) : Math.round(mm)) + ' mm'; }
  return frac(v, den) + '"';
}
export function fmtIn(v, den = 16) { // value for inputs (no unit)
  if (units.mode === 'mm') { const mm = v * 25.4; return String(Math.abs(mm) < 100 ? r1(mm) : Math.round(mm * 10) / 10); }
  return frac(v, den);
}
export function fmtLen(v) { // long lengths with feet
  if (units.mode === 'mm') return fmt(v);
  if (v >= 24 && Math.abs(v / 12 - Math.round(v / 12)) < 1e-6) return `${Math.round(v / 12)}'`;
  if (v >= 24) { const f = Math.floor(v / 12); return `${f}' ${frac(v - f * 12)}"`; }
  return fmt(v);
}
export function parseLen(s) {
  if (typeof s === 'number') return s;
  s = String(s ?? '').trim().toLowerCase().replace(/″/g, '"').replace(/′/g, "'");
  if (!s) return NaN;
  let m;
  if ((m = s.match(/^(-?[\d.]+)\s*mm$/))) return +m[1] / 25.4;
  if ((m = s.match(/^(-?[\d.]+)\s*cm$/))) return +m[1] / 2.54;
  if ((m = s.match(/^(-?[\d.]+)\s*m$/))) return +m[1] / 0.0254;
  let total = 0, hadFt = false;
  const ft = s.match(/^(-?[\d.]+)\s*(?:'|ft|feet|foot)\s*(.*)$/);
  if (ft) { total = +ft[1] * 12; s = ft[2].trim(); hadFt = true; if (!s) return total; }
  s = s.replace(/("|in|inch|inches)$/, '').trim().replace(/(\d)-(\d)/, '$1 $2');
  if ((m = s.match(/^(-?\d+)\s+(\d+)\/(\d+)$/))) return total + (+m[1]) + m[2] / m[3] * (m[1].startsWith('-') ? -1 : 1);
  if ((m = s.match(/^(-?\d+)\/(\d+)$/))) return total + m[1] / m[2];
  const n = parseFloat(s); if (isNaN(n)) return NaN;
  return total + (units.mode === 'mm' && !hadFt && !/["]|in/.test(s) ? n / 25.4 : n);
}
export function parseList(str) { return String(str || '').split(/[,;]+/).map(x => parseLen(units.mode === 'mm' ? x + '"' : x.trim())).filter(x => x > 0 && !isNaN(x)); }
export function parseInches(str) { const keep = units.mode; units.mode = 'in'; const v = parseLen(str); units.mode = keep; return v; }
export function parseInchList(str) { return String(str || '').split(/[,;]+/).map(x => parseInches(x.trim())).filter(x => x > 0); }

export function seeded(seed) { let a = (seed >>> 0) || 1; return () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return (a % 100000) / 100000; }; }
export function hash(str) { let h = 2166136261; str = String(str); for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

let toastT;
export function toast(msg, kind = '') {
  let el = $('#toast'); if (!el) return;
  el.textContent = msg; el.className = 'show ' + kind;
  clearTimeout(toastT); toastT = setTimeout(() => el.className = '', 2200);
}
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { } ta.remove(); return ok;
  }
}
export function download(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
