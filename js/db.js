// Everything lives in this phone's IndexedDB. There is no server.
export const STORES = ['trips', 'cities', 'hubs', 'segments', 'places', 'steps', 'hops', 'people', 'links', 'photos', 'items', 'checks'];
let db;
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const finish = t => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error('Storage was interrupted')); });

export function open(name = 'medora') {
  const r = indexedDB.open(name, 2);
  r.onupgradeneeded = () => { for (const s of [...STORES, 'files']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
  return done(r).then(d => { db = d; d.onversionchange = () => d.close(); return d; });
}
export async function loadAll() {
  const t = db.transaction(STORES), out = {};
  await Promise.all(STORES.map(async s => { out[s] = await done(t.objectStore(s).getAll()); }));
  return out;
}
/** All-or-nothing write: { put:{store:[..]}, del:{store:[ids]} } */
export function write({ put = {}, del = {} }) {
  const names = [...new Set([...Object.keys(put), ...Object.keys(del)])];
  if (!names.length) return Promise.resolve();
  const t = db.transaction(names, 'readwrite');
  for (const s in del) for (const id of del[s]) t.objectStore(s).delete(id);
  for (const s in put) for (const v of put[s]) t.objectStore(s).put(v);
  return finish(t);
}
export const file = id => done(db.transaction('files').objectStore('files').get(id));

/* ---------- backup: MEDORA1 + index length + JSON index + the photos themselves ---------- */
const MAGIC = 'MEDORA1\n';
export async function pack(data, kind, ids) {
  const parts = [], files = []; let off = 0;
  for (const id of ids) {
    const f = await file(id); if (!f) continue;
    const e = { id, type: f.blob.type, at: off, size: f.blob.size }; parts.push(f.blob); off += f.blob.size;
    if (f.thumb) { e.tat = off; e.tsize = f.thumb.size; parts.push(f.thumb); off += f.thumb.size; }
    files.push(e);
  }
  const index = new TextEncoder().encode(JSON.stringify({ kind, made_at: new Date().toISOString(), data, files }));
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, index.length);
  return new Blob([MAGIC, len, index, ...parts], { type: 'application/octet-stream' });
}
export async function unpack(blob) {
  const bad = new Error('This is not a Medora file, or it is incomplete.');
  if (blob.size < 12 || await blob.slice(0, 8).text() !== MAGIC) throw bad;
  const n = new DataView(await blob.slice(8, 12).arrayBuffer()).getUint32(0), base = 12 + n;
  let index; try { index = JSON.parse(await blob.slice(12, base).text()); } catch { throw bad; }
  if (!index.data || !Array.isArray(index.files)) throw bad;
  for (const f of index.files) if (base + Math.max(f.at + f.size, (f.tat || 0) + (f.tsize || 0)) > blob.size) throw bad;
  index.read = async f => ({
    id: f.id,
    blob: new Blob([await blob.slice(base + f.at, base + f.at + f.size).arrayBuffer()], { type: f.type }),
    thumb: f.tsize ? new Blob([await blob.slice(base + f.tat, base + f.tat + f.tsize).arrayBuffer()], { type: 'image/jpeg' }) : null
  });
  return index;
}
