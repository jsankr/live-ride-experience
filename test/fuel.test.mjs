import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFuelExport, fuelStats, rideFuel, loadFuel, saveFuel } from '../public/js/fuel.js';

const file = {
  format: 'valam360-fuel', version: 1, vehicle: { name: 'T120', kind: 'Bike', fuel: 'Petrol', unit: 'L', reg: 'TN09AB1234', grade: '95 RON' },
  fillUps: [
    { date: '2026-11-01', odo: 10000, qty: 12, price: 101, total: 1212, full: true, station: 'Indian Oil' },
    { date: '2026-11-08', odo: 10150, qty: 4, price: 102, total: 408, full: false, station: 'HPCL' },
    { date: '2026-11-15', odo: 10400, qty: 9, price: 102, total: 918, full: true, station: 'Indian Oil' },
  ],
};

test('a Valam360 export is read; anything else is refused with a reason', () => {
  const f = parseFuelExport(JSON.stringify(file));
  assert.equal(f.vehicle.name, 'T120'); assert.equal(f.vehicle.grade, '95 RON'); assert.equal(f.fillUps.length, 3);
  assert.throws(() => parseFuelExport('{"rides":[]}'), /Not a Valam360 fuel export/);
  assert.throws(() => parseFuelExport('not json'), /Not a JSON file/);
  assert.throws(() => parseFuelExport({ ...file, version: 2 }), /newer Valam360/);
  assert.throws(() => parseFuelExport({ ...file, fillUps: [] }), /no fill-ups/);
});

test('mileage and cost per km match Valam360 (full to full, partial counted)', () => {
  const s = fuelStats(parseFuelExport(file).fillUps);
  assert.ok(Math.abs(s.avgEff - 400 / 13) < 1e-9); // the same as Valam360's tests
  assert.ok(Math.abs(s.cpk - 1326 / 400) < 1e-9);
  assert.equal(s.lastPrice, 102); assert.equal(s.lastDate, '2026-11-15');
});

test('a ride: fuel used and cost from its own distance; nothing without a mileage yet', () => {
  const s = fuelStats(file.fillUps);
  const r = rideFuel(30.2, s);
  assert.ok(Math.abs(r.used - 30.2 / (400 / 13)) < 1e-9);
  assert.ok(Math.abs(r.cost - 30.2 * 1326 / 400) < 1e-9);
  assert.equal(rideFuel(30, fuelStats([file.fillUps[0]])), null);
  assert.equal(rideFuel(0, s), null);
});

test('kept in this browser; a broken store reads as nothing', () => {
  const mem = new Map(); const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  saveFuel(parseFuelExport(file), st); assert.equal(loadFuel(st).vehicle.name, 'T120');
  saveFuel(null, st); assert.equal(loadFuel(st), null);
  mem.set('ridelens.fuel', '{broken'); assert.equal(loadFuel(st), null);
});

test('the ride report shows a Fuel section only when a fuel log is linked', async () => {
  const { detailReportHtml, rideDetail } = await import('../public/js/ride-detail.js');
  const ride = { summary: { startT: 1, endT: 600001, distanceKm: 20 }, track: [], events: [] };
  const d = rideDetail(ride);
  assert.ok(!detailReportHtml(d).includes('<h2>Fuel</h2>'));
  const s = fuelStats(file.fillUps);
  d.fuel = { ...rideFuel(20, s), unit: 'L', vehicle: 'T120', eff: s.avgEff, cpk: s.cpk };
  const html = detailReportHtml(d);
  assert.match(html, /<h2>Fuel<\/h2>/); assert.match(html, /0\.65 L/); assert.match(html, /₹66/); assert.match(html, /30\.8 km\/L/);
});
