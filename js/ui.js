// Small screen helpers: safe HTML, sheets, forms, toasts and photo handling.
import { fmtDate, fmtTime, parseDate, parseTime, uid } from './plan.js';
import * as db from './db.js';

export const $ = (q, r = document) => r.querySelector(q);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const icon = (n, c = '') => `<svg class="i ${c}" aria-hidden="true"><use href="#${n}"/></svg>`;
/** Only real web links become links. */
export const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';

/* ---------- toasts ---------- */
let tt;
export function toast(msg, undo) {
  const t = $('#toast'); clearTimeout(tt);
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
  if (undo) $('button', t).onclick = () => { t.hidePopover(); undo(); };
  if (t.matches(':popover-open')) t.hidePopover();
  t.showPopover(); tt = setTimeout(() => t.matches(':popover-open') && t.hidePopover(), undo ? 8000 : 4000);
}

/* ---------- sheets: native dialogs, so Esc closes the top one ---------- */
export function sheet(render, { cls = '', label = '' } = {}) {
  const d = document.createElement('dialog');
  d.className = 'sheet ' + cls; if (label) d.setAttribute('aria-label', label);
  d.refresh = () => { const y = d.scrollTop; d.innerHTML = `<button class="close" type="button" data-act="close" aria-label="Close">${icon('x')}</button>` + render(); hydrate(d); d.scrollTop = y; };
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => { d.remove(); d.onclosed?.(); });
  document.body.append(d); d.refresh(); d.showModal(); d.scrollTop = 0;
  return d;
}
export const refreshSheets = () => document.querySelectorAll('dialog.sheet').forEach(d => !d.classList.contains('form') && d.refresh());
export function ask(title, text, yes, danger) {
  return new Promise(ok => {
    let v = false;
    const d = sheet(() => `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row end"><button class="btn quiet" data-act="close" type="button">Cancel</button><button class="btn ${danger ? 'danger' : 'dark'}" type="button" id="yes">${esc(yes)}</button></div>`, { cls: 'form small', label: title });
    $('#yes', d).onclick = () => { v = true; d.close(); }; d.onclosed = () => ok(v);
  });
}

/* ---------- forms ---------- */
/** fields: {k,label,type,opts,req,half,hint,ph}; type 'dt' gives DD/MM/YYYY + HH:MM and returns one value. */
export function form(title, fields, val, save, { submit = 'Save', intro = '' } = {}) {
  const f1 = f => {
    const id = 'f-' + f.k, v = val[f.k] ?? f.def ?? '', hint = f.hint ? `<small>${esc(f.hint)}</small>` : '', L = `<label for="${id}">${esc(f.label)}</label>`;
    let h;
    if (f.type === 'select') h = L + `<select id="${id}" name="${f.k}">${f.opts.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(v) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
    else if (f.type === 'textarea') h = L + `<textarea id="${id}" name="${f.k}" rows="3">${esc(v)}</textarea>`;
    else if (f.type === 'check') return `<div class="f"><label class="check"><input type="checkbox" name="${f.k}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>${hint}</div>`;
    else if (f.type === 'files') h = L + `<label class="drop" data-drop><input id="${id}" type="file" name="${f.k}" accept="image/*" ${f.one ? '' : 'multiple'}><span>${icon('camera')} ${f.one ? 'Choose a photo' : 'Choose photos'}</span></label>`;
    else if (f.type === 'dt') h = L + `<div class="dt"><input id="${id}" name="${f.k}__d" inputmode="numeric" placeholder="DD/MM/YYYY" value="${esc(fmtDate(v))}" autocomplete="off"><input name="${f.k}__t" aria-label="${esc(f.label)} time" inputmode="numeric" placeholder="HH:MM" value="${esc(fmtTime(v))}" autocomplete="off"></div>`;
    else if (f.type === 'date') h = L + `<input id="${id}" name="${f.k}" inputmode="numeric" placeholder="DD/MM/YYYY" value="${esc(fmtDate(v))}" autocomplete="off">`;
    else h = L + `<input id="${id}" name="${f.k}" type="${f.type || 'text'}" value="${esc(v)}" placeholder="${esc(f.ph || (f.type === 'hm' ? 'HH:MM' : ''))}" ${f.list ? `list="${id}-l"` : ''} ${f.type === 'number' ? 'step="any" min="0" inputmode="decimal"' : ''} autocomplete="off">${f.list ? `<datalist id="${id}-l">${f.list.map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
    return `<div class="f ${f.half ? 'half' : ''}" data-k="${f.k}">${h}${hint}<em class="err" role="alert"></em></div>`;
  };
  const d = sheet(() => `<form novalidate><h2>${esc(title)}</h2>${intro ? `<p>${esc(intro)}</p>` : ''}<div class="fields">${fields.map(f => f.head ? `<h3>${esc(f.head)}</h3>` : f1(f)).join('')}</div><div class="row end"><button class="btn quiet" type="button" data-act="close">Cancel</button><button class="btn dark" type="submit">${esc(submit)}</button></div></form>`, { cls: 'form', label: title });
  // slashes and colons appear by themselves while typing
  d.addEventListener('input', e => {
    const i = e.target; if (e.inputType?.startsWith('delete')) return;
    if (i.placeholder === 'DD/MM/YYYY') { const n = i.value.replace(/\D/g, '').slice(0, 8); if (!/[^\d\/]/.test(i.value)) i.value = n.replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2}\/\d{2})(\d)/, '$1/$2'); }
    if (i.placeholder === 'HH:MM' && /^\d{3,4}$/.test(i.value)) i.value = i.value.replace(/^(\d{2})(\d+)$/, '$1:$2');
  });
  d.addEventListener('change', e => { if (e.target.type === 'file') $('span', e.target.parentNode).textContent = e.target.files.length ? `${e.target.files.length} selected` : 'Choose photos'; });
  $('form', d).onsubmit = async e => {
    e.preventDefault(); const F = e.target.elements, out = {}; let bad;
    const err = (k, m) => { const w = $(`[data-k="${k}"]`, d); $('.err', w).textContent = m; bad ||= $('input,select,textarea', w); };
    d.querySelectorAll('.err').forEach(x => x.textContent = '');
    for (const f of fields) {
      if (f.head) continue;
      if (f.type === 'check') { out[f.k] = F[f.k].checked; continue; }
      if (f.type === 'files') { out[f.k] = [...F[f.k].files]; continue; }
      if (f.type === 'dt') {
        const a = F[f.k + '__d'].value.trim(), b = F[f.k + '__t'].value.trim(), x = a && parseDate(a), y = b && parseTime(b);
        if (a && !x) err(f.k, 'Use a real date, like 27/12/2026'); else if (b && !y) err(f.k, 'Use 24-hour time, like 20:20'); else if (b && !a) err(f.k, 'Add the date too'); else if (f.req && !(a && b)) err(f.k, 'Add the date and time');
        out[f.k] = x ? (y ? `${x}T${y}` : x) : null; continue;
      }
      let v = F[f.k].value.trim();
      if (f.req && !v) err(f.k, 'This is needed');
      if (f.type === 'date' && v) { const x = parseDate(v); if (!x) err(f.k, 'Use a real date, like 27/12/2026'); v = x; }
      if (f.type === 'hm' && v) { const x = parseTime(v); if (!x) err(f.k, 'Use 24-hour time, like 20:20'); v = x; }
      if (f.type === 'number') { if (v && !(+v >= 0)) err(f.k, 'Use a number'); v = v === '' ? null : +v; }
      if (f.type === 'url' && v && !safeUrl(v)) err(f.k, 'Start with https://');
      out[f.k] = v;
    }
    if (bad) { bad.focus(); return; }
    const b = $('[type=submit]', d); b.disabled = true;
    try { const m = await save(out); if (typeof m === 'string') { b.disabled = false; toast(m); } else d.close(); }
    catch (x) { b.disabled = false; toast(problem(x)); }
  };
  return d;
}
export const problem = x => x?.name === 'QuotaExceededError' ? 'This phone is out of space, so nothing was saved. Free some space and try again.' : x?.message || 'That did not work, and nothing was changed.';

/* ---------- photos ---------- */
const urls = new Map();
export async function photoUrl(id, full) {
  const k = id + (full ? ':f' : ''); if (urls.has(k)) return urls.get(k);
  const f = await db.file(id); if (!f) return null;
  const u = URL.createObjectURL(full || !f.thumb ? f.blob : f.thumb); urls.set(k, u); return u;
}
export function dropUrls(ids) { for (const id of ids) for (const k of [id, id + ':f']) if (urls.has(k)) { URL.revokeObjectURL(urls.get(k)); urls.delete(k); } }
export const hydrate = r => r.querySelectorAll('img[data-ph]:not([src])').forEach(async i => { const u = await photoUrl(i.dataset.ph, i.dataset.full != null); if (u) i.src = u; else i.remove(); });

/** Date the photo was taken, from the camera's own EXIF data. */
export async function takenAt(file) {
  try {
    const v = new DataView(await file.slice(0, 131072).arrayBuffer());
    if (v.getUint16(0) === 0xFFD8) for (let o = 2; o < v.byteLength - 12;) {
      const m = v.getUint16(o), n = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
        const b = o + 10, le = v.getUint16(b) === 0x4949, u16 = p => v.getUint16(b + p, le), u32 = p => v.getUint32(b + p, le);
        const find = (ifd, tag) => { for (let i = 0, c = u16(ifd); i < c; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12; };
        const sub = find(u32(4), 0x8769), e = sub && find(u32(sub + 8), 0x9003);
        if (e) { let s = ''; for (let i = 0, p = u32(e + 8); i < 19; i++) s += String.fromCharCode(v.getUint8(b + p + i)); if (/^\d{4}:\d\d:\d\d \d\d:\d\d/.test(s) && s[0] !== '0') return s.slice(0, 10).replace(/:/g, '-') + 'T' + s.slice(11, 16); }
        break;
      }
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) break; o += 2 + n;
    }
  } catch { /* no readable camera data */ }
  const d = new Date(file.lastModified || Date.now()); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export async function shrink(file) {
  const u = URL.createObjectURL(file), im = new Image(); im.src = u;
  try { await im.decode(); } catch { throw new Error(`“${file.name}” could not be read as a photo.`); } finally { URL.revokeObjectURL(u); }
  const to = (max, q) => new Promise((ok, no) => { const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); c.toBlob(b => b ? ok(b) : no(new Error('The photo could not be saved.')), 'image/jpeg', q); });
  return { id: uid(), blob: await to(2048, .85), thumb: await to(560, .75) };
}
