// Fuel from Valam360: its "Export for RideLens" file (the bike's fill-ups) gives this app the
// bike's real mileage and cost per km, so each ride shows the fuel it used and what it cost,
// from the ride's own distance. Same full-to-full method as Valam360 (src/fuelui.js stats),
// so both apps show the same km/L. DOM-free (tested in Node); stored in this browser only.

// The export file, checked: { vehicle, fillUps } or an Error with a reason a rider can act on.
export function parseFuelExport(text) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('Not a JSON file'); }
  if (!j || j.format !== 'valam360-fuel') throw new Error('Not a Valam360 fuel export (use Fuel log → Export for RideLens in Valam360)');
  if (j.version > 1) throw new Error('Made by a newer Valam360: update RideLens');
  const fillUps = (Array.isArray(j.fillUps) ? j.fillUps : [])
    .map((f) => ({ date: String(f.date || ''), odo: Number(f.odo), qty: Number(f.qty), price: Number(f.price), total: Number(f.total), full: !!f.full, station: String(f.station || '').slice(0, 60), grade: String(f.grade || '').slice(0, 20) }))
    .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.date) && f.odo > 0 && f.qty > 0);
  if (!fillUps.length) throw new Error('The file has no fill-ups');
  const v = j.vehicle || {};
  return { vehicle: { name: String(v.name || 'Vehicle').slice(0, 40), kind: String(v.kind || ''), fuel: String(v.fuel || 'Petrol'), unit: ['L', 'kg', 'kWh'].includes(v.unit) ? v.unit : 'L', reg: String(v.reg || '').slice(0, 15), grade: String(v.grade || '').slice(0, 20) }, fillUps, importedAt: Date.now(), exportedAt: j.exportedAt || null };
}

// Full-to-full: distance between two full fills ÷ fuel added after the first (partials count
// towards the next full one); cost per km the same way.
export function fuelStats(fillUps) {
  const L = [...fillUps].filter((x) => x.odo > 0 && x.qty > 0).sort((a, b) => a.odo - b.odo || a.date.localeCompare(b.date));
  const segs = []; let lastFull = -1, fuel = 0, cost = 0;
  L.forEach((x, i) => {
    if (lastFull >= 0) { fuel += x.qty; cost += x.total || 0; }
    if (x.full) {
      if (lastFull >= 0 && fuel > 0) { const dist = x.odo - L[lastFull].odo; if (dist > 0) segs.push({ date: x.date, dist, fuel, cost, eff: dist / fuel, cpk: cost / dist }); }
      lastFull = i; fuel = 0; cost = 0;
    }
  });
  const dist = segs.reduce((a, s) => a + s.dist, 0), f = segs.reduce((a, s) => a + s.fuel, 0), c = segs.reduce((a, s) => a + s.cost, 0);
  const byDate = [...fillUps].sort((a, b) => a.date.localeCompare(b.date));
  return { segs, avgEff: f ? dist / f : null, cpk: dist ? c / dist : null, lastPrice: byDate.length ? byDate[byDate.length - 1].price : null, lastDate: byDate.length ? byDate[byDate.length - 1].date : null };
}

// Fuel a ride used and what it cost: its distance at the bike's average mileage and cost per km.
// null until the log has two full-tank fill-ups (no mileage yet).
export function rideFuel(km, stats) {
  if (!stats?.avgEff || !(km > 0)) return null;
  return { used: km / stats.avgEff, cost: stats.cpk != null ? km * stats.cpk : null };
}

const KEY = 'ridelens.fuel';
export function loadFuel(storage = globalThis.localStorage) { try { const j = JSON.parse(storage?.getItem(KEY) || 'null'); return j?.fillUps?.length ? j : null; } catch { return null; } }
export function saveFuel(log, storage = globalThis.localStorage) { try { if (log) storage.setItem(KEY, JSON.stringify(log)); else storage.removeItem(KEY); } catch { /* private mode: kept for this visit only */ } }
