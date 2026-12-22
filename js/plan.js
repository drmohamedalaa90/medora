// Pure trip logic: times, distances, automatic terminals and the route planner.
// Nothing here touches the screen or storage, so it runs in tests as well.

export const uid = () => crypto.randomUUID();
const pad = n => String(n).padStart(2, '0');

/* ---------- time: values are local wall-clock strings, 2026-12-27T20:20 ---------- */
export const toMin = s => s ? Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10), +(s.slice(11, 13) || 0), +(s.slice(14, 16) || 0)) / 60000 : null;
export const fromMin = m => new Date(Math.round(m) * 60000).toISOString().slice(0, 16);
export const dayOf = m => fromMin(m).slice(0, 10);
export const at = (day, hm) => toMin(`${day}T${hm}`);
export const addDays = (day, n) => dayOf(at(day, '00:00') + n * 1440);
export const fmtDate = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
export const fmtTime = s => s && s.length > 10 ? s.slice(11, 16) : '';
export const fmtMins = m => m == null ? '' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${pad(Math.round(m % 60))} min` : ''}`;

export function parseDate(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${pad(m[2])}-${pad(m[1])}`, d = new Date(iso + 'T00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
export function parseTime(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  return m && +m[1] < 24 && +m[2] < 60 ? `${pad(m[1])}:${m[2]}` : null;
}
export function tzOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(ms).map(x => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000 - Math.floor(ms / 60000);
}
/** Real minutes between two local times that may be in different time zones. */
export function duration(dep, depTz, arr, arrTz) {
  if (!dep || !arr) return null;
  const abs = (s, tz) => { const m = toMin(s); return tz ? m - tzOffset(m * 60000 - tzOffset(m * 60000, tz) * 60000, tz) : m; };
  const d = abs(arr, arrTz) - abs(dep, depTz);
  return d >= 0 ? d : null;
}
export const nowIn = tz => { const n = Date.now(); return n / 60000 + (tz ? tzOffset(n, tz) : -new Date().getTimezoneOffset()); };

/** Sunrise and sunset in local minutes after midnight (good to a few minutes). */
export function sun(day, lat, lng, tz) {
  const noon = at(day, '12:00'), doy = (noon - at(day.slice(0, 4) + '-01-01', '12:00')) / 1440 + 1, r = Math.PI / 180;
  const b = 2 * Math.PI * (doy - 81) / 364, eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const dec = -23.44 * Math.cos(2 * Math.PI * (doy + 10) / 365) * r;
  const c = (Math.sin(-0.833 * r) - Math.sin(lat * r) * Math.sin(dec)) / (Math.cos(lat * r) * Math.cos(dec));
  if (Math.abs(c) > 1) return { rise: c > 1 ? 720 : 0, set: c > 1 ? 720 : 1440 };
  const h = Math.acos(c) / r * 4, mid = 720 - 4 * lng - eot + tzOffset(noon * 60000, tz || 'UTC');
  return { rise: Math.round(mid - h), set: Math.round(mid + h) };
}

/* ---------- moving between stops ---------- */
export function km(a, b) {
  if (a?.lat == null || b?.lat == null) return null;
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
/** Planning estimate for one move. A saved hop (typed in or curated) always wins. */
export function hop(a, b, hops = []) {
  if (!a || !b) return { mode: null, minutes: null };
  if (a.id === b.id) return { mode: 'walk', minutes: 0 };
  // the way back takes about as long, but its written directions would be wrong
  const back = hops.find(h => h.from_id === b.id && h.to_id === a.id);
  const s = hops.find(h => h.from_id === a.id && h.to_id === b.id) || (back && { mode: back.mode, minutes: back.minutes });
  if (s && (s.mode || s.minutes)) return s;
  const d = km(a, b);
  if (d == null) return { mode: null, minutes: null };
  const w = Math.max(1, Math.round(d * 1.3 / 4.6 * 60));
  if (w <= 25) return { mode: 'walk', minutes: w, estimate: true };
  if (d > 70) return { mode: null, minutes: null };
  return { mode: 'transit', minutes: Math.round(8 + d * 1.3 / 18 * 60), estimate: true };
}

/* ---------- opening hours ---------- */
/** hours = { daily:[open,close], wd:{0:[..]|null}, dates:{'2026-12-31':[..]|null} }; null means closed. */
export function openOn(p, day) {
  const h = p.hours;
  if (!h) return ['00:00', '23:59'];
  if (h.dates && day in h.dates) return h.dates[day];
  const wd = new Date(day + 'T12:00Z').getUTCDay();
  if (h.wd && wd in h.wd) return h.wd[wd];
  return h.daily === undefined ? ['00:00', '23:59'] : h.daily;
}

/* ---------- route planner ---------- */
export const BUFFER = { flight: 120, bus: 30, train: 20 };
const PRIO = { must: 0, should: 22, optional: 70 };

/**
 * Orders one city's sights around the hostel and the next fixed departure.
 * o = { t, start, arrival, places, stay, checkedIn, checkedOut, end:{ t, loc }, hops, tz }
 * Returns { steps:[{role, entity, t, minutes, note}], left:[place], leaveBy }
 */
export function planCity(o) {
  const H = (a, b) => hop(a, b, o.hops).minutes ?? 30;
  const steps = [], rest = o.places.filter(p => p.auto !== false), stay = o.stay;
  let t = o.t, loc = o.start, inn = !!o.checkedIn, out = !!o.checkedOut, cluster = o.cluster, placedToday = 0, ate = null, outings = 0;
  const checkin = stay?.arrival_at ? toMin(stay.arrival_at) : null, checkout = stay?.departure_at ? toMin(stay.departure_at) : null;
  const end = o.end, lastDay = end ? dayOf(end.t) : checkout != null ? dayOf(checkout) : dayOf(t + 1440 * 2);
  const homeward = from => !end ? 0 : stay && inn ? H(from, stay) + 10 + H(stay, end.loc) : H(from, end.loc);
  const lateArrival = o.arrival != null && t - at(dayOf(o.arrival), '00:00') >= 19 * 60;
  const arriveDay = o.arrival != null ? dayOf(o.arrival) : null;

  for (let guard = 0; guard < 200; guard++) {
    const day = dayOf(t), zero = at(day, '00:00');
    if (stay && !inn && t >= checkin) {
      const m = H(loc, stay); steps.push({ role: 'stay', entity: stay, t: t + m, minutes: m });
      t += m + 20; loc = stay; inn = true; cluster = null; continue;
    }
    const isCheckout = stay && inn && !out && checkout != null && day === dayOf(checkout) && t <= checkout;
    if (isCheckout && loc === stay) { steps.push({ role: 'checkout', entity: stay, t, minutes: 0 }); out = true; t += 15; }
    const late = lateArrival && day === arriveDay, dayEnd = zero + (late ? 22 * 60 + 30 : 21 * 60 + 30);
    const s = loc?.lat != null ? sun(day, loc.lat, loc.lng, o.tz) : { rise: 420, set: 1080 };
    const earliest = zero + (inn ? 510 : 450); let from = Math.max(t, earliest), meal = false;
    for (const [name, a, b] of [['lunch', 765, 960], ['dinner', 1110, 1260]]) if (ate !== day + name && placedToday && from >= zero + a && from < zero + b) { from += 45; meal = day + name; }
    let best = null;
    if (from < dayEnd && !(late && placedToday >= 2)) for (const p of rest) {
      const w = openOn(p, day); if (!w) continue;
      const open = at(day, w[0]), close = w[1] <= w[0] ? at(day, w[1]) + 1440 : at(day, w[1]), move = H(loc, p), len = p.estimated_minutes || 30;
      let arr = Math.max(from + move, open);
      if (p.light === 'day') arr = Math.max(arr, zero + s.rise);
      if (p.light === 'evening') arr = Math.max(arr, zero + s.set);
      const fin = arr + len;
      if (fin > close || fin > dayEnd) continue;
      if (end && fin + homeward(p) > end.t) continue;
      if (p.light === 'day' && arr > zero + s.set && (late || p.priority !== 'must' || day < lastDay)) continue;
      const wait = arr - from - move, slack = close - fin, dark = zero + s.set - fin;
      let score = move + wait * .8 + (PRIO[p.priority] ?? 22);
      if (p.cluster && p.cluster === cluster) score -= 15;
      if (slack < 90) score -= 12;
      if (p.light === 'day') score += dark < 0 ? 60 : dark < 90 ? -15 : 0;
      if (p.order != null) score += p.order * 3;
      if (!best || score < best.score) best = { p, score, arr, move, fin };
    }
    if (best) {
      const { p, arr, move, fin } = best;
      steps.push({ role: 'place', entity: p, t: arr, minutes: move, note: meal ? 'Leaves about 45 min to eat first' : undefined });
      rest.splice(rest.indexOf(p), 1); t = fin; loc = p; if (meal) ate = meal; cluster = p.cluster; placedToday++; if (out) outings++;
      continue;
    }
    // nothing more fits today
    if (stay && !inn && dayOf(checkin) === day && t < checkin && (!end || checkin < end.t)) { t = checkin; continue; }
    if (day >= lastDay) break;
    t = at(addDays(day, 1), '08:30'); placedToday = 0; cluster = null; if (stay && inn) loc = stay;
  }
  if (stay && inn && !out && checkout != null && end) { steps.push({ role: 'checkout', entity: stay, t: Math.min(checkout, end.t - H(stay, end.loc)), minutes: H(loc, stay) }); loc = stay; }
  else if (stay && out && outings && end) { const m = H(loc, stay); steps.push({ role: 'luggage', entity: stay, t: Math.max(t + m, end.t - H(stay, end.loc) - 15), minutes: m }); loc = stay; }
  else if (stay && out && end) { const c = steps.findLast(x => x.role === 'checkout'); if (c) c.t = Math.max(c.t, Math.min(checkout, end.t - H(stay, end.loc) - 10)); }
  return { steps, left: [...rest, ...o.places.filter(p => p.auto === false)], leaveBy: end ? end.t - H(loc, end.loc) : null };
}

/* ---------- automatic terminals ---------- */
const TERMINAL = { flight: 'airport', bus: 'bus_station', train: 'train_station' };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Returns an existing terminal instead of making a second one. */
export function findHub(hubs, type, h) {
  return hubs.find(x => x.hub_type === type && ((h.code && x.code && x.code.toUpperCase() === h.code.toUpperCase()) || (!(h.code && x.code) && norm(x.name) === norm(h.name))));
}
/** One flight/bus/train in, three linked steps out: departure terminal, ride, arrival terminal. */
export function buildTransport(trip, seg, from, to, hubs, steps) {
  const type = TERMINAL[seg.mode] || 'meeting_point', newHubs = [];
  const need = h => { let x = findHub([...hubs, ...newHubs], type, h); if (!x) { x = { id: uid(), trip_id: trip.id, hub_type: type, ...h }; newHubs.push(x); } return x; };
  const a = need(from), b = need(to);
  const segment = { ...seg, id: seg.id || uid(), trip_id: trip.id, from_hub_id: a.id, to_hub_id: b.id };
  const list = [...steps].sort((x, y) => x.order_index - y.order_index), T = toMin(seg.depart_at);
  let i = list.length;
  if (T != null) { i = list.findIndex(s => s.planned_at && toMin(s.planned_at) > T); if (i < 0) i = list.length; }
  // never cut into another ride's departure → ride → arrival chain
  while (i > 0 && i < list.length && (list[i - 1].entity_type === 'segment' || (list[i].entity_type === 'segment' && list[i - 1].role === 'depart'))) i++;
  const mk = (entity_type, entity_id, step_type, role, planned_at, city_id) => ({ id: uid(), trip_id: trip.id, entity_type, entity_id, step_type, role, planned_at, city_id, status: 'todo' });
  const add = [], prev = list[i - 1], next = list[i];
  // the same terminal is one stop only for a connection; coming back hours later is a new stop
  const near = (s, t) => !s.planned_at || !t || Math.abs(toMin(s.planned_at) - toMin(t)) <= 240;
  if (!(prev?.entity_id === a.id && prev.status !== 'skipped' && near(prev, seg.depart_at))) add.push(mk('hub', a.id, type, 'depart', T != null ? fromMin(T - (BUFFER[seg.mode] || 15)) : null, a.city_id));
  add.push(mk('segment', segment.id, seg.mode, 'ride', seg.depart_at, null));
  if (!(next?.entity_id === b.id && near(next, seg.arrive_at))) add.push(mk('hub', b.id, type, 'arrive', seg.arrive_at, b.city_id));
  list.splice(i, 0, ...add); list.forEach((s, n) => s.order_index = n);
  return { hubs: newHubs, segment, from: a, to: b, steps: list };
}

/* ---------- reading the journey ---------- */
export function position(steps) {
  const l = [...steps].sort((a, b) => a.order_index - b.order_index);
  const reached = l.filter(s => s.status === 'reached').sort((a, b) => (a.reached_at || 0) - (b.reached_at || 0) || a.order_index - b.order_index);
  const here = reached.at(-1) || null, i = here ? l.indexOf(here) : -1;
  const next = l.slice(i + 1).find(s => s.status === 'todo') || null;
  return { here, next, after: next ? l.slice(l.indexOf(next) + 1).find(s => s.status === 'todo') || null : null };
}
