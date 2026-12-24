import * as db from './db.js';
import { uid, toMin, fromMin, dayOf, fmtDate, fmtTime, fmtMins, duration, nowIn, hop, planCity, buildTransport, position, BUFFER, sun } from './plan.js';
import { $, esc, icon, safeUrl, toast, sheet, refreshSheets, ask, form, problem, dropUrls, hydrate, photoUrl, takenAt, shrink } from './ui.js';
import { AIRPORTS } from './airports.js';

/* ================= state ================= */
let S = {}, tripId = null, editing = false, waitingSW = null;
const TYPE_STORE = { hub: 'hubs', segment: 'segments', place: 'places', city: 'cities', person: 'people', item: 'items' };
const by = (store, id) => S[store].find(x => x.id === id);
const get = (type, id) => by(TYPE_STORE[type], id);
const mine = store => S[store].filter(x => x.trip_id === tripId);
const trip = () => by('trips', tripId);
const steps = () => mine('steps').sort((a, b) => a.order_index - b.order_index);
const ent = s => s && s.entity_type ? get(s.entity_type, s.entity_id) : null;
const cities = () => mine('cities').sort((a, b) => a.order_index - b.order_index);
const pic = (id, alt = '', full) => `<img data-ph="${esc(id)}" ${full ? 'data-full' : ''} alt="${esc(alt)}">`;

/** Save records to the phone first, then to memory, then redraw. */
async function save(put = {}, del = {}) {
  await db.write({ put, del });
  for (const s in del) if (S[s]) { const k = new Set(del[s]); S[s] = S[s].filter(x => !k.has(x.id)); }
  for (const s in put) if (S[s]) for (const v of put[s]) { const i = S[s].findIndex(x => x.id === v.id); if (i < 0) S[s].push(v); else S[s][i] = v; }
  draw();
}
const attempt = fn => async (...a) => { try { return await fn(...a); } catch (x) { console.error(x); toast(problem(x)); } };
/** Remembers steps and places so one tap can take back an accidental press. */
function snapshot() {
  const s = structuredClone(mine('steps')), p = structuredClone(mine('places')), c = structuredClone(mine('cities'));
  return attempt(() => save({ steps: s, places: p, cities: c }, { steps: mine('steps').filter(x => !s.some(y => y.id === x.id)).map(x => x.id) }));
}

/* ================= words, icons, maps ================= */
const MODE = { walk: ['Walk', 'footprints'], metro: ['Metro', 'train-front'], tram: ['Tram', 'tram-front'], bus: ['Bus', 'bus'], train: ['Train', 'train-front'], car: ['Car', 'car'], taxi: ['Taxi', 'car-taxi-front'], transfer: ['Private transfer', 'car'], transit: ['Public transport', 'bus'], flight: ['Flight', 'plane'], custom: ['Custom', 'navigation'] };
const KIND = { origin: ['Start', 'house'], airport: ['Airport', 'plane-takeoff'], bus_station: ['Bus station', 'bus'], train_station: ['Train station', 'train-front'], meeting_point: ['Meeting point', 'map-pin'], hostel: ['Hostel', 'bed-double'], hotel: ['Hotel', 'bed-double'], restaurant: ['Restaurant', 'utensils'], viewpoint: ['Viewpoint', 'mountain'], event: ['Event', 'calendar-heart'], custom: ['Stop', 'map-pin'], place: ['Place', 'landmark'] };
const STATUS = { saved: 'Saved', found: 'Found', visited: 'Visited', skipped: 'Skipped', closed: 'Closed' };
const PRIO = { must: 'Must see', should: 'Should see', optional: 'Optional' };
const placeKind = p => /viewpoint/i.test(p.category) ? 'viewpoint' : /restaurant|café|cafe|food/i.test(p.category) ? 'restaurant' : /event|christmas market/i.test(p.category) ? 'event' : 'place';
const kindOf = (type, e) => type === 'segment' ? MODE[e.mode] || MODE.custom : type === 'hub' ? KIND[e.hub_type] || KIND.custom : type === 'city' ? ['City', 'map-pin'] : type === 'item' ? [e.category, packIcon(e.category)] : [e.category || KIND[placeKind(e)][0], KIND[placeKind(e)][1]];
const cityName = id => by('cities', id)?.city_name || '';
const hubShort = h => h ? (h.code || h.name) : '';
const hubCity = h => cityName(h?.city_id) || h?.name || '';
const segTitle = s => `${s.provider ? s.provider + ' ' : ''}${s.mode === 'flight' ? 'flight' : (MODE[s.mode] || MODE.custom)[0].toLowerCase()} to ${s.mode === 'flight' ? AIRPORTS.find(a => a.code === by('hubs', s.to_hub_id)?.code)?.city || hubCity(by('hubs', s.to_hub_id)) : hubCity(by('hubs', s.to_hub_id))}`;
const nameOf = (type, e) => !e ? '' : type === 'segment' ? segTitle(e) : type === 'city' ? e.city_name : e.name;
const segLabel = s => [s.provider, s.service_number].filter(Boolean).join(' ') || segTitle(s);
const segMins = s => duration(s.depart_at, by('hubs', s.from_hub_id)?.tz, s.arrive_at, by('hubs', s.to_hub_id)?.tz);
const money = e => e.price != null && e.price !== '' ? `${e.currency || ''} ${Number(e.price).toLocaleString('en-GB')}`.trim() : '';
const dt = s => s ? `${fmtDate(s)}${fmtTime(s) ? ' ' + fmtTime(s) : ''}` : '';
const point = e => e?.lat != null ? `${e.lat},${e.lng}` : [e?.name, e?.address || cityName(e?.city_id)].filter(Boolean).join(', ');
const mapAt = e => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent([e.name || e.city_name, e.address || cityName(e.city_id) || e.country_name].filter(Boolean).join(', '));
const TRAVEL = { walk: 'walking', car: 'driving', taxi: 'driving', transfer: 'driving' };
const mapTo = (to, mode, from) => `https://www.google.com/maps/dir/?api=1${from ? '&origin=' + encodeURIComponent(point(from)) : ''}&destination=${encodeURIComponent(point(to))}&travelmode=${TRAVEL[mode] || 'transit'}`;
const ext = (url, label, cls = 'btn quiet') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;

/** Where you physically are at a step (after a ride, that is the arrival terminal). */
const locOf = s => { const e = ent(s); return !e ? null : s.entity_type === 'segment' ? by('hubs', e.to_hub_id) : e; };
const hopOf = (a, b) => { const x = locOf(a), y = b?.entity_type === 'segment' ? by('hubs', ent(b)?.from_hub_id) : locOf(b); return x && y && b.entity_type !== 'segment' && a.entity_type !== 'segment' ? hop(x, y, mine('hops')) : null; };
const hopText = h => !h || (!h.mode && !h.minutes) ? '' : `${(MODE[h.mode] || ['Go'])[0]}${h.minutes ? ` ${h.estimate ? 'about ' : ''}${fmtMins(h.minutes)}` : ''}`;

/* ================= photos ================= */
const photosOf = (type, id) => S.photos.filter(p => !p.stock && ((p.owner_type === type && p.owner_id === id) || p.also?.some(a => a.type === type && a.id === id))).sort((a, b) => (a.taken_at || '').localeCompare(b.taken_at || ''));
const memory = p => !p.stock && p.owner_type !== 'item';
const sameName = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
function cover(type, id) {
  const e = get(type, id), own = photosOf(type, id), main = own.find(p => p.is_cover && p.owner_id === id); if (main) return main;
  if (type === 'person') return own.find(p => p.kind === 'profile') || own[0];
  if ((type === 'hub' || type === 'segment') && own.length) return own[0];
  const stock = S.photos.find(p => p.stock && p.owner_type === type && p.owner_id === id); if (stock) return stock;
  // a new flight reuses the saved aircraft photo of the same airline; an airport reuses its own photo
  if (type === 'segment' && e) { const o = S.segments.find(s => s.mode === e.mode && sameName(s.provider, e.provider) && S.photos.some(p => p.stock && p.owner_id === s.id)); if (o) return S.photos.find(p => p.stock && p.owner_id === o.id); }
  if (type === 'hub' && e?.code) { const o = S.hubs.find(h => h.code === e.code && S.photos.some(p => p.stock && p.owner_id === h.id)); if (o) return S.photos.find(p => p.stock && p.owner_id === o.id); }
  if (type === 'city') { const p = S.places.find(p => p.city_id === id && cover('place', p.id)); return p && cover('place', p.id); }
  return own[0];
}
function figure(type, id, cls = '', full) {
  const e = get(type, id), c = cover(type, id), k = type === 'person' ? ['', 'users'] : e ? kindOf(type, e) : ['', 'image'];
  return `<div class="ph ${cls} k-${type === 'segment' ? esc(e?.mode) : type}">${icon(k[1])}${c ? pic(c.id, nameOf(type, e), full) : ''}</div>`;
}
const linksOf = (type, id) => S.links.filter(l => type === 'city' ? l.city_id === id : l.entity_type === type && l.entity_id === id);
const peopleOf = (type, id) => [...new Set(linksOf(type, id).map(l => l.person_id))].map(i => by('people', i)).filter(Boolean);
function counts(type, id) {
  const n = photosOf(type, id).length, m = peopleOf(type, id).length;
  return (m ? `<span class="n">${icon('users')}${m} ${m === 1 ? 'person' : 'people'}</span>` : '') + (n ? `<span class="n">${icon('camera')}${n} ${n === 1 ? 'photo' : 'photos'}</span>` : '');
}
const addPhotos = attempt(async (files, type, id, extra = {}) => {
  files = [...files]; if (!files.length) return;
  const e = get(type, id), good = [], bad = []; toast(files.length > 1 ? `Saving ${files.length} photos…` : 'Saving photo…');
  for (const f of files) {
    try {
      const k = await shrink(f);
      await db.write({ put: { files: [k] } });
      good.push({ id: k.id, trip_id: e.trip_id || tripId, city_id: type === 'city' ? id : e.city_id || null, owner_type: type, owner_id: id, caption: '', note: '', taken_at: await takenAt(f), created_at: new Date().toISOString(), size: k.blob.size, ...extra });
    } catch (x) { if (x.name === 'QuotaExceededError') { if (good.length) await save({ photos: good }); throw x; } bad.push(f.name); }
  }
  const off = extra.is_cover ? S.photos.filter(p => p.owner_id === id && p.is_cover).map(p => ({ ...p, is_cover: false })) : [];
  const old = type === 'item' && good.length ? S.photos.filter(p => p.owner_type === 'item' && p.owner_id === id).map(p => p.id) : [];
  if (good.length) { await save({ photos: [...off.filter(p => !old.includes(p.id)), ...good] }, old.length ? { photos: old, files: old } : {}); dropUrls(old); refreshSheets(); }
  toast(bad.length ? `${good.length} saved. Could not read: ${bad.join(', ')}` : `${good.length === 1 ? 'Photo' : good.length + ' photos'} saved with ${nameOf(type, e) || e.name}`);
  return good;
});
let pickFor = null;
const pickPhoto = (type, id, extra, one) => { pickFor = { type, id, extra }; const i = $('#pick'); i.value = ''; i.multiple = !one; i.click(); };
$('#pick').onchange = e => pickFor && addPhotos(e.target.files, pickFor.type, pickFor.id, pickFor.extra);
const strip = (list, type, id) => `<div class="photos" data-dropto="${type}:${id}">${list.map(p => `<button type="button" data-act="photo" data-id="${p.id}">${pic(p.id, p.caption || 'Photo')}</button>`).join('')}<button type="button" class="add" data-act="addphoto" data-type="${type}" data-id="${id}">${icon('camera')}<span>Add photo</span></button></div>`;

function viewPhoto(id) {
  sheet(() => {
    const p = by('photos', id); if (!p) return '<p>This photo was deleted.</p>';
    const o = get(p.owner_type, p.owner_id);
    return `<div class="full">${pic(id, p.caption || 'Photo', true)}</div><div class="pad"><h2>${esc(p.caption || nameOf(p.owner_type, o) || p.owner_label || 'Photo')}</h2>
      <p class="meta">${[nameOf(p.owner_type, o) || p.owner_label, cityName(p.city_id), dt(p.taken_at)].filter(Boolean).map(esc).join(' · ')}</p>${p.note ? `<p>${esc(p.note)}</p>` : ''}
      <div class="row"><button class="btn quiet" type="button" data-act="editphoto" data-id="${id}">${icon('pencil')}Edit details</button>${p.owner_type === 'item' ? changePhoto('item', p.owner_id).replace('data-act', 'data-then="close" data-act') : `<button class="btn quiet" type="button" data-act="mainphoto" data-id="${id}">${icon('star')}${p.is_cover ? 'Main photo' : 'Make main photo'}</button>`}<button class="btn quiet" type="button" data-act="delphoto" data-id="${id}">${icon('trash-2')}Delete</button></div></div>`;
  }, { cls: 'viewer', label: 'Photo' });
}

/* ================= journey movement ================= */
const inWindow = c => { const l = steps().filter(s => s.city_id === c.id && s.planned_at), n = nowIn(c.tz); return l.length && n >= toMin(l[0].planned_at) - 120 && n <= toMin(l.at(-1).planned_at) + 180 ? n : null; };
const cityOfHere = () => { const { here } = position(steps()); return here ? by('cities', here.city_id || locOf(here)?.city_id) : null; };

/** Rebuilds the order of one city's remaining stops. Reached stops never move. */
function planned(cityId, places = S.places) {
  const all = steps(), c = by('cities', cityId), arrive = all.find(s => s.city_id === cityId && s.role === 'arrive'), depart = all.filter(s => s.city_id === cityId && s.role === 'depart').at(-1);
  if (!c || !arrive) return null;
  const inner = all.filter(s => s.city_id === cityId && s.inner), keep = inner.filter(s => s.status === 'reached'), last = keep.at(-1), stays = mine('hubs').filter(h => h.city_id === cityId && ['hostel', 'hotel'].includes(h.hub_type) && h.arrival_at).sort((a, b) => a.arrival_at.localeCompare(b.arrival_at));
  const arrSeg = mine('segments').find(s => s.to_hub_id === arrive.entity_id && s.arrive_at === arrive.planned_at), depSeg = depart && ent(all[all.indexOf(depart) + 1]);
  const lastE = last && ent(last), len = last?.role === 'place' ? lastE.estimated_minutes || 30 : 15;
  let t = last ? toMin(last.planned_at || arrive.planned_at) + len : toMin(arrive.planned_at) + (arrSeg?.mode === 'flight' ? 35 : 10);
  if (inWindow(c)) t = Math.max(nowIn(c.tz), last?.reached_at > 1 ? 0 : t);
  const used = new Set(keep.filter(s => s.role === 'place').map(s => s.entity_id));
  const r = planCity({ t, start: last ? lastE : ent(arrive), arrival: toMin(arrive.planned_at), stay: stays[0], checkedIn: keep.some(s => s.role === 'stay'), checkedOut: keep.some(s => s.role === 'checkout'), cluster: last?.role === 'place' ? lastE.cluster : null,
    places: places.filter(p => p.trip_id === tripId && p.city_id === cityId && ['saved', 'found'].includes(p.visit_status) && !used.has(p.id)),
    end: depSeg?.depart_at ? { t: toMin(depSeg.depart_at) - (BUFFER[depSeg.mode] || 15), loc: ent(depart) } : c.departure_at ? { t: toMin(c.departure_at), loc: stays[0] || c } : null, hops: mine('hops'), tz: c.tz });
  const old = (role, id) => inner.find(s => s.status !== 'reached' && s.role === role && s.entity_id === id);
  const fresh = r.steps.map(x => { const o = old(x.role, x.entity.id); return { ...(o || { id: uid(), trip_id: tripId, city_id: cityId, inner: true, role: x.role, entity_type: x.role === 'place' ? 'place' : 'hub', entity_id: x.entity.id, step_type: x.role === 'place' ? 'place' : x.role === 'stay' ? x.entity.hub_type : 'custom' }), status: 'todo', planned_at: fromMin(x.t), instructions: x.note || '' }; });
  const rest = all.filter(s => !inner.includes(s)), i = rest.indexOf(arrive) + 1;
  rest.splice(i, 0, ...keep, ...fresh);
  return { put: rest.map((s, n) => ({ ...s, order_index: n })), del: inner.filter(s => !keep.includes(s) && !fresh.some(f => f.id === s.id)).map(s => s.id), left: r.left };
}
async function replan(cityId, places = []) {
  const all = S.places.map(p => places.find(x => x.id === p.id) || p); for (const p of places) if (!all.includes(p)) all.push(p);
  const c = by('cities', cityId), r = planned(cityId, all);
  if (r) await save({ steps: r.put, places, cities: [{ ...c, manual: false }] }, { steps: r.del });
  else if (places.length) await save({ places });
  return r;
}
let lastArrival = 0;
const arrived = attempt(async id => {
  if (Date.now() - lastArrival < 700) return; // a double tap must not skip a stop
  lastArrival = Date.now();
  const undo = snapshot(), { here } = position(steps()), s = by('steps', id), e = ent(s), put = { steps: [{ ...s, status: 'reached', reached_at: Date.now() }], places: [] };
  if (here?.entity_type === 'place' && ent(here)?.visit_status === 'found') put.places.push({ ...ent(here), visit_status: 'visited', visited_at: ent(here).visited_at || new Date().toISOString() });
  if (s.entity_type === 'place' && e.visit_status === 'saved') put.places.push({ ...e, visit_status: 'found' });
  await save(put); window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); toast(sayHere(by('steps', id)).head, undo);
});
const setStatus = attempt(async (id, st) => {
  const undo = snapshot(), p = by('places', id), n = { ...p, visit_status: p.visit_status === st ? 'saved' : st }; if (n.visit_status === 'visited') n.visited_at = new Date().toISOString();
  const c = by('cities', p.city_id), s = steps().find(x => x.entity_id === id && x.status === 'todo'), next = position(steps()).next;
  if (['skipped', 'closed'].includes(n.visit_status)) {
    if (c?.manual) await save({ places: [n] }, { steps: s ? [s.id] : [] }); else await replan(p.city_id, [n]);
    const nx = position(steps()).next; toast(`${p.name} ${st === 'closed' ? 'is marked closed' : 'skipped'}.${nx ? ' Next: ' + nameOf(nx.entity_type, ent(nx)) : ''}`, undo);
  } else {
    // visiting the stop you were heading to means you have arrived there
    await save({ places: [n], steps: s && n.visit_status === 'visited' && s.id === next?.id ? [{ ...s, status: 'reached', reached_at: Date.now() }] : [] }, { steps: s && n.visit_status === 'visited' && s.id !== next?.id ? [s.id] : [] });
    toast(n.visit_status === 'saved' ? `${p.name} is back to saved` : `${p.name} marked ${STATUS[st].toLowerCase()}`, undo);
  }
  refreshSheets();
});
/** Puts a place right after where you are now. */
const goNext = attempt(async (id, reached) => {
  const undo = snapshot(), p = by('places', id), l = steps().filter(s => !(s.entity_id === id && s.status === 'todo')), old = steps().find(s => s.entity_id === id && s.status === 'todo'), { here } = position(steps());
  const inCity = here && (here.city_id === p.city_id || locOf(here)?.city_id === p.city_id), arr = l.findLastIndex(s => s.city_id === p.city_id && (s.role === 'arrive' || s.status === 'reached'));
  if (!inCity && arr < 0) { toast(`Add transport to ${cityName(p.city_id)} first`); return; }
  const at = inCity ? l.findIndex(s => s.id === here.id) : arr;
  l.splice(at + 1, 0, { ...(old || { id: uid(), trip_id: tripId, city_id: p.city_id, inner: true, role: 'place', step_type: 'place', entity_type: 'place', entity_id: id }), status: reached ? 'reached' : 'todo', reached_at: reached ? Date.now() : null, planned_at: null });
  await save({ steps: l.map((s, n) => ({ ...s, order_index: n })), places: [{ ...p, visit_status: reached ? 'found' : 'saved' }], cities: [{ ...by('cities', p.city_id), manual: true }] });
  refreshSheets(); toast(reached ? `You are now at ${p.name}` : `${p.name} is your next stop in ${cityName(p.city_id)}`, undo);
});

/* ================= the voice of the app ================= */
function sayHere(s) {
  const e = ent(s), c = cityName(s.city_id || e?.city_id), nm = nameOf(s.entity_type, e);
  if (s.entity_type === 'segment') return { over: 'You are on board', head: `You are on ${segLabel(e)}`, text: `Arriving at ${by('hubs', e.to_hub_id)?.name} at ${fmtTime(e.arrive_at)}. Met someone in the next seat? Save them here.` };
  if (s.role === 'origin') return { over: 'You are now here', head: `You are now in ${nm}`, text: 'Your journey starts here.' };
  if (s.role === 'arrive') return { over: 'You are now here', head: c ? `You have arrived in ${c}` : `You are now at ${nm}`, text: c ? `Welcome to ${c}.` : 'Change here for the next part of your journey.' };
  if (s.role === 'stay') return { over: 'You are now here', head: `You are at ${nm}`, text: `You are now at your ${KIND[e.hub_type][0].toLowerCase()}. You can drop your luggage and begin your ${c} tour.` };
  if (s.role === 'checkout') return { over: 'You are now here', head: `You checked out of ${nm}`, text: 'Ask whether you can leave your bag until you travel.' };
  if (s.role === 'luggage') return { over: 'You are now here', head: `You have your bag from ${nm}`, text: 'Ready to travel.' };
  if (s.entity_type === 'place') return { over: 'You are now here', head: `You reached ${nm}`, text: e.visit_status === 'visited' ? 'Visited. Add photos or someone you met here whenever you like.' : 'Want to mark it visited, add photos, or record someone you met here?' };
  return { over: 'You are now here', head: `You are now at ${nm}`, text: '' };
}
function sayNext(s) {
  const e = ent(s), nm = nameOf(s.entity_type, e);
  if (s.entity_type === 'segment') return { title: nm, done: "I'm on board" };
  if (s.role === 'arrive') { const p = steps()[steps().findIndex(x => x.id === s.id) - 1]; return { title: `Arrive at ${nm}`, done: p && ent(p)?.mode === 'flight' ? "I've landed" : 'I arrived' }; }
  if (s.role === 'checkout') return { title: `Check out of ${nm}`, text: e.departure_at ? `Check-out is by ${fmtTime(e.departure_at)}. Ask about leaving your bag.` : '', done: 'Checked out' };
  if (s.role === 'luggage') return { title: `Collect your bag at ${nm}`, done: 'I have my bag' };
  return { title: `Go to ${nm}`, text: s.entity_type === 'place' ? e.best_time && `Best time: ${e.best_time.charAt(0).toLowerCase() + e.best_time.slice(1)}.` : '', done: 'I arrived' };
}
/** The next departure that cannot move, and when to leave for it. */
function deadline(here, next) {
  const l = steps(), i = here ? l.findIndex(s => s.id === here.id) : -1, s = l.slice(i + 1).find(x => x.entity_type === 'segment' && x.status === 'todo' && ent(x)?.depart_at);
  if (!s || here?.entity_type === 'segment') return '';
  const g = ent(s), from = by('hubs', g.from_hub_id), dep = toMin(g.depart_at), real = nowIn(from?.tz), ref = real > toMin(l.find(x => x.planned_at)?.planned_at || g.depart_at) - 1440 ? real : toMin(next?.planned_at || g.depart_at);
  if (dep - ref > 20 * 60 || dep < ref) return '';
  const gate = l[l.indexOf(s) - 1], be = gate?.role === 'depart' && gate.planned_at ? toMin(gate.planned_at) : dep - (BUFFER[g.mode] || 15), at = locOf(here), stay = l.slice(i + 1, l.indexOf(s)).find(x => x.role === 'luggage'), h = stay ? hop(at, ent(stay), mine('hops')).minutes + 10 + hop(ent(stay), from, mine('hops')).minutes : hop(at, from, mine('hops')).minutes, late = real > be - (h || 0) && real < dep && ref === real;
  return `<p class="deadline ${late ? 'late' : ''}">${icon('clock')}<span><b>${esc(segLabel(g))} leaves at ${fmtTime(g.depart_at)}</b>, ${fmtDate(g.depart_at)}. ${at?.id === from?.id ? `Be ready by ${fmtTime(fromMin(be))}.` : h ? `Leave ${stay ? 'here (via your bag)' : 'here'} by about ${fmtTime(fromMin(be - h))}.` : `Be at ${esc(from?.name)} by ${fmtTime(fromMin(be))}.`}</span></p>`;
}

/* ================= main screen ================= */
const tripPick = () => `<label class="trip"><span class="vh">Plan</span><select id="trip">${S.trips.map(t => `<option value="${t.id}" ${t.id === tripId ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>${icon('chevron-down')}</label>`;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

function draw() {
  const app = $('#app');
  if (!S.trips.length) { app.innerHTML = welcome(); return; }
  if (!trip()) tripId = S.trips[0].id;
  localStorage.setItem('medora.trip', tripId);
  const l = steps(), { here, next, after } = position(l), loc = locOf(here), open = new Set([...app.querySelectorAll('details[data-g]')].filter(d => d.open).map(d => d.dataset.g)), had = !!$('details[data-g]', app) && app.dataset.trip === tripId;
  app.dataset.trip = tripId;
  app.innerHTML = `<header class="bar">${tripPick()}<button class="btn bar-btn" type="button" data-act="manage">${icon('settings-2')}Manage</button></header>
  ${here ? hereCard(here, loc) : ''}${next ? nextCard(here, next) : l.length ? finale() : `<section class="empty"><h2>This plan is empty</h2><p>Add your first flight, bus or train. Medora creates the stations around it.</p><button class="btn dark" type="button" data-act="addtransport">${icon('plus')}Add transport</button></section>`}
  ${packCard(here, next)}${after ? afterCard(next, after) : ''}${backupNote()}
  ${l.length ? `<section class="journey"><div class="head"><h2>The full journey</h2><button class="btn quiet" type="button" data-act="edit" aria-pressed="${editing}">${editing ? 'Done' : icon('pencil') + 'Edit'}</button></div>${line(l, here, next, had ? open : null)}</section>` : ''}`;
  hydrate(app);
}
function hereCard(s, loc) {
  const e = ent(s), w = sayHere(s), type = s.entity_type, tz = loc?.tz || by('cities', s.city_id)?.tz, now = fromMin(nowIn(tz)), c = cover(type, e.id), place = type === 'place';
  return `<section class="here" data-dropto="${type}:${e.id}"><button class="hero" type="button" data-act="open" data-type="${type}" data-id="${e.id}" aria-label="Open ${esc(nameOf(type, e))}">${figure(type, e.id, '', true)}<span class="shade"><span class="over">${w.over}</span><strong>${esc(nameOf(type, e))}</strong><span class="meta">${kindOf(type, e)[0]}${tz ? ` · ${fmtTime(now)} here, ${fmtDate(now)}` : ''}</span></span></button>
  <div class="say"><p><b>${esc(w.head)}.</b> ${esc(w.text)}</p>${counts(type, e.id) ? `<p class="ns">${counts(type, e.id)}</p>` : ''}
  <div class="chips">${place ? `<button type="button" data-act="about" data-id="${e.id}">${icon('info')}About</button><button type="button" data-act="visited" data-id="${e.id}" aria-pressed="${e.visit_status === 'visited'}">${icon('check')}Visited</button>` : ''}<button type="button" data-act="addphoto" data-type="${type}" data-id="${e.id}">${icon('camera')}Photo</button><button type="button" data-act="addperson" data-type="${type}" data-id="${e.id}">${icon('user-plus')}Person I met</button>${type !== 'segment' ? ext(mapAt(e), icon('map') + 'Map', '') : ''}</div></div></section>`;
}
function nextCard(here, s) {
  const e = ent(s), w = sayNext(s), h = here && hopOf(here, s), seg = s.entity_type === 'segment', from = locOf(here), to = seg ? by('hubs', e.from_hub_id) : e, ride = here?.entity_type === 'segment';
  let move = '';
  if (seg) move = `<div class="move">${icon(MODE[e.mode][1])}<div><b>${esc(hubShort(by('hubs', e.from_hub_id)))} ${icon('arrow-right', 'sm')} ${esc(hubShort(by('hubs', e.to_hub_id)))}</b><span>${[e.service_number, `${fmtDate(e.depart_at)}, ${fmtTime(e.depart_at)} to ${fmtTime(e.arrive_at)}`, fmtMins(segMins(e)), e.seat && 'Seat ' + e.seat, e.platform && 'Platform ' + e.platform].filter(Boolean).map(esc).join(' · ')}</span></div></div>`;
  else if (ride) move = `<div class="move">${icon('clock')}<div><b>Due ${fmtTime(ent(here).arrive_at)}</b><span>${fmtDate(ent(here).arrive_at)}, local time</span></div></div>`;
  else if (h?.mode || h?.minutes) move = h.minutes === 0 ? '' : `<div class="move">${icon((MODE[h.mode] || MODE.custom)[1])}<div><b>${esc(hopText(h))}</b><span>${esc(h.depart_at ? `Leave at ${dt(h.depart_at)}. ` : '')}${esc(h.text || 'Planning estimate. The map has the live route.')}</span></div></div>`;
  else move = `<div class="move">${icon('navigation')}<div><b>How will you go?</b><span>${esc(h?.text || 'Not decided yet.')}</span></div></div>`;
  return `<section class="next"><p class="over">Your next move</p><h2>${esc(w.title)}</h2>${move}${s.instructions || w.text ? `<p class="hint">${esc([s.instructions && s.instructions + '.', w.text].filter(Boolean).join(' '))}</p>` : ''}
  <div class="go">${ext(ride || seg || h?.minutes === 0 ? mapAt(to) : mapTo(to, h?.mode), icon('map') + 'Map', 'btn line')}<button class="btn dark" type="button" data-act="arrived" data-id="${s.id}">${icon('check')}${esc(w.done)}</button></div>
  <div class="links">${from && to && from.id !== to.id && !ride && !seg ? ext(mapTo(to, h?.mode, from), `Route from ${esc(from.code || from.name)}`, '') + `<button type="button" data-act="edithop" data-from="${from.id}" data-to="${to.id}">Change this move</button>` : ''}<button type="button" data-act="open" data-type="${s.entity_type}" data-id="${e.id}">Details</button>${s.entity_type === 'place' ? `<button type="button" data-act="skip" data-id="${e.id}">Skip</button><button type="button" data-act="closed" data-id="${e.id}">It's closed</button>` : ''}</div>${deadline(here, s)}</section>`;
}
const afterCard = (next, s) => { const e = ent(s), h = hopOf(next, s); return `<button class="after" type="button" data-act="open" data-type="${s.entity_type}" data-id="${e.id}">${figure(s.entity_type, e.id, 'thumb')}<span><span class="over">After that</span><b>${esc(sayNext(s).title)}</b><span class="meta">${esc([hopText(h), s.planned_at && 'around ' + fmtTime(s.planned_at)].filter(Boolean).join(' · '))}</span></span>${icon('chevron-right')}</button>`; };
const finale = () => `<section class="next"><p class="over">Journey complete</p><h2>You are home. What a trip.</h2><p class="hint">Look back at where you went, what you saw and who you met.</p><div class="go"><button class="btn dark" type="button" data-act="story">${icon('book-open')}Read your trip story</button></div></section>`;
function backupNote() {
  const last = localStorage.getItem('medora.backup') || '', n = S.photos.filter(p => !p.stock && p.created_at > last).length, m = S.people.filter(p => (p.created_at || '') > last).length;
  if (n + m < 5) return '';
  return `<section class="note">${icon('download')}<p><b>${[n && `${n} photo${n > 1 ? 's' : ''}`, m && `${m} ${m > 1 ? 'people' : 'person'}`].filter(Boolean).join(' and ')} only on this phone.</b> Save a backup file in case you lose it.</p><button class="btn quiet" type="button" data-act="backup">Back up</button></section>`;
}
const welcome = () => `<section class="welcome"><img src="icons/icon-192.png" alt="" width="72" height="72"><h1>Medora</h1><p>Your journey, step by step. Your places, photos and people stay on this phone and nowhere else.</p>
  ${ios && !standalone ? `<div class="note"><p><b>First, put Medora on your Home Screen.</b> Tap Share, then Add to Home Screen, and open it from there. The Home Screen app keeps its own storage, so a trip opened here in Safari would not appear in it.</p></div>` : ''}
  <button class="btn dark big" type="button" data-act="openfile">${icon('upload')}Open my trip file</button><button class="btn quiet big" type="button" data-act="newplan">${icon('plus')}Start a new plan</button></section>`;

/* ---------- the route line ---------- */
function line(l, here, next, open) {
  const groups = [];
  for (const s of l) { const g = groups.at(-1), k = s.city_id || ''; if (g && g.k === k) g.s.push(s); else groups.push({ k, s: [s] }); }
  return groups.map((g, gi) => {
    const id = g.k ? g.k + gi : '', rows = rowsOf(g.s, l, here, next);
    if (!g.k) return `<ol class="line road">${rows}</ol>`;
    const c = by('cities', g.k), active = g.s.some(s => s.id === here?.id || s.id === next?.id), isOpen = open ? open.has(id) : active, pl = mine('places').filter(p => p.city_id === g.k), v = pl.filter(p => p.visit_status === 'visited').length;
    return `<details class="city" data-g="${id}" ${isOpen || editing ? 'open' : ''}><summary>${figure('city', c.id, 'thumb')}<span><b>${esc(c.city_name)}</b><span class="meta">${esc(range(c.id))}${pl.length ? ` · ${v} / ${pl.length} visited` : ''}</span></span>${icon('chevron-down')}</summary><div class="cityrow"><button class="btn quiet" type="button" data-act="open" data-type="city" data-id="${c.id}">Open ${esc(c.city_name)}</button>${editing ? `<button class="btn quiet" type="button" data-act="replan" data-id="${c.id}">${icon('rotate-ccw')}Suggest best order</button>` : ''}</div><ol class="line">${rows}</ol></details>`;
  }).join('');
}
function rowsOf(g, all, here, next) {
  let h = '';
  for (let i = 0; i < g.length; i++) {
    const s = g[i], e = ent(s), grp = s.entity_type === 'segment' && e?.group;
    if (grp && !editing) {
      let j = i; for (let k = i; k < g.length; k++) if (g[k].entity_type === 'segment' && ent(g[k])?.group === grp) j = k;
      if (j > i) {
        const legs = g.slice(i, j + 1), first = ent(legs[0]), last = ent(legs.at(-1)), change = legs.filter(x => x.entity_type === 'hub'), wait = change.length ? toMin(last.depart_at) - toMin(first.arrive_at) : 0;
        h += `<li class="step ride ${legs.every(x => x.status === 'reached') ? 'done' : ''} ${legs.some(x => x.id === next?.id) ? 'nx' : ''} ${legs.some(x => x.id === here?.id) ? 'hr' : ''}"><span class="dot">${icon(MODE[first.mode][1])}</span><details class="legs" ${legs.some(x => x.id === here?.id || x.id === next?.id) ? 'open' : ''}><summary><b>${esc(first.provider || MODE[first.mode][0])}, one journey</b><span class="meta">${esc(by('hubs', first.from_hub_id)?.name)} to ${esc(by('hubs', last.to_hub_id)?.name)}</span><span class="meta">${dt(first.depart_at)} to ${dt(last.arrive_at)} · change at ${esc(change.map(x => ent(x).name).join(', '))}, ${fmtMins(wait)}</span></summary><ol class="line">${legs.map(x => row(x, all, here, next)).join('')}</ol></details></li>`;
        i = j; continue;
      }
    }
    h += row(s, all, here, next);
  }
  return h;
}
function row(s, all, here, next) {
  const e = ent(s); if (!e) return '';
  const i = all.indexOf(s), prev = all[i - 1], h = prev && hopOf(prev, s), seg = s.entity_type === 'segment', k = kindOf(s.entity_type, e), st = s.entity_type === 'place' ? e.visit_status : null;
  const label = s.role === 'checkout' ? 'Check out: ' + e.name : s.role === 'luggage' ? 'Collect bag: ' + e.name : nameOf(s.entity_type, e);
  const meta = seg ? [e.service_number, `${fmtTime(e.depart_at)} to ${fmtTime(e.arrive_at)}`, fmtDate(e.depart_at)] : [k[0], s.planned_at && s.role !== 'origin' && `${fmtTime(s.planned_at)}${prev?.planned_at && s.planned_at.slice(0, 10) === prev.planned_at.slice(0, 10) ? '' : ', ' + fmtDate(s.planned_at)}`];
  return `<li class="step ${seg ? 'ride' : ''} ${s.status === 'reached' ? 'done' : ''} ${s.id === here?.id ? 'hr' : ''} ${s.id === next?.id ? 'nx' : ''}">${h && h.minutes !== 0 && (h.mode || h.minutes) ? `<span class="hop">${icon((MODE[h.mode] || MODE.custom)[1])}${esc(hopText(h))}</span>` : ''}<span class="dot">${icon(s.status === 'reached' && s.id !== here?.id ? 'check' : k[1])}</span>
  <button class="stop" type="button" data-act="open" data-type="${s.entity_type}" data-id="${e.id}"><b>${esc(label)}</b><span class="meta">${s.id === here?.id ? '<em>You are here</em> · ' : s.id === next?.id ? '<em>Next</em> · ' : ''}${meta.filter(Boolean).map(esc).join(' · ')}${st && !['saved', 'found'].includes(st) ? ` · ${STATUS[st]}` : ''}</span>${counts(s.entity_type, e.id) ? `<span class="ns">${counts(s.entity_type, e.id)}</span>` : ''}</button>
  ${editing && s.role !== 'origin' ? `<span class="tools"><button type="button" data-act="up" data-id="${s.id}" aria-label="Move ${esc(label)} up">${icon('arrow-up')}</button><button type="button" data-act="down" data-id="${s.id}" aria-label="Move ${esc(label)} down">${icon('arrow-down')}</button><button type="button" data-act="remove" data-id="${s.id}" aria-label="Remove ${esc(label)}">${icon('trash-2')}</button></span>` : ''}</li>`;
}
const range = id => { const l = steps().filter(s => s.city_id === id && s.planned_at), a = l.find(s => s.role === 'arrive') || l[0], b = l.filter(s => s.role === 'depart').at(-1) || l.at(-1), x = fmtDate(a?.planned_at), y = fmtDate(b?.planned_at); return x === y ? x : `${x} to ${y}`; };

/* ================= detail pages ================= */
const rowInfo = (k, v) => v ? `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '';
const personCard = p => { const l = S.links.filter(x => x.person_id === p.id).at(-1); return `<button class="person" type="button" data-act="open" data-type="person" data-id="${p.id}">${figure('person', p.id)}<span><b>${esc(p.name)}</b>${p.occupation ? `<span class="meta">${esc(p.occupation)}</span>` : ''}<span class="meta">${esc(metAt(l))}</span></span></button>`; };
const metAt = l => { if (!l) return ''; const e = get(l.entity_type, l.entity_id), w = e ? (l.entity_type === 'segment' ? 'Met on ' + segLabel(e) : 'Met at ' + nameOf(l.entity_type, e)) : l.label ? 'Met at ' + l.label : l.where_text ? 'Met: ' + l.where_text : ''; return [w, fmtDate(l.met_at)].filter(Boolean).join(' · '); };
const memories = (type, id) => { const ph = photosOf(type, id), pe = peopleOf(type, id); return `<h3>Memories${ph.length ? ` (${ph.length})` : ''}</h3>${strip(ph, type, id)}<h3>People I met here${pe.length ? ` (${pe.length})` : ''}</h3>${pe.length ? `<div class="people">${pe.map(personCard).join('')}</div>` : ''}<button class="btn quiet" type="button" data-act="addperson" data-type="${type}" data-id="${id}">${icon('user-plus')}Person I met</button>`; };
const changePhoto = (type, id) => `<button class="btn quiet" type="button" data-act="changephoto" data-type="${type}" data-id="${id}">${icon('image')}Change photo</button>`;
const top = (type, e, over) => `<div class="cover" data-dropto="${type}:${e.id}">${figure(type, e.id, '', true)}</div><div class="pad"><p class="over">${over}</p><h1>${esc(nameOf(type, e))}</h1>`;

function openEntity(type, id) {
  const page = { place: placePage, hub: hubPage, segment: segPage, city: cityPage, person: personPage, item: itemPage }[type];
  sheet(() => { const e = get(type, id); return e ? page(e) : '<div class="pad"><h2>Removed</h2><p>This is no longer in your plan.</p></div>'; }, { cls: 'page', label: nameOf(type, get(type, id)) });
}
function placePage(p) {
  const s = steps().find(x => x.entity_id === p.id), all = steps(), prev = s && all[all.indexOf(s) - 1], h = prev && hopOf(prev, s), on = st => `aria-pressed="${p.visit_status === st}"`;
  return top('place', p, `${esc(p.category || 'Place')} · ${PRIO[p.priority] || ''} · ${esc(cityName(p.city_id))}`) + `
  <p class="status s-${p.visit_status}">${STATUS[p.visit_status]}${p.visit_status === 'visited' && p.visited_at ? ' ' + dt(fromMin(Date.parse(p.visited_at) / 60000 - new Date().getTimezoneOffset())) : ''}</p>
  <div class="chips big"><button type="button" data-act="about" data-id="${p.id}">${icon('info')}About</button>${ext(mapAt(p), icon('map') + 'Map', '')}<button type="button" data-act="found" data-id="${p.id}" ${on('found')}>${icon('eye')}Found</button><button type="button" data-act="visited" data-id="${p.id}" ${on('visited')}>${icon('check')}Visited</button><button type="button" data-act="skip" data-id="${p.id}" ${on('skipped')}>Skip</button><button type="button" data-act="closed" data-id="${p.id}" ${on('closed')}>${icon('ban')}Closed</button></div>
  ${p.history_summary ? `<p class="story">${esc(p.history_summary)}</p>` : ''}${memories('place', p.id)}
  <h3>Visit details</h3><dl>${rowInfo('Getting here', h && hopText(h) ? esc(`${hopText(h)} from ${nameOf(prev.entity_type, ent(prev))}${h.text ? '. ' + h.text : ''}`) : '')}${rowInfo('Planned', s?.planned_at ? dt(s.planned_at) : '')}${rowInfo('Time to allow', fmtMins(p.estimated_minutes))}${rowInfo('Best time', esc(p.best_time))}${rowInfo('Opening hours', esc(p.opening_text))}${rowInfo('Ticket', esc(p.ticket_note))}${rowInfo('Address', esc(p.address))}${rowInfo('My notes', esc(p.notes))}</dl>${p.checked_at ? `<p class="fine">Hours and prices last checked ${fmtDate(p.checked_at)}. Confirm before you go.</p>` : ''}
  <div class="row"><button class="btn dark" type="button" data-act="gonext" data-id="${p.id}">${icon('navigation')}Make this my next stop</button><button class="btn quiet" type="button" data-act="imhere" data-id="${p.id}">I'm here now</button><button class="btn quiet" type="button" data-act="editplace" data-id="${p.id}">${icon('pencil')}Edit</button>${changePhoto('place', p.id)}<button class="btn quiet" type="button" data-act="delplace" data-id="${p.id}">${icon('trash-2')}Remove</button></div></div>`;
}
function about(id) {
  sheet(() => {
    const p = by('places', id), c = cover('place', id), src = safeUrl(p.source_url), off = safeUrl(p.official_url), sec = (t, v) => v ? `<h3>${t}</h3><p>${esc(v)}</p>` : '';
    return `<div class="cover">${figure('place', id, '', true)}</div><div class="pad"><h1>${esc(p.name)}</h1>${p.built_date_text || p.historical_period ? `<dl class="since">${rowInfo('Since when?', esc(p.built_date_text))}${rowInfo('Historical period', esc(p.historical_period))}</dl>` : ''}
    ${sec('What happened here?', p.history_summary)}${sec('Why is it important?', p.why_important)}${sec('Interesting fact', p.interesting_fact)}<dl>${rowInfo('Recommended visit', fmtMins(p.estimated_minutes))}${rowInfo('Opening', esc(p.opening_text))}${rowInfo('Ticket', esc(p.ticket_note))}</dl>
    <p class="fine">${src ? `Main source: ${ext(src, esc(new URL(src).hostname.replace(/^www\./, '')), '')}. ` : ''}${c?.credit ? `Photo: ${safeUrl(c.credit_url) ? ext(c.credit_url, esc(c.credit), '') : esc(c.credit)}.` : ''}</p>
    <div class="row">${ext(mapAt(p), icon('map') + 'Map')}${off || src ? ext(off || src, off ? 'Official site' : 'More info') : ''}<button class="btn dark" type="button" data-act="close">Close</button></div></div>`;
  }, { cls: 'page', label: 'About this place' });
}
function hubPage(h) {
  const stay = ['hostel', 'hotel'].includes(h.hub_type), segs = mine('segments').filter(s => s.from_hub_id === h.id || s.to_hub_id === h.id).sort((a, b) => (a.depart_at || '').localeCompare(b.depart_at || '')), nights = stay && h.arrival_at && h.departure_at ? Math.round((toMin(h.departure_at.slice(0, 10)) - toMin(h.arrival_at.slice(0, 10))) / 1440) : null, c = cover('hub', h.id);
  return top('hub', h, `${kindOf('hub', h)[0]}${h.code ? ' · ' + esc(h.code) : ''}${h.city_id ? ' · ' + esc(cityName(h.city_id)) : ''}`) + `${h.info ? `<p class="story">${esc(h.info)}</p>` : ''}
  <dl>${rowInfo('Address', esc(h.address))}${stay ? rowInfo('Check-in', `${dt(h.arrival_at)}${h.checkin_text ? `<br><small>${esc(h.checkin_text)}</small>` : ''}`) + rowInfo('Check-out', dt(h.departure_at)) + rowInfo('Nights', nights) + rowInfo('Room', esc(h.room)) : ''}${rowInfo('Be there by', dt(h.checkin_target))}${rowInfo('Price', esc(money(h)))}${rowInfo('Contact', esc(h.contact))}${rowInfo('Notes', esc(h.notes))}</dl>
  <div class="row">${ext(mapAt(h), icon('map') + 'Map')}${safeUrl(h.official_url) ? ext(h.official_url, 'Website') : ''}<button class="btn quiet" type="button" data-act="edithub" data-id="${h.id}">${icon('pencil')}${stay ? 'Edit stay' : 'Edit'}</button>${changePhoto('hub', h.id)}${stay ? `<button class="btn quiet" type="button" data-act="delhub" data-id="${h.id}">${icon('trash-2')}Remove</button>` : ''}</div>
  ${segs.length ? `<h3>Transport</h3>${segs.map(segRow).join('')}` : ''}${memories('hub', h.id)}${c?.credit ? `<p class="fine">Photo: ${safeUrl(c.credit_url) ? ext(c.credit_url, esc(c.credit), '') : esc(c.credit)}</p>` : ''}</div>`;
}
const segRow = s => `<button class="after" type="button" data-act="open" data-type="segment" data-id="${s.id}">${figure('segment', s.id, 'thumb')}<span><b>${esc(segTitle(s))}</b><span class="meta">${esc([s.service_number, `${hubShort(by('hubs', s.from_hub_id))} to ${hubShort(by('hubs', s.to_hub_id))}`, dt(s.depart_at)].filter(Boolean).join(' · '))}</span></span>${icon('chevron-right')}</button>`;
function segPage(s) {
  const a = by('hubs', s.from_hub_id), b = by('hubs', s.to_hub_id), legs = s.group ? mine('segments').filter(x => x.group === s.group).sort((x, y) => x.leg - y.leg) : [], c = cover('segment', s.id);
  const end = (h, t, l) => `<button type="button" class="end" data-act="open" data-type="hub" data-id="${h.id}"><span class="over">${l}</span><strong>${fmtTime(t) || '--:--'}</strong><b>${esc(h.code || h.name)}</b><span class="meta">${h.code ? esc(h.name) + '<br>' : ''}${fmtDate(t)}</span></button>`;
  return top('segment', s, `${(MODE[s.mode] || MODE.custom)[0]}${s.provider ? ' · ' + esc(s.provider) : ''}${s.service_number ? ' · ' + esc(s.service_number) : ''}`) + `<div class="ticket">${end(a, s.depart_at, 'Departure')}<span class="mid">${icon((MODE[s.mode] || MODE.custom)[1])}${fmtMins(segMins(s))}</span>${end(b, s.arrive_at, 'Arrival')}</div>
  <p class="fine">Local time at each end.${legs.length > 1 ? ` Leg ${s.leg} of ${legs.length} in one journey.` : ''}</p><dl>${rowInfo('Seat', esc(s.seat))}${rowInfo('Platform', esc(s.platform))}${rowInfo('Terminal', esc(s.terminal))}${rowInfo('Bags', esc(s.baggage))}${rowInfo('Aircraft', esc(s.aircraft))}${rowInfo('Price', esc(money(s)))}${rowInfo('Notes', esc(s.notes))}</dl>
  <div class="row">${ext(mapAt(a), icon('map') + 'Departure map')}${ext(mapAt(b), icon('map') + 'Arrival map')}<button class="btn quiet" type="button" data-act="pack" data-id="${s.id}">${icon('list-checks')}Checklist</button><button class="btn quiet" type="button" data-act="editseg" data-id="${s.id}">${icon('pencil')}Edit transport</button>${changePhoto('segment', s.id)}<button class="btn quiet" type="button" data-act="delseg" data-id="${s.id}">${icon('trash-2')}Remove</button></div>
  ${memories('segment', s.id)}${c?.credit ? `<p class="fine">Photo: ${safeUrl(c.credit_url) ? ext(c.credit_url, esc(c.credit), '') : esc(c.credit)}</p>` : ''}</div>`;
}
function cityPage(c) {
  const pl = mine('places').filter(p => p.city_id === c.id), v = pl.filter(p => p.visit_status === 'visited').length, stays = mine('hubs').filter(h => h.city_id === c.id && ['hostel', 'hotel'].includes(h.hub_type)), l = steps(), next = l.find(s => s.city_id === c.id && s.role === 'place' && s.status === 'todo'), hubs = new Set(mine('hubs').filter(h => h.city_id === c.id).map(h => h.id)), segs = mine('segments').filter(s => hubs.has(s.from_hub_id) || hubs.has(s.to_hub_id)).sort((a, b) => (a.depart_at || '').localeCompare(b.depart_at || '')), ph = S.photos.filter(p => !p.stock && p.city_id === c.id), pe = peopleOf('city', c.id), order = id => { const i = l.findIndex(s => s.entity_id === id); return i < 0 ? 999 : i; };
  return top('city', c, esc(c.country_name || 'City')) + `<p class="meta">${esc(range(c.id))}</p>${pl.length ? `<div class="prog"><progress max="${pl.length}" value="${v}" aria-label="Places visited"></progress><b>${v} / ${pl.length} places visited</b></div>` : ''}
  ${stays.map(h => `<button class="after" type="button" data-act="open" data-type="hub" data-id="${h.id}">${figure('hub', h.id, 'thumb')}<span><span class="over">Stay</span><b>${esc(h.name)}</b><span class="meta">${fmtDate(h.arrival_at)} to ${fmtDate(h.departure_at)}</span></span>${icon('chevron-right')}</button>`).join('')}
  ${next ? `<button class="after hot" type="button" data-act="open" data-type="place" data-id="${next.entity_id}">${figure('place', next.entity_id, 'thumb')}<span><span class="over">Next recommended place</span><b>${esc(ent(next).name)}</b><span class="meta">${next.planned_at ? 'Around ' + dt(next.planned_at) : ''}</span></span>${icon('chevron-right')}</button>` : ''}
  <div class="head"><h2>Places</h2><button class="btn quiet" type="button" data-act="addplace" data-id="${c.id}">${icon('plus')}Add place</button></div>
  ${['must', 'should', 'optional'].map(k => { const x = pl.filter(p => p.priority === k).sort((a, b) => order(a.id) - order(b.id)); return x.length ? `<h3>${PRIO[k]}</h3><div class="grid">${x.map(p => `<button class="tile ${p.visit_status}" type="button" data-act="open" data-type="place" data-id="${p.id}">${figure('place', p.id)}<b>${esc(p.name)}</b><span class="meta">${order(p.id) === 999 && p.visit_status === 'saved' ? 'If time allows' : STATUS[p.visit_status]}</span><span class="ns">${counts('place', p.id)}</span></button>`).join('')}</div>` : ''; }).join('')}
  <h2>Memories</h2>${strip(ph, 'city', c.id)}<h2>People</h2>${pe.length ? `<div class="people">${pe.map(personCard).join('')}</div>` : `<p class="meta">Nobody saved in ${esc(c.city_name)} yet.</p>`}<button class="btn quiet" type="button" data-act="addperson" data-type="city" data-id="${c.id}">${icon('user-plus')}Person I met</button>
  ${segs.length ? `<h2>Transport</h2>${segs.map(segRow).join('')}` : ''}</div>`;
}

/* ================= people ================= */
const digits = s => String(s || '').replace(/[^\d+]/g, '').replace(/^\+|^00/, '');
const insta = s => String(s || '').trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[\/?].*$/, '');
function personPage(p) {
  const l = S.links.filter(x => x.person_id === p.id).sort((a, b) => (a.met_at || '').localeCompare(b.met_at || '')), ph = photosOf('person', p.id), tog = ph.filter(x => x.kind === 'together'), wa = digits(p.whatsapp), trips = [...new Set(l.map(x => x.trip_id))].map(t => by('trips', t)?.title).filter(Boolean);
  return top('person', p, esc([p.occupation, p.workplace].filter(Boolean).join(', ') || 'Someone I met')) + `<div class="chips big">${wa ? ext('https://wa.me/' + wa, icon('message-circle') + 'WhatsApp', '') : ''}${p.phone ? `<a href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">${icon('phone')}Call</a>` : ''}${insta(p.instagram) ? ext('https://instagram.com/' + encodeURIComponent(insta(p.instagram)), icon('instagram') + 'Instagram', '') : ''}<button type="button" data-act="editperson" data-id="${p.id}">${icon('pencil')}Edit</button></div>
  <dl>${rowInfo('Phone', esc(p.phone))}${rowInfo('WhatsApp', esc(p.whatsapp))}${rowInfo('Instagram', p.instagram ? '@' + esc(insta(p.instagram)) : '')}${rowInfo('From', esc(p.home))}${rowInfo('Work', esc([p.occupation, p.workplace].filter(Boolean).join(', ')))}${rowInfo('Notes', esc(p.notes))}${rowInfo('Trips', esc(trips.join(', ')))}</dl>
  <h3>${l.length > 1 ? 'Where we met' : 'Where we first met'}</h3>${l.map(x => { const e = get(x.entity_type, x.entity_id); return `<div class="met"><p><b>${esc(metAt(x) || 'Not recorded')}</b><br><span class="meta">${esc([cityName(x.city_id), fmtTime(x.met_at), x.gate && 'Gate ' + x.gate, x.seat && 'Seat ' + x.seat, e && x.where_text].filter(Boolean).join(' · '))}</span></p>${e ? `<button class="btn quiet" type="button" data-act="open" data-type="${x.entity_type}" data-id="${e.id}">Open</button>` : ''}</div>`; }).join('')}
  <button class="btn quiet" type="button" data-act="metagain" data-id="${p.id}">${icon('plus')}We met again</button>
  <h3>Photos together${tog.length ? ` (${tog.length})` : ''}</h3><div class="photos" data-dropto="person:${p.id}">${tog.map(x => `<button type="button" data-act="photo" data-id="${x.id}">${pic(x.id, 'Photo with ' + p.name)}</button>`).join('')}<button type="button" class="add" data-act="together" data-id="${p.id}">${icon('camera')}<span>Add photo</span></button></div>
  <div class="row"><button class="btn quiet" type="button" data-act="profilephoto" data-id="${p.id}">${icon('image')}Change profile photo</button><button class="btn quiet" type="button" data-act="delperson" data-id="${p.id}">${icon('trash-2')}Delete</button></div></div>`;
}
/** Every spot in this trip a meeting can be linked to. */
const spots = () => { const o = [['', 'Somewhere else']], seen = new Set(); for (const s of steps()) { const e = ent(s), k = `${s.entity_type}:${s.entity_id}`; if (!e || seen.has(k)) continue; seen.add(k); o.push([k, s.entity_type === 'segment' ? `${segLabel(e)} (${hubShort(by('hubs', e.from_hub_id))} to ${hubShort(by('hubs', e.to_hub_id))})` : e.name]); } for (const p of mine('places')) if (!seen.has('place:' + p.id)) o.push(['place:' + p.id, p.name]); return o; };
function linkFields(type, id) {
  const { here } = position(steps()), t = type && type !== 'city' ? `${type}:${id}` : type ? '' : here ? `${here.entity_type}:${here.entity_id}` : '', e = type ? get(type, id) : ent(here), c = type === 'city' ? e : by('cities', e?.city_id || here?.city_id);
  const tz = c?.tz || locOf(here)?.tz;
  return [{ fields: [{ head: 'Where we met' }, { k: 'spot', label: 'Place, transport or stay', type: 'select', opts: spots() }, { k: 'city_id', label: 'City', type: 'select', half: true, opts: [['', 'None'], ...cities().map(x => [x.id, x.city_name])] }, { k: 'met_at', label: 'Date and time', type: 'dt' }, { k: 'gate', label: 'Gate', half: true }, { k: 'seat', label: 'Seat', half: true }, { k: 'where_text', label: 'In your own words', ph: 'In the queue for the baths' }] }, { spot: t, city_id: c?.id || '', met_at: fromMin(nowIn(tz)) }];
}
function linkFrom(v, person_id, old = {}) {
  const [entity_type, entity_id] = v.spot ? v.spot.split(':') : [null, null], e = entity_type && get(entity_type, entity_id);
  return { ...old, id: old.id || uid(), person_id, trip_id: old.trip_id || tripId, entity_type, entity_id, city_id: e?.city_id || v.city_id || null, met_at: v.met_at, gate: v.gate, seat: v.seat, where_text: v.where_text };
}
const WHO = [{ k: 'name', label: 'Name', req: true }, { k: 'profile', label: 'Profile photo', type: 'files', one: true }, { k: 'phone', label: 'Phone', type: 'tel', half: true }, { k: 'whatsapp', label: 'WhatsApp', type: 'tel', half: true, hint: 'With country code, like +36' }, { k: 'instagram', label: 'Instagram', ph: '@name', half: true }, { k: 'home', label: 'City or country', half: true }, { k: 'occupation', label: 'Occupation', half: true }, { k: 'workplace', label: 'Workplace', half: true }];
const WHOKEYS = ['name', 'phone', 'whatsapp', 'instagram', 'home', 'occupation', 'workplace', 'notes'];
const pickKeys = (v, k) => Object.fromEntries(k.map(x => [x, v[x]]));
async function personPhotos(p, l, v) {
  if (v.profile?.length) await addPhotos(v.profile, 'person', p.id, { kind: 'profile', is_cover: true, city_id: l?.city_id || null });
  if (v.together?.length) await addPhotos(v.together, 'person', p.id, together(l));
}
const together = l => ({ kind: 'together', city_id: l?.city_id || null, also: l?.entity_id ? [{ type: l.entity_type, id: l.entity_id }] : [] });
function addPerson(type, id) {
  const [lf, d] = linkFields(type, id);
  form('Person I met', [...WHO, ...lf.fields, { head: 'Memories' }, { k: 'tog', label: 'We took a photo together', type: 'check' }, { k: 'together', label: 'Photos together', type: 'files' }, { k: 'notes', label: 'Notes', type: 'textarea' }], d, async v => {
    const p = { id: uid(), created_at: new Date().toISOString(), ...pickKeys(v, WHOKEYS) }, l = linkFrom(v, p.id);
    await save({ people: [p], links: [l] }); toast(`${p.name} saved`); await personPhotos(p, l, v); refreshSheets();
  }, { submit: 'Save person' });
  const dlg = [...document.querySelectorAll('dialog.form')].at(-1), sync = () => { $('[data-k="together"]', dlg).hidden = !$('[name=tog]', dlg).checked; }; sync(); dlg.addEventListener('change', sync);
}
function editPerson(id) {
  const p = by('people', id), l = S.links.find(x => x.person_id === id && x.trip_id === tripId), lf = l ? linkFields()[0].fields : [];
  form('Edit ' + p.name, [...WHO, ...lf, { k: 'notes', label: 'Notes', type: 'textarea' }], { ...p, ...(l || {}), id: undefined, spot: l?.entity_id ? `${l.entity_type}:${l.entity_id}` : '' }, async v => { const n = { ...p, ...pickKeys(v, WHOKEYS) }; await save({ people: [n], links: l ? [linkFrom(v, id, l)] : [] }); await personPhotos(n, l, v); refreshSheets(); });
}
function peoplePage(filter = {}) {
  const f = { q: '', trip: '', city: '', spot: '', ...filter };
  const d = sheet(() => {
    const m = S.people.filter(p => { const l = S.links.filter(x => x.person_id === p.id); return (!f.q || [p.name, p.occupation, p.workplace, p.home, p.notes, ...l.map(metAt)].join(' ').toLowerCase().includes(f.q.toLowerCase())) && (!f.trip || l.some(x => x.trip_id === f.trip)) && (!f.city || l.some(x => x.city_id === f.city)) && (!f.spot || l.some(x => `${x.entity_type}:${x.entity_id}` === f.spot)); }).sort((a, b) => a.name.localeCompare(b.name));
    const sel = (k, label, o) => `<label><span>${label}</span><select data-f="${k}"><option value="">All</option>${o.map(x => `<option value="${esc(x[0])}" ${f[k] === x[0] ? 'selected' : ''}>${esc(x[1])}</option>`).join('')}</select></label>`;
    const used = new Set(S.links.map(l => `${l.entity_type}:${l.entity_id}`));
    return `<div class="pad"><p class="over">Euro connections</p><h1>People I met</h1><div class="filters"><label class="wide"><span>Search</span><input type="search" data-f="q" value="${esc(f.q)}" placeholder="Name, work or place"></label>${sel('trip', 'Trip', S.trips.map(t => [t.id, t.title]))}${sel('city', 'City', S.cities.map(c => [c.id, c.city_name]))}${sel('spot', 'Place or transport', spots().filter(x => used.has(x[0])))}</div>
    ${m.length ? `<div class="people">${m.map(personCard).join('')}</div>` : `<p class="empty">${S.people.length ? 'Nobody matches these filters.' : 'When you meet someone, save them here with the place, flight or hostel where you met.'}</p>`}<button class="btn dark" type="button" data-act="addperson">${icon('user-plus')}Add a person</button></div>`;
  }, { cls: 'page', label: 'People I met' });
  const upd = e => { const k = e.target.dataset?.f; if (!k || f[k] === e.target.value) return; f[k] = e.target.value; const at = e.target.selectionStart; d.refresh(); const n = $(`[data-f="${k}"]`, d); n.focus(); if (k === 'q') n.setSelectionRange(at, at); };
  d.addEventListener('input', upd); d.addEventListener('change', upd);
}
function photosPage() {
  sheet(() => {
    const all = S.photos.filter(p => memory(p) && p.trip_id === tripId), g = new Map();
    for (const p of all.sort((a, b) => (a.taken_at || '').localeCompare(b.taken_at || ''))) { const c = cityName(p.city_id) || p.city_label || 'On the road', o = nameOf(p.owner_type, get(p.owner_type, p.owner_id)) || p.owner_label || 'Trip'; if (!g.has(c)) g.set(c, new Map()); const m = g.get(c); if (!m.has(o)) m.set(o, []); m.get(o).push(p); }
    return `<div class="pad"><h1>Photos</h1>${all.length ? [...g].map(([c, m]) => `<h2>${esc(c)}</h2>${[...m].map(([o, ps]) => `<h3>${esc(o)} (${ps.length})</h3><div class="photos">${ps.map(p => `<button type="button" data-act="photo" data-id="${p.id}">${pic(p.id, p.caption || o)}</button>`).join('')}</div>`).join('')}`).join('') : '<p class="empty">No photos yet. Open a place, flight or hostel and add photos there, so each one keeps its place.</p>'}</div>`;
  }, { cls: 'page', label: 'Photos' });
}
function storyPage() {
  sheet(() => {
    const l = steps(), out = [], done = new Set();
    for (const s of l) {
      const e = ent(s); if (!e) continue;
      if (s.entity_type === 'segment') { const ph = photosOf('segment', e.id), pe = peopleOf('segment', e.id); out.push(`<section class="ch road"><p>${icon(MODE[e.mode][1])}<span><b>${esc(segTitle(e))}</b><br><span class="meta">${esc([segLabel(e), dt(e.depart_at), fmtMins(segMins(e))].join(' · '))}</span></span></p>${ph.length ? `<div class="photos">${ph.map(p => `<button type="button" data-act="photo" data-id="${p.id}">${pic(p.id)}</button>`).join('')}</div>` : ''}${pe.length ? `<div class="people">${pe.map(personCard).join('')}</div>` : ''}</section>`); }
      else if (s.city_id && !done.has(s.city_id)) {
        done.add(s.city_id); const c = by('cities', s.city_id), v = mine('places').filter(p => p.city_id === c.id && p.visit_status === 'visited').sort((a, b) => (a.visited_at || '').localeCompare(b.visited_at || '')), pe = peopleOf('city', c.id);
        out.push(`<section class="ch"><h2>${esc(c.city_name)}</h2><p class="meta">${esc(range(c.id))}</p>${v.length ? v.map(p => { const ph = photosOf('place', p.id); return `<article><h3>${esc(p.name)}</h3><p>${esc(p.why_important || p.history_summary || '')}</p>${ph.length ? `<div class="photos">${ph.map(x => `<button type="button" data-act="photo" data-id="${x.id}">${pic(x.id, x.caption)}</button>`).join('')}</div>` : ''}</article>`; }).join('') : '<p class="meta">Places you mark visited will be told here.</p>'}${pe.length ? `<h3>Who I met</h3><div class="people">${pe.map(personCard).join('')}</div>` : ''}</section>`);
      }
    }
    const v = mine('places').filter(p => p.visit_status === 'visited').length, ph = S.photos.filter(p => memory(p) && p.trip_id === tripId).length, pe = new Set(S.links.filter(x => x.trip_id === tripId).map(x => x.person_id)).size;
    return `<div class="pad"><p class="over">Trip story</p><h1>${esc(trip().title)}</h1><p class="meta">${fmtDate(trip().start_date)} to ${fmtDate(trip().end_date)} · ${v} place${v === 1 ? '' : 's'} visited · ${ph} photo${ph === 1 ? '' : 's'} · ${pe} ${pe === 1 ? 'person' : 'people'} met</p>${out.join('')}</div>`;
  }, { cls: 'page', label: 'Trip story' });
}

/* ================= editing the plan ================= */
const CUR = [['EGP', 'EGP'], ['EUR', 'EUR'], ['HUF', 'HUF'], ['USD', 'USD'], ['GBP', 'GBP']];
const zones = () => [...new Set([...AIRPORTS.map(a => a.tz), ...S.cities.map(c => c.tz)].filter(Boolean))].sort().map(z => [z, z.replace('_', ' ')]);
const SEGINFO = [{ k: 'provider', label: 'Company', ph: 'Wizz Air, FlixBus…', half: true }, { k: 'service_number', label: 'Number', half: true }, { k: 'depart_at', label: 'Departure, local time', type: 'dt', req: true }, { k: 'arrive_at', label: 'Arrival, local time', type: 'dt', req: true }, { k: 'seat', label: 'Seat', half: true }, { k: 'platform', label: 'Platform', half: true }, { k: 'terminal', label: 'Terminal', half: true }, { k: 'baggage', label: 'Bags', half: true }, { k: 'price', label: 'Price', type: 'number', half: true }, { k: 'currency', label: 'Currency', type: 'select', half: true, opts: CUR }, { k: 'notes', label: 'Notes', type: 'textarea' }];
const wrongOrder = (v, a, b) => { const d = duration(v.depart_at, a?.tz, v.arrive_at, b?.tz); return d == null || d === 0 ? 'The arrival is before the departure. Check the dates and times.' : null; };
const cityFor = (name, country, src) => { const o = cities().find(c => sameName(c.city_name, name)); return o || { id: uid(), trip_id: tripId, city_name: name, country_name: country || '', order_index: cities().length + 1, tz: src?.tz, lat: src?.lat, lng: src?.lng }; };

function addTransport() {
  form('Add transport', [{ k: 'mode', label: 'How do you travel?', type: 'select', opts: ['flight', 'bus', 'train', 'car', 'taxi', 'transfer'].map(m => [m, MODE[m][0]]) }, { k: 'from', label: 'From', req: true, list: AIRPORTS.map(a => `${a.code} ${a.name}`).concat(mine('hubs').map(h => h.name)), ph: 'Airport code or station name' }, { k: 'to', label: 'To', req: true, list: AIRPORTS.map(a => `${a.code} ${a.name}`), ph: 'Airport code or station name' }, { k: 'city', label: 'City you arrive in', hint: 'Leave empty for airports in the list, or if you only change here', half: true }, { k: 'tz', label: 'Time zone at arrival', type: 'select', half: true, opts: [['', 'Automatic'], ...zones()] }, ...SEGINFO], { mode: 'flight', currency: trip().home_currency }, async v => {
    const known = t => { const x = t.trim(), a = v.mode === 'flight' && AIRPORTS.find(a => a.code === x.slice(0, 3).toUpperCase() && (x.length === 3 || x[3] === ' ') || sameName(a.name, x)); return a ? { code: a.code, name: a.name, lat: a.lat, lng: a.lng, tz: a.tz, air: a } : { name: x }; };
    const A = known(v.from), B = known(v.to), old = mine('hubs').find(h => sameName(h.name, A.name)), before = steps().filter(s => s.planned_at && s.planned_at <= v.depart_at).at(-1), here = locOf(before);
    A.tz ||= old?.tz || here?.tz || AIRPORTS[0].tz; const cn = v.city || B.air?.city, exist = cn && cities().find(c => sameName(c.city_name, cn)); B.tz ||= v.tz || exist?.tz || A.tz;
    const bad = wrongOrder(v, A, B); if (bad) return bad;
    const c = cn ? cityFor(cn, B.air?.country, B) : null, dc = here?.city_id ? by('cities', here.city_id) : A.air && cities().find(x => sameName(x.city_name, A.air.city));
    const clean = ({ air, ...h }) => h, { from, to, city, tz, ...seg } = v;
    const r = buildTransport(trip(), { ...seg, confirmed: true }, { ...clean(A), city_id: dc?.id || null }, { ...clean(B), city_id: c?.id || null }, mine('hubs'), steps());
    await save({ hubs: r.hubs, segments: [r.segment], steps: r.steps, cities: c ? [c] : [] }); if (dc) await replan(dc.id);
    toast(`Added ${r.from.name}, ${segLabel(r.segment)} and ${r.to.name}`);
  }, { submit: 'Add', intro: 'Medora adds the departure and arrival stations for you.' });
}
function editSeg(id) {
  const s = by('segments', id);
  form('Edit transport', SEGINFO, s, async v => {
    const bad = wrongOrder(v, by('hubs', s.from_hub_id), by('hubs', s.to_hub_id)); if (bad) return bad;
    const l = steps(), i = l.findIndex(x => x.entity_id === id), a = l[i - 1], b = l[i + 1], put = [{ ...l[i], planned_at: v.depart_at }];
    if (a?.role === 'depart') put.push({ ...a, planned_at: fromMin(toMin(v.depart_at) - (BUFFER[s.mode] || 15)) }); if (b?.role === 'arrive') put.push({ ...b, planned_at: v.arrive_at });
    await save({ segments: [{ ...s, ...v }], steps: put }); for (const c of new Set([a?.city_id, b?.city_id])) if (c && !by('cities', c)?.manual) await replan(c); refreshSheets();
  });
}
const STAY = [{ k: 'hub_type', label: 'Type', type: 'select', half: true, opts: [['hostel', 'Hostel'], ['hotel', 'Hotel']] }, { k: 'name', label: 'Name', req: true, half: true }, { k: 'address', label: 'Address' }, { k: 'arrival_at', label: 'Check-in from', type: 'dt', req: true }, { k: 'departure_at', label: 'Check-out by', type: 'dt', req: true }, { k: 'room', label: 'Room', half: true }, { k: 'contact', label: 'Contact', half: true }, { k: 'price', label: 'Price', type: 'number', half: true }, { k: 'currency', label: 'Currency', type: 'select', half: true, opts: CUR }, { k: 'official_url', label: 'Website', type: 'url' }, { k: 'notes', label: 'Notes', type: 'textarea' }];
function editHub(id, cityId) {
  const h = id ? by('hubs', id) : null, stay = !h || ['hostel', 'hotel'].includes(h.hub_type);
  if (!h && !cities().length) return toast('Add transport to a city first');
  form(h ? (stay ? 'Edit stay' : 'Edit ' + h.name) : 'Add a stay', stay ? [...(h ? [] : [{ k: 'city_id', label: 'City', type: 'select', opts: cities().map(c => [c.id, c.city_name]) }]), ...STAY] : [{ k: 'name', label: 'Name', req: true }, { k: 'address', label: 'Address' }, ...(h.hub_type === 'airport' ? [{ k: 'checkin_target', label: 'Be there by', type: 'dt' }] : []), { k: 'info', label: 'Information', type: 'textarea' }, { k: 'official_url', label: 'Website', type: 'url' }, { k: 'notes', label: 'Notes', type: 'textarea' }], h || { city_id: cityId || cityOfHere()?.id, currency: trip().home_currency }, async v => {
    if (stay && toMin(v.departure_at) <= toMin(v.arrival_at)) return 'Check-out must be after check-in.';
    const n = { ...(h || { id: uid(), trip_id: tripId }), ...v }; if (!h) n.tz = by('cities', n.city_id)?.tz;
    if (h && v.address !== h.address) n.lat = n.lng = null; // the old map point no longer fits
    const st = !stay && v.checkin_target && steps().find(s => s.entity_id === id && s.role === 'depart' && s.planned_at?.slice(0, 10) === v.checkin_target.slice(0, 10));
    await save({ hubs: [n], steps: st ? [{ ...st, planned_at: v.checkin_target }] : [] });
    if (stay) { const r = await replan(n.city_id); if (!r) await save({ steps: [{ id: uid(), trip_id: tripId, city_id: n.city_id, inner: true, role: 'stay', step_type: n.hub_type, entity_type: 'hub', entity_id: n.id, planned_at: n.arrival_at, order_index: steps().length, status: 'todo' }] }); }
    refreshSheets();
  });
}
function editPlace(id, cityId) {
  const p = id ? by('places', id) : null; if (!p && !cities().length) return toast('Add transport to a city first');
  form(p ? 'Edit ' + p.name : 'Add a place', [{ k: 'name', label: 'Name', req: true }, ...(p ? [] : [{ k: 'city_id', label: 'City', type: 'select', half: true, opts: cities().map(c => [c.id, c.city_name]) }]), { k: 'category', label: 'Kind', half: true, list: ['Landmark', 'Museum', 'Church', 'Viewpoint', 'Restaurant', 'Market', 'Event', 'Park'] }, { k: 'priority', label: 'Priority', type: 'select', half: true, opts: Object.entries(PRIO) }, { k: 'estimated_minutes', label: 'Minutes to allow', type: 'number', half: true }, { k: 'address', label: 'Address' }, { k: 'latlng', label: 'Map point', ph: '47.5027, 19.0344', hint: 'Optional. Long-press in Google Maps to copy it. Needed for walking times.' }, { k: 'open', label: 'Opens', type: 'hm', half: true }, { k: 'close', label: 'Closes', type: 'hm', half: true }, { k: 'opening_text', label: 'Opening hours note' }, { k: 'ticket_note', label: 'Ticket' }, { k: 'official_url', label: 'Website', type: 'url' }, { k: 'history_summary', label: 'Story', type: 'textarea' }, { k: 'notes', label: 'My notes', type: 'textarea' }],
    p ? { ...p, latlng: p.lat != null ? `${p.lat}, ${p.lng}` : '', open: p.hours?.daily?.[0], close: p.hours?.daily?.[1] } : { city_id: cityId || cityOfHere()?.id, priority: 'should', estimated_minutes: 30 }, async v => {
      const { latlng, open, close, ...r } = v, m = latlng.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/); if (latlng && !(m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180)) return 'The map point should look like 47.5027, 19.0344';
      if (!open !== !close) return 'Add both opening and closing time, or neither.';
      const n = { visit_status: 'saved', ...(p || { id: uid(), trip_id: tripId }), ...r, lat: m ? +m[1] : null, lng: m ? +m[2] : null, hours: open ? { ...p?.hours, daily: [open, close] } : p?.hours && !p.hours.daily ? p.hours : null };
      if (by('cities', n.city_id)?.manual) { await save({ places: [n] }); if (!p) await goNext(n.id); }
      else { await replan(n.city_id, [n]); if (!p) toast(steps().some(s => s.entity_id === n.id) ? `${n.name} added to your route` : `${n.name} saved. It does not fit the time you have, so it is under “If time allows”.`); }
      refreshSheets();
    });
}
function editHop(from, to) {
  const f = by('hubs', from) || by('places', from), t = by('hubs', to) || by('places', to), id = `${from}>${to}`, h = by('hops', id) || hop(f, t, mine('hops'));
  form('How will you go?', [{ k: 'mode', label: 'By', type: 'select', half: true, opts: [['', 'Not decided'], ...['walk', 'metro', 'tram', 'bus', 'train', 'car', 'taxi', 'transfer', 'transit', 'custom'].map(m => [m, MODE[m][0]])] }, { k: 'minutes', label: 'Minutes', type: 'number', half: true }, { k: 'depart_at', label: 'Leave at', type: 'dt' }, { k: 'text', label: 'Notes', type: 'textarea', ph: 'Driver, line number, meeting point…' }], h, async v => { await save({ hops: [{ id, trip_id: tripId, from_id: from, to_id: to, ...v }] }); refreshSheets(); }, { intro: `${f.name} to ${t.name}` });
}
const newPlan = () => form('New plan', [{ k: 'title', label: 'Name', req: true, ph: 'Italy 2027' }, { k: 'start_date', label: 'First day', type: 'date', half: true }, { k: 'end_date', label: 'Last day', type: 'date', half: true }, { k: 'origin', label: 'Starting from', def: 'Alexandria, Egypt' }, { k: 'home_currency', label: 'Currency', type: 'select', opts: CUR }], { home_currency: 'EGP' }, async v => {
  if (v.start_date && v.end_date && v.end_date < v.start_date) return 'The last day is before the first day.';
  const { origin, ...t } = v, n = { id: uid(), status: 'planned', notes: '', ...t }, h = { id: uid(), trip_id: n.id, hub_type: 'origin', name: origin, address: origin, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  tripId = n.id; await save({ trips: [n], ...(origin ? { hubs: [h], steps: [{ id: uid(), trip_id: n.id, step_type: 'origin', role: 'origin', entity_type: 'hub', entity_id: h.id, order_index: 0, status: 'reached', reached_at: 1 }] } : {}) }); toast(`${n.title} created`);
}, { submit: 'Create plan' });

const move = attempt(async (id, d) => {
  const l = steps(), i = l.findIndex(s => s.id === id), j = i + d, a = l[i], b = l[j]; if (!b) return;
  const fixed = s => !s.inner; if (fixed(a) || fixed(b)) return toast('Flights, buses and their stations keep their order. Edit their times instead.');
  l[i] = b; l[j] = a; await save({ steps: l.map((s, n) => ({ ...s, order_index: n, planned_at: s === a ? b.planned_at : s === b ? a.planned_at : s.planned_at })), cities: [{ ...by('cities', a.city_id), manual: true }] });
});
const removeSeg = attempt(async id => {
  const s = by('segments', id); if (!await ask(`Remove ${segTitle(s)}?`, 'Its stations are removed too when nothing else uses them. Photos and people stay in your memories.', 'Remove', true)) return;
  const l = steps(), i = l.findIndex(x => x.entity_id === id), del = [l[i]?.id], near = [l[i - 1], l[i + 1]], segs = mine('segments').filter(x => x.id !== id), hubsDel = [];
  for (const [k, n] of near.entries()) if (n?.entity_type === 'hub' && !n.inner && n.role !== 'origin') { const other = k ? l[i + 2] : l[i - 2]; if (other?.entity_type === 'segment') continue; del.push(n.id); if (!segs.some(x => x.from_hub_id === n.entity_id || x.to_hub_id === n.entity_id)) hubsDel.push(n.entity_id); }
  await save({ photos: orphans([id, ...hubsDel]), links: orphanLinks([id, ...hubsDel]) }, { steps: del.filter(Boolean), segments: [id], hubs: hubsDel, checks: S.checks.filter(c => c.segment_id === id).map(c => c.id) }); refreshSheets(); toast('Transport removed');
});
/** Keeps the name of what a memory belonged to when that thing leaves the plan. */
const orphans = ids => S.photos.filter(p => !p.stock && p.owner_type !== 'person' && ids.includes(p.owner_id)).map(p => ({ ...p, owner_label: nameOf(p.owner_type, get(p.owner_type, p.owner_id)), city_label: cityName(p.city_id) }));
const orphanLinks = ids => S.links.filter(l => ids.includes(l.entity_id)).map(l => ({ ...l, label: l.entity_type === 'segment' ? segLabel(get('segment', l.entity_id)) : nameOf(l.entity_type, get(l.entity_type, l.entity_id)) }));
const removeEntity = attempt(async (type, id) => {
  const e = get(type, id); if (!await ask(`Remove ${e.name}?`, 'It leaves your plan. Photos and people linked to it stay in your memories.', 'Remove', true)) return;
  await save({ photos: orphans([id]), links: orphanLinks([id]) }, { [TYPE_STORE[type]]: [id], steps: steps().filter(s => s.entity_id === id).map(s => s.id) }); refreshSheets(); toast(`${e.name} removed`);
});

/* ================= packing: one list of things, ticked again before every transfer ================= */
const PACK = [['Essentials', 'wallet'], ['Electronics', 'smartphone'], ['Clothes', 'shirt'], ['Accessories', 'umbrella'], ['Self care', 'bath'], ['Food and coffee', 'coffee']];
const packIcon = c => PACK.find(x => x[0] === c)?.[1] || 'package';
const items = () => mine('items').sort((a, b) => (a.order_index ?? 1e9) - (b.order_index ?? 1e9) || (a.created_at || '').localeCompare(b.created_at || ''));
const taking = () => items().filter(x => !x.gone);
const checkId = (seg, item) => `${seg}|${item}`;
const isPacked = (seg, item) => S.checks.some(c => c.id === checkId(seg, item));
const transfers = () => steps().filter(s => s.entity_type === 'segment').map(ent).filter(Boolean);
/** The transfer you are getting ready for: the first one still ahead of you. */
function nextTransfer() { const l = steps(), { here } = position(l), i = here ? l.findIndex(s => s.id === here.id) : -1; return ent(l.slice(i + 1).find(s => s.entity_type === 'segment' && s.status === 'todo')); }
const categories = list => { const o = PACK.map(x => x[0]), k = [...new Set(list.map(x => x.category))]; return [...o.filter(c => k.includes(c)), ...k.filter(c => !o.includes(c))]; };
function packCard(here, next) {
  const g = nextTransfer(), l = taking(); if (!g || !l.length) return '';
  const miss = l.filter(x => !isPacked(g.id, x.id)), soon = !here || here.role === 'origin' || ['checkout', 'luggage', 'depart', 'arrive'].includes(next?.role) || next?.entity_type === 'segment';
  return `<button class="after ${miss.length && soon ? 'hot' : ''}" type="button" data-act="pack" data-id="${g.id}"><span class="ph thumb ${miss.length ? '' : 'ok'}">${icon(miss.length ? 'list-checks' : 'check')}</span><span><span class="over">Checklist for ${esc(segLabel(g))}</span><b>${miss.length ? `${l.length - miss.length} of ${l.length} packed` : 'Everything is packed'}</b>${miss.length ? `<span class="meta">Still to pack: ${miss.slice(0, 3).map(x => `<bdi>${esc(x.name)}</bdi>`).join(', ')}${miss.length > 3 ? ` and ${miss.length - 3} more` : ''}</span>` : ''}</span>${icon('chevron-right')}</button>`;
}
function packRow(x, seg) {
  const on = seg && isPacked(seg, x.id), c = cover('item', x.id);
  return `<li class="item ${on ? 'on' : ''}">${seg && !x.gone ? `<button class="tick" type="button" role="checkbox" aria-checked="${on}" aria-label="${esc(x.name)}" data-act="tick" data-id="${x.id}" data-seg="${seg}">${icon(on ? 'check' : 'circle')}</button>` : ''}
  <button class="pic" type="button" data-act="${c ? 'photo' : 'changephoto'}" data-type="item" data-id="${c ? c.id : x.id}" aria-label="${c ? 'Enlarge photo of' : 'Add a photo of'} ${esc(x.name)}">${c ? pic(c.id) : icon('camera')}</button>
  <button class="what" type="button" data-act="open" data-type="item" data-id="${x.id}"><b dir="auto">${esc(x.name)}</b>${x.qty ? `<span class="meta" dir="auto">${esc(x.qty)}</span>` : x.ask ? `<span class="need">${esc(x.ask)}</span>` : ''}${x.note ? `<span class="warn" dir="auto">${esc(x.note)}</span>` : ''}</button></li>`;
}
function packPage(id) {
  let seg = by('segments', id)?.id || nextTransfer()?.id || transfers()[0]?.id || '', missing = false;
  const d = sheet(() => {
    const tr = transfers(); if (seg && !tr.some(g => g.id === seg)) seg = tr[0]?.id || '';
    const all = items(), l = taking(), done = l.filter(x => seg && isPacked(seg, x.id)).length, show = missing && seg ? l.filter(x => !isPacked(seg, x.id)) : l, gone = all.filter(x => x.gone);
    return `<div class="pad"><h1>Packing checklist</h1>${tr.length ? `<div class="filters"><label class="wide"><span>Before which transfer?</span><select data-pack="seg">${tr.map(g => `<option value="${g.id}" ${g.id === seg ? 'selected' : ''}>${esc(`${fmtDate(g.depart_at).slice(0, 5)} · ${segTitle(g)}`)}</option>`).join('')}</select></label></div>` : '<p class="meta">Add a flight, bus or train and each one gets its own checklist.</p>'}
    ${l.length && seg ? `<div class="prog"><progress max="${l.length}" value="${done}" aria-label="Things packed"></progress><b>${done === l.length ? 'Everything is packed. Have a good trip.' : `${done} of ${l.length} packed`}</b></div><label class="check"><input type="checkbox" data-pack="missing" ${missing ? 'checked' : ''}> Show only what is missing</label>` : ''}
    ${categories(show).map(c => { const m = l.filter(x => x.category === c), n = m.filter(x => seg && isPacked(seg, x.id)).length; return `<section class="cat"><div class="head"><h2>${icon(packIcon(c))}<bdi>${esc(c)}</bdi>${seg ? ` <span class="meta">${n}/${m.length}</span>` : ''}</h2></div><ul class="items">${show.filter(x => x.category === c).map(x => packRow(x, seg)).join('')}<li><button class="additem" type="button" data-act="additem" data-cat="${esc(c)}">${icon('plus')}<span>Add to <bdi>${esc(c)}</bdi></span></button></li></ul></section>`; }).join('')}
    ${all.length ? '' : '<p class="empty">Add the things you travel with once. Medora then asks you about them before every transfer.</p>'}
    <div class="row"><button class="btn dark" type="button" data-act="additem">${icon('plus')}Add an item</button></div>
    ${gone.length ? `<h2>Not coming along</h2><p class="meta">Used up or left at home. Medora does not ask about these.</p><ul class="items gone">${gone.map(x => packRow(x, '')).join('')}</ul>` : ''}</div>`;
  }, { cls: 'page', label: 'Packing checklist' });
  d.addEventListener('change', e => { const k = e.target.dataset?.pack; if (!k) return; if (k === 'seg') seg = e.target.value; else missing = e.target.checked; d.refresh(); $(`[data-pack="${k}"]`, d)?.focus(); });
}
const tick = attempt(async d => {
  const k = checkId(d.seg, d.id), on = isPacked(d.seg, d.id);
  await (on ? save({}, { checks: [k] }) : save({ checks: [{ id: k, trip_id: tripId, segment_id: d.seg, item_id: d.id, at: Date.now() }] }));
  refreshSheets(); [...document.querySelectorAll('.tick')].find(b => b.dataset.id === d.id)?.focus({ preventScroll: true });
});
function itemPage(x) {
  const c = cover('item', x.id), t = transfers();
  return `<div class="cover" data-dropto="item:${x.id}">${c ? `<button class="hero" type="button" data-act="photo" data-id="${c.id}" aria-label="Enlarge photo">${figure('item', x.id, '', true)}</button>` : figure('item', x.id)}</div><div class="pad"><p class="over"><bdi>${esc(x.category)}</bdi></p><h1 dir="auto">${esc(x.name)}</h1>${x.note ? `<p class="warn" dir="auto">${esc(x.note)}</p>` : ''}
  <dl>${rowInfo('Amount', esc(x.qty) || (x.ask ? `<span class="need">${esc(x.ask)}</span>` : ''))}${x.gone ? rowInfo('Status', 'Not coming along') : t.map(g => rowInfo(`${fmtDate(g.depart_at).slice(0, 5)} ${esc(segLabel(g))}`, isPacked(g.id, x.id) ? 'Packed' : 'Not ticked')).join('')}</dl>
  <div class="row"><button class="btn dark" type="button" data-act="edititem" data-id="${x.id}">${icon('pencil')}Edit</button><button class="btn quiet" type="button" data-act="changephoto" data-type="item" data-id="${x.id}">${icon('camera')}${c ? 'Change photo' : 'Add photo'}</button><button class="btn quiet" type="button" data-act="goneitem" data-id="${x.id}">${x.gone ? 'Take it along again' : 'Used up or left at home'}</button><button class="btn quiet" type="button" data-act="delitem" data-id="${x.id}">${icon('trash-2')}Delete</button></div></div>`;
}
function editItem(id, cat) {
  const x = id ? by('items', id) : null;
  form(x ? 'Edit ' + x.name : 'Add an item', [{ k: 'name', label: 'Item', req: true }, { k: 'qty', label: 'Amount', half: true, ph: '3 sets, €200…' }, { k: 'category', label: 'Category', half: true, req: true, list: [...new Set([...PACK.map(p => p[0]), ...items().map(i => i.category)])], ph: 'Pick or type a new one' }, ...(x ? [] : [{ k: 'photo', label: 'Photo', type: 'files', one: true }]), { k: 'note', label: 'Note' }], x || { category: cat || '' }, async v => {
    const { photo, ...r } = v, known = [...PACK.map(p => p[0]), ...items().map(i => i.category)].find(c => sameName(c, r.category)), n = { ...(x || { id: uid(), trip_id: tripId, created_at: new Date().toISOString() }), ...r, category: known || r.category };
    await save({ items: [n] }); refreshSheets(); toast(x ? 'Saved' : `${n.name} is on your list`); if (photo?.length) await addPhotos(photo, 'item', n.id, { is_cover: true });
  }, { submit: x ? 'Save' : 'Add item' });
}
const goneItem = attempt(async id => { const x = by('items', id); await save({ items: [{ ...x, gone: !x.gone }] }); refreshSheets(); toast(x.gone ? `${x.name} is back on your checklists` : `${x.name} is off your checklists`); });
const delItem = attempt(async (id, el) => {
  const x = by('items', id), ph = S.photos.filter(p => p.owner_type === 'item' && p.owner_id === id).map(p => p.id); if (!await ask(`Delete ${x.name}?`, `It leaves every checklist${ph.length ? ', and its photo is deleted' : ''}. If you only used it up, choose “Used up or left at home” instead.`, 'Delete', true)) return;
  await save({}, { items: [id], checks: S.checks.filter(c => c.item_id === id).map(c => c.id), photos: ph, files: ph }); dropUrls(ph); el.closest('dialog')?.close(); refreshSheets(); toast(`${x.name} deleted`);
});

/* ================= resets, backup, files ================= */
const resetActivity = attempt(async () => {
  if (!await ask('Reset activity?', 'Clears visited, found, arrived and packed marks and starts the journey again. Your plan, packing list, photos and people stay.', 'Reset activity')) return;
  const back = snapshot(), ticks = mine('checks'), undo = async () => { await back(); await save({ checks: ticks }); refreshSheets(); }, pl = mine('places').map(({ visited_at, ...p }) => ({ ...p, visit_status: 'saved' }));
  await save({ places: pl, steps: mine('steps').map(s => ({ ...s, status: s.role === 'origin' ? 'reached' : 'todo', reached_at: s.role === 'origin' ? 1 : null })), cities: cities().map(c => ({ ...c, manual: false })) }, { checks: ticks.map(c => c.id) });
  for (const c of cities()) await replan(c.id); toast('Activity reset', undo);
});
const resetPlan = attempt(async () => {
  if (!await ask(`Delete the plan “${trip().title}”?`, 'This deletes its flights, buses, stays, places and route, and it cannot be undone. Your packing list, your own photos and the people you met are kept.', 'Delete the plan', true)) return;
  const ids = s => mine(s).map(x => x.id), all = [...ids('places'), ...ids('hubs'), ...ids('segments'), ...ids('cities')], stock = S.photos.filter(p => p.stock && p.trip_id === tripId).map(p => p.id);
  await save({ photos: orphans(all).concat(S.photos.filter(p => !p.stock && p.trip_id === tripId && !all.includes(p.owner_id)).map(p => ({ ...p, city_label: cityName(p.city_id) }))), links: orphanLinks(all) }, { places: ids('places'), hubs: ids('hubs'), segments: ids('segments'), cities: ids('cities'), steps: ids('steps'), hops: ids('hops'), checks: ids('checks'), photos: stock, files: stock });
  dropUrls(stock); toast('Plan deleted. Photos and people are kept.');
});
const deleteTrip = attempt(async () => {
  const t = trip(), n = S.photos.filter(p => !p.stock && p.trip_id === tripId).length; if (!await ask(`Delete “${t.title}” completely?`, `This deletes the plan, its packing list${n ? ` and its ${n} photo${n > 1 ? 's' : ''}` : ''} for good. People stay in your list. Make a backup first if you are not sure.`, 'Delete everything', true)) return;
  const ids = s => mine(s).map(x => x.id), ph = ids('photos'), keep = orphanLinks([...ids('places'), ...ids('hubs'), ...ids('segments')]), id = tripId, del = Object.fromEntries(['cities', 'hubs', 'segments', 'places', 'steps', 'hops', 'photos', 'items', 'checks'].map(s => [s, ids(s)]));
  tripId = S.trips.find(x => x.id !== id)?.id || null; await save({ links: keep }, { ...del, trips: [id], files: ph }); dropUrls(ph); toast(`${t.title} deleted`);
});
const backup = attempt(async () => {
  toast('Preparing your backup…');
  const data = {}; for (const s of db.STORES) data[s] = S[s];
  const blob = await db.pack(data, 'backup', S.photos.map(p => p.id)), d = new Date(), z = n => String(n).padStart(2, '0'), name = `medora-backup-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}.medora`, f = new File([blob], name, { type: 'application/octet-stream' }), stamp = new Date().toISOString();
  const ready = sheet(() => `<h2>Your backup is ready</h2><p>${esc(name)}, ${(blob.size / 1048576).toFixed(1)} MB. It holds everything, including phone numbers and photos, and is not locked with a password. Keep it somewhere private.</p><div class="row end"><button class="btn quiet" type="button" data-act="close">Not now</button><button class="btn dark" type="button" id="keep">${icon('download')}Save the file</button></div>`, { cls: 'form small', label: 'Backup' });
  $('#keep', ready).onclick = async () => {
    if (ios && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch (x) { if (x.name === 'AbortError') return; toast(problem(x)); return; } }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    localStorage.setItem('medora.backup', stamp); ready.close(); draw(); toast('Backup file handed over. Check that it is where you want it.');
  };
});
const openFile = attempt(async file => {
  toast('Opening…'); const x = await db.unpack(file), t = x.data.trips || [], known = t.filter(a => by('trips', a.id)), names = t.map(a => a.title).join(', '), full = x.kind === 'backup';
  if (full && S.trips.length && !await ask('Restore this backup?', `Made ${dt(x.made_at.slice(0, 16))}. It holds ${names || 'no trips'}. Anything also on this phone goes back to how it was in the backup. Newer photos and people stay.`, 'Restore')) return;
  // a trip file only adds what is missing, so it can never undo your progress
  const put = {}, has = new Set(S.photos.map(p => p.id)), tripsHere = new Set(known.map(a => a.id));
  for (const s of db.STORES) put[s] = (x.data[s] || []).filter(r => r && typeof r.id === 'string' && (full || !(tripsHere.has(r.trip_id) && s === 'steps' && S.steps.some(q => q.trip_id === r.trip_id)) && !by(s, r.id)));
  const need = x.files.filter(f => put.photos.some(p => p.id === f.id) && !(has.has(f.id)));
  for (let i = 0; i < need.length; i++) { await db.write({ put: { files: [await x.read(need[i])] } }); if (i % 10 === 9) toast(`Opening photos, ${i + 1} of ${need.length}…`); }
  const del = full ? Object.fromEntries(['steps', 'checks'].map(k => [k, S[k].filter(s => t.some(a => a.id === s.trip_id)).map(s => s.id)])) : {};
  if (t.length) tripId = t[0].id; await save(put, del); navigator.storage?.persist?.();
  toast(Object.values(put).some(a => a.length) ? `${names} is on this phone` : 'Everything in this file is already here');
});
$('#open').onchange = e => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; };

function manage() {
  const b = (act, ic, label, sub = '') => `<button type="button" data-act="${act}" data-then="close">${icon(ic)}<span>${label}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
  sheet(() => `<div class="pad"><h2>Manage</h2><div class="menu">${b('pack', 'list-checks', 'Packing checklist', `${taking().length} things`)}${b('people', 'users', 'People I met', `${S.people.length} saved`)}${b('photos', 'camera', 'Photos')}${b('story', 'book-open', 'Trip story')}</div><div class="menu">${b('addtransport', 'plane', 'Add transport')}${b('addstay', 'bed-double', 'Add stay')}${b('addplace', 'landmark', 'Add place')}${b('edit', 'pencil', editing ? 'Finish editing' : 'Edit plan')}${b('newplan', 'plus', 'New plan')}</div><div class="menu">${b('backup', 'download', 'Back up to a file', 'Your only copy is on this phone')}${b('openfile', 'upload', 'Open a trip or backup file')}</div><div class="menu">${b('resetactivity', 'rotate-ccw', 'Reset activity', 'Clears visited and arrived marks only')}${b('resetplan', 'trash-2', 'Reset plan', 'Deletes the itinerary, keeps memories')}${b('deletetrip', 'trash-2', 'Delete this trip')}</div></div>`, { label: 'Manage' });
}

/* ================= wiring ================= */
const A = {
  close: (d, el) => el.closest('dialog').close(), manage, open: d => openEntity(d.type, d.id), about: d => about(d.id), arrived: d => arrived(d.id),
  found: d => setStatus(d.id, 'found'), visited: d => setStatus(d.id, 'visited'), skip: d => setStatus(d.id, 'skipped'), closed: d => setStatus(d.id, 'closed'), gonext: d => goNext(d.id), imhere: d => goNext(d.id, true),
  addphoto: d => pickPhoto(d.type, d.id, d.type === 'person' ? together(S.links.find(l => l.person_id === d.id)) : {}), changephoto: d => pickPhoto(d.type, d.id, { is_cover: true }, true), together: d => pickPhoto('person', d.id, together(S.links.filter(l => l.person_id === d.id).at(-1))), profilephoto: d => pickPhoto('person', d.id, { kind: 'profile', is_cover: true }, true), photo: d => viewPhoto(d.id),
  editphoto: d => { const p = by('photos', d.id); form('Photo details', [{ k: 'caption', label: 'Caption' }, { k: 'taken_at', label: 'Taken', type: 'dt' }, { k: 'note', label: 'Note', type: 'textarea' }], p, async v => { await save({ photos: [{ ...p, ...v }] }); refreshSheets(); }); },
  mainphoto: attempt(async d => { const p = by('photos', d.id); await save({ photos: S.photos.filter(x => x.owner_id === p.owner_id && x.is_cover).map(x => ({ ...x, is_cover: false })).filter(x => x.id !== p.id).concat({ ...p, is_cover: true }) }); refreshSheets(); toast('Main photo set'); }),
  delphoto: attempt(async (d, el) => { if (!await ask('Delete this photo?', 'It is deleted from Medora for good. A copy in your phone’s own gallery is not touched.', 'Delete', true)) return; await save({}, { photos: [d.id], files: [d.id] }); dropUrls([d.id]); el.closest('dialog')?.close(); refreshSheets(); }),
  addperson: d => addPerson(d.type, d.id), editperson: d => editPerson(d.id), people: () => peoplePage(), photos: photosPage, story: storyPage,
  metagain: d => { const [f, v] = linkFields(); form('We met again', f.fields, v, async x => { await save({ links: [linkFrom(x, d.id)] }); refreshSheets(); }); },
  delperson: attempt(async (d, el) => { const p = by('people', d.id), ph = S.photos.filter(x => x.owner_type === 'person' && x.owner_id === d.id).map(x => x.id); if (!await ask(`Delete ${p.name}?`, `This deletes their details${ph.length ? ` and ${ph.length} photo${ph.length > 1 ? 's' : ''}` : ''} for good.`, 'Delete', true)) return; await save({}, { people: [d.id], links: S.links.filter(l => l.person_id === d.id).map(l => l.id), photos: ph, files: ph }); dropUrls(ph); el.closest('dialog')?.close(); refreshSheets(); }),
  addtransport: addTransport, addstay: () => editHub(), addplace: d => editPlace(null, d.id), editplace: d => editPlace(d.id), edithub: d => editHub(d.id), editseg: d => editSeg(d.id), edithop: d => editHop(d.from, d.to), delplace: d => removeEntity('place', d.id), delhub: d => removeEntity('hub', d.id), delseg: d => removeSeg(d.id),
  edit: () => { editing = !editing; draw(); if (editing) $('.journey')?.scrollIntoView(); }, up: d => move(d.id, -1), down: d => move(d.id, 1), replan: attempt(async d => { const u = snapshot(); await replan(d.id); toast('Route updated', u); }),
  remove: attempt(async d => { const s = by('steps', d.id); if (s.entity_type === 'segment') return removeSeg(s.entity_id); if (!s.inner) return toast('This station belongs to a flight, bus or train. Remove that instead.'); const u = snapshot(); await save({ cities: [{ ...by('cities', s.city_id), manual: true }] }, { steps: [s.id] }); toast('Removed from the route', u); }),
  pack: d => packPage(d.id), tick, additem: d => editItem(null, d.cat), edititem: d => editItem(d.id), goneitem: d => goneItem(d.id), delitem: (d, el) => delItem(d.id, el),
  newplan: newPlan, resetactivity: resetActivity, resetplan: resetPlan, deletetrip: deleteTrip, backup, openfile: () => $('#open').click(), update: () => waitingSW?.postMessage('update')
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const { act, then } = el.dataset; if (el.closest('summary')) e.preventDefault();
  if (then === 'close') el.closest('dialog').close(); A[act]?.({ ...el.dataset }, el);
});
document.addEventListener('change', e => { if (e.target.id === 'trip') { tripId = e.target.value; editing = false; draw(); window.scrollTo(0, 0); } });
for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, e => {
  if (!e.dataTransfer?.types.includes('Files')) return; e.preventDefault();
  const z = e.target.closest?.('[data-dropto],[data-drop]'); document.querySelectorAll('.over-drop').forEach(x => x.classList.remove('over-drop'));
  if (t === 'dragover') return z?.classList.add('over-drop');
  if (t !== 'drop') return; const files = [...e.dataTransfer.files];
  if (z?.dataset.dropto) { const [type, id] = z.dataset.dropto.split(':'); addPhotos(files.filter(f => f.type.startsWith('image/')), type, id, type === 'person' ? together(S.links.filter(l => l.person_id === id).at(-1)) : {}); }
  else if (z) { const i = $('input', z), dtf = new DataTransfer(); files.slice(0, i.multiple ? 99 : 1).forEach(f => dtf.items.add(f)); i.files = dtf.files; i.dispatchEvent(new Event('change', { bubbles: true })); }
  else if (files[0]?.name.endsWith('.medora')) openFile(files[0]);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.trips && !document.querySelector('dialog')) draw(); });

(async () => {
  try {
    const sprite = await fetch('icons.svg').then(x => x.text()).catch(() => ''), box = document.createElement('div');
    box.hidden = true; box.innerHTML = sprite; document.body.append(box);
    await db.open(); const all = await db.loadAll(); S = all; tripId = localStorage.getItem('medora.trip'); if (!trip()) tripId = S.trips[0]?.id || null; draw();
  } catch (x) { console.error(x); $('#app').innerHTML = `<section class="welcome"><h1>Medora could not open its storage</h1><p>${esc(problem(x))}</p><p>Private browsing blocks storage. Open Medora in a normal window or from your Home Screen.</p></section>`; return; }
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange', () => had && location.reload());
    const r = await navigator.serviceWorker.register('sw.js').catch(() => null); if (!r) return;
    const offer = w => { waitingSW = w; const t = $('#toast'); t.innerHTML = '<span>A new version of Medora is ready.</span><button type="button" data-act="update">Update</button>'; t.showPopover(); };
    if (r.waiting && had) offer(r.waiting); r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => w.state === 'installed' && had && offer(w)); });
  }
})();
