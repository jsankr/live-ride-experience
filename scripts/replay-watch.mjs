// Replays the wrong-side detector log of a ride (ride JSON export, or an analysis pack from
// Ride report → Analysis pack) through the tracker and prints what happened to every vehicle
// that came close on the rider's side: flagged, or the reason it was not.
//   node scripts/replay-watch.mjs RideLens_analysis_….json [--from 08:20 --to 08:25] [--set minGroundR2=0.8]
import { readFileSync } from 'node:fs';
import { replayWatchLog } from '../public/js/wrongside-watch.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !/^\d|=/.test(a));
if (!file) { console.error('usage: node scripts/replay-watch.mjs <ride or analysis JSON> [--from HH:MM --to HH:MM] [--set key=value ...]'); process.exit(1); }
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
const set = {}; args.forEach((a, i) => { if (args[i - 1] === '--set') { const [k, v] = a.split('='); set[k] = Number(v); } });
const j = JSON.parse(readFileSync(file, 'utf8'));
const ride = j.format === 'ridelens-analysis' ? j.ride : j;
const sessions = ride.watch || [];
const clock = (t) => new Date(t).toTimeString().slice(0, 8);
const at = (hm, base) => { if (!hm) return null; const d = new Date(base); const [h, m] = hm.split(':').map(Number); d.setHours(h, m, 0, 0); return d.getTime(); };
const from = at(opt('from'), ride.summary.startT), to = at(opt('to'), ride.summary.startT);
let total = 0;
for (const w of sessions) {
  const log = (w.log || []).filter((e) => (from == null || e.t >= from) && (to == null || e.t < to + 60000));
  if (!log.length) continue;
  total += log.length;
  const span = (log.at(-1).t - log[0].t) / 1000;
  console.log(`\nSession ${clock(log[0].t)}–${clock(log.at(-1).t)}: ${log.length} checks, ${(log.length / Math.max(1, span)).toFixed(1)}/s, ${Math.round(log.reduce((a, e) => a + e.ms, 0) / log.length)} ms each`);
  const dets = log.flatMap((e) => e.det); const by = {};
  for (const d of dets) by[d[0]] = (by[d[0]] || 0) + 1;
  console.log(`  detector boxes: ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
  const { alerts, tracks } = replayWatchLog(log, { keep: w.keep || 'left', ...set });
  for (const a of alerts) console.log(`  FLAGGED ${clock(a.t)} ${a.type} at ${a.distanceM} m, closing ${a.closingKmh} km/h, rider ${a.ownSpeedKmh} km/h`);
  // vehicles on our side that got within 30 m and were not flagged: their last decision
  const rows = [];
  for (const [id, list] of tracks) {
    const close = list.filter((x) => x.d != null && x.d <= 30 && x.lateralM != null && x.lateralM <= 0.2);
    const last = list.at(-1);
    if (last.reason === 'flagged' || (!close.length && !list.some((x) => ['uncertain road contact', 'unsteady approach', 'unsteady road approach', 'possible rear lamps', 'too few sightings', 'seen too briefly'].includes(x.reason)))) continue;
    const why = {}; for (const x of list) why[x.reason] = (why[x.reason] || 0) + 1;
    rows.push(`  #${id} ${clock(list[0].t)} ${last.cls}: ${Object.entries(why).map(([k, n]) => `${k} ×${n}`).join(', ')}${close.length ? ` · closest ${Math.min(...close.map((x) => x.d))} m, closing ${close.at(-1).closingKmh} km/h (needed ${close.at(-1).neededKmh}, sure ${close.at(-1).sureKmh})` : ''}`);
  }
  console.log(`  not flagged (${rows.length}):`); rows.slice(0, 200).forEach((r) => console.log(r));
}
if (!total) console.log('No detector log in this file (recorded by RideLens builds from 3 Dec 2026 on).');
