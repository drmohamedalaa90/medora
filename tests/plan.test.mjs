// Run: node --test tests/plan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, parseDate, parseTime, fmtDate, hop, planCity, buildTransport, position, sun, toMin, dayOf, openOn } from '../js/plan.js';

const BP = 'Europe/Budapest', at = s => toMin(s);
test('flight times count time zones', () => {
  assert.equal(duration('2026-12-27T20:20', 'Africa/Cairo', '2026-12-27T22:55', BP), 215);
  assert.equal(duration('2027-01-01T16:25', 'Europe/Bratislava', '2027-01-01T19:35', 'Europe/Athens'), 130);
  assert.equal(duration('2027-01-03T00:50', 'Europe/Athens', '2027-01-03T02:55', 'Africa/Cairo'), 125);
  assert.equal(duration('2026-12-29T12:30', BP, '2026-12-29T11:00', BP), null);
});
test('dates are DD/MM/YYYY and impossible ones are refused', () => {
  assert.equal(parseDate('27/12/2026'), '2026-12-27'); assert.equal(parseDate('31/02/2027'), null); assert.equal(parseDate('12/27/2026'), null);
  assert.equal(fmtDate('2027-01-03T02:55'), '03/01/2027'); assert.equal(parseTime('24:00'), null); assert.equal(parseTime('9:05'), '09:05');
});
test('winter sunset in Budapest is about 16:00', () => { const s = sun('2026-12-28', 47.5, 19.04, BP); assert.ok(Math.abs(s.set - 959) < 8, String(s.set)); assert.ok(Math.abs(s.rise - 451) < 8, String(s.rise)); });
test('a saved move wins over an estimate, both ways', () => {
  const a = { id: 'a', lat: 47.5, lng: 19.05 }, b = { id: 'b', lat: 47.504, lng: 19.05 };
  assert.equal(hop(a, b).mode, 'walk'); assert.equal(hop(b, a, [{ from_id: 'a', to_id: 'b', mode: 'tram', minutes: 8 }]).mode, 'tram');
  assert.equal(hop(a, { id: 'c' }).minutes, null);
});
const trip = { id: 't' };
test('one flight makes airport, flight, airport and never duplicates a terminal', () => {
  const A = { name: 'Bratislava Airport', code: 'BTS' }, B = { name: 'Athens International Airport', code: 'ATH' }, C = { name: 'Cairo', code: 'CAI' };
  const r = buildTransport(trip, { mode: 'flight', depart_at: '2027-01-01T16:25', arrive_at: '2027-01-01T19:35' }, A, B, [], []);
  assert.deepEqual(r.steps.map(s => s.step_type), ['airport', 'flight', 'airport']);
  const n = buildTransport(trip, { mode: 'flight', depart_at: '2027-01-03T00:50', arrive_at: '2027-01-03T02:55' }, B, C, r.hubs, r.steps);
  assert.equal(n.hubs.length, 1, 'Athens airport is reused'); assert.deepEqual(n.steps.map(s => s.step_type), ['airport', 'flight', 'airport', 'airport', 'flight', 'airport']);
});
test('a bus change shares the middle station', () => {
  const r = buildTransport(trip, { mode: 'bus', depart_at: '2026-12-30T21:45', arrive_at: '2026-12-31T03:15' }, { name: 'Zagreb' }, { name: 'Vienna Erdberg' }, [], []);
  const n = buildTransport(trip, { mode: 'bus', depart_at: '2026-12-31T05:00', arrive_at: '2026-12-31T06:15' }, { name: 'vienna  erdberg' }, { name: 'Most SNP' }, r.hubs, r.steps);
  assert.deepEqual(n.steps.map(s => s.step_type), ['bus_station', 'bus', 'bus_station', 'bus', 'bus_station']);
});
test('a ride added out of order lands in the right place', () => {
  const r = buildTransport(trip, { mode: 'bus', depart_at: '2027-02-05T10:00', arrive_at: '2027-02-05T12:00' }, { name: 'B' }, { name: 'C' }, [], []);
  const n = buildTransport(trip, { mode: 'train', depart_at: '2027-02-01T10:00', arrive_at: '2027-02-01T12:00' }, { name: 'A' }, { name: 'B rail' }, r.hubs, r.steps);
  assert.deepEqual(n.steps.map(s => s.step_type), ['train_station', 'train', 'train_station', 'bus_station', 'bus', 'bus_station']);
});
const P = (id, lat, o = {}) => ({ id, lat, lng: 19.05, priority: 'must', estimated_minutes: 30, ...o }), start = { id: 's', lat: 47.5, lng: 19.05 };
const plan = o => planCity({ start, tz: BP, arrival: at('2026-12-28T09:00'), t: at('2026-12-28T09:00'), ...o });
test('nothing is planned that would miss the bus', () => {
  const end = { t: at('2026-12-28T11:00'), loc: start }, r = plan({ places: [1, 2, 3, 4, 5, 6].map(i => P('p' + i, 47.5 + i * .002)), end });
  for (const s of r.steps) assert.ok(s.t + 30 <= end.t); assert.ok(r.left.length > 0);
});
test('closed places and closed days are respected', () => {
  const m = P('m', 47.501, { hours: { daily: ['10:00', '17:00'], wd: { 1: null } } }), r = plan({ places: [m], end: { t: at('2026-12-29T20:00'), loc: start } });
  assert.equal(dayOf(r.steps[0].t), '2026-12-29'); assert.equal(openOn(m, '2026-12-28'), null);
});
test('daylight places are not optional extras after dark; evening places wait for dusk', () => {
  const r = plan({ t: at('2026-12-28T15:30'), places: [P('hill', 47.501, { light: 'day', priority: 'optional', estimated_minutes: 40 }), P('eye', 47.502, { light: 'evening' })], end: { t: at('2026-12-28T21:00'), loc: start } });
  const eye = r.steps.find(s => s.entity.id === 'eye'); assert.ok(eye.t >= at('2026-12-28T15:55'));
});
test('the bag is collected before the bus', () => {
  const stay = { id: 'h', lat: 47.501, lng: 19.05, arrival_at: '2026-12-27T15:00', departure_at: '2026-12-28T11:00' }, r = plan({ t: at('2026-12-28T08:30'), stay, checkedIn: true, start: stay, places: [P('a', 47.503)], end: { t: at('2026-12-28T18:00'), loc: start } });
  assert.deepEqual(r.steps.map(s => s.role), ['checkout', 'place', 'luggage']);
});
test('position follows the latest arrival, and skipped steps are passed over', () => {
  const s = [['a', 'reached', 1], ['b', 'skipped'], ['c', 'todo'], ['d', 'todo']].map(([id, status, reached_at], order_index) => ({ id, status, reached_at, order_index })), p = position(s);
  assert.equal(p.here.id, 'a'); assert.equal(p.next.id, 'c'); assert.equal(p.after.id, 'd');
});
