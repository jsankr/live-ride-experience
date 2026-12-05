// Writes the dense-traffic detector logs (test/wrongside-crowd.mjs) with the web tracker's alerts,
// for the phone app's parity test (ridelens-app test/fixtures/crowd_watch_logs.json.gz).
//   node scripts/make-crowd-fixture.mjs <out.json.gz>
import { crowdRun, NEW } from '../test/wrongside-crowd.mjs';
import { replayWatchLog } from '../public/js/wrongside-watch.js';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const scenes = []; let seed = 100;
const OLDOPTS = { lowScore: null, motionCompensation: false };
for (const own of [20, 30, 40]) for (const lateral of [-0.8, -1.6]) for (const cls of ['motorcycle', 'car']) {
  const log = [];
  crowdRun({ seed: seed++, own, wrongSide: { cls, other: 20, lateral }, traffic: 4, sway: 1.5, pitch: 1, warmup: 15, duration: 12, ...NEW, log });
  const now = replayWatchLog(log).alerts.map((a) => [a.t, a.trackId]);
  const oldLog = log.map((e) => ({ ...e, det: e.det.filter((d) => d[1] >= 0.25) }));
  const old = replayWatchLog(oldLog, OLDOPTS).alerts.map((a) => [a.t, a.trackId]);
  scenes.push({ name: `${cls} ${own} km/h lateral ${lateral}`, alerts: now, oldAlerts: old, log });
}
const json = JSON.stringify({ about: 'test/wrongside-crowd.mjs scenes (1.5° sway, ±1° nod, 4 vehicles), replayed by the web tracker', scenes });
writeFileSync(process.argv[2], gzipSync(json, { level: 9 }));
console.log('scenes', scenes.length, 'json', (json.length / 1e6).toFixed(2), 'MB; caught new', scenes.filter((s) => s.alerts.length).length, 'old', scenes.filter((s) => s.oldAlerts.length).length);
console.log(scenes.map((s) => `${s.name}: ${JSON.stringify(s.alerts)} old ${JSON.stringify(s.oldAlerts)}`).join('\n'));
