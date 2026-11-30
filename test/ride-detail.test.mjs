import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnalyzer } from '../public/js/analytics.js';
import { rideDetail, detailReportHtml, recordedRouteSegments } from '../public/js/ride-detail.js';

// Shaped like a tester's ride (29 Nov): 12 min parked, then the phone locked for 2 h while the
// bike travelled ~95 km. Synthetic coordinates, no real track.
const T0 = 1.8e12, MIN = 60000;
const parked = {
  id: 'r1', detector: 4,
  summary: { startT: T0, endT: T0 + 29 * MIN, distanceKm: 0, maxSpeedKmh: 0, avgSpeedKmh: 0, ascent: 0, descent: 39, minAlt: 118, maxAlt: 157,
    maxLeanLeft: 0, maxLeanRight: 0, peakG: 0, avgRoughness: 0.48, mountShake: null, shifts: 0, scores: { overall: 100, smooth: 100, braking: 100, shifting: null } },
  events: [
    { id: 'g1', type: 'gap', t: T0 + 1 * MIN, durationMs: 7 * MIN, severity: 'minor' },
    { id: 'f1', type: 'fall', t: T0 + 1 * MIN, lat: 12.0, lon: 79.0, speedKmh: 0, severity: 'critical', tiltDeg: 56 },
    { id: 'g2', type: 'gap', t: T0 + 12 * MIN, durationMs: 125 * MIN, severity: 'minor' },
  ],
  track: [
    { t: T0, lat: 12.0, lon: 79.0, alt: 157, v: 0 },
    { t: T0 + 30000, lat: 12.0001, lon: 79.0001, alt: 157, v: 0 },
    { t: T0 + 12 * MIN, lat: 12.013, lon: 78.997, alt: 155, v: 0 },
    { t: T0 + 137 * MIN, lat: 11.843, lon: 79.857, alt: 118, v: 0 },
  ],
  timeline: [{ t: T0, v: 0, rpm: null }, { t: T0 + 29 * MIN, v: 0, rpm: null }],
};

test('a parked ride with a long pause is reported as unrecorded, not as a perfect ride', () => {
  const d = rideDetail(parked);
  assert.equal(d.score, null, 'no score for 0 km even though the old summary said 100');
  assert.equal(d.wallMs, 137 * MIN, 'ride time runs to the last GPS fix, not the last motion sample');
  assert.equal(d.pausedMs, 132 * MIN);
  assert.equal(d.coveragePct, 4);
  assert.ok(d.unrecordedKm > 90 && d.unrecordedKm < 100, `unrecorded ${d.unrecordedKm} km`);
  assert.equal(d.avgKmh, null); assert.equal(d.maxKmh, null);
  assert.deepEqual(d.segments, [], 'old stationary fixes do not become a measured route');
  assert.ok(d.notes.some((n) => /Recorded 5 min of 2 h 17 min/.test(n)), d.notes.join('\n'));
  assert.ok(d.notes.some((n) => /at least 9\d km/.test(n)));
  assert.ok(d.notes.some((n) => /Not scored/.test(n)));
  assert.ok(d.notes.some((n) => /fall alert on this ride happened at 0 km\/h/.test(n)));
});

test('the HTML report shows "—" for what was not measured and lists every event', () => {
  const html = detailReportHtml(rideDetail(parked, [{ id: 'w', status: 'new', plate: 'TN11AB1234', analysis: { helmet: { verdict: 'no helmet' } } }, { id: 'x', status: 'dismissed', plate: 'KA01' }]));
  assert.match(html, /<title>RideLens ride report/);
  assert.match(html, /Ride score<\/small><b>—/);
  assert.match(html, /No OBD-II adapter connected/);
  assert.match(html, /TN11AB1234/); assert.doesNotMatch(html, /KA01/, 'dismissed reports left out');
  assert.match(html, /Fall alert/);
  assert.match(html, /<h2>Route<\/h2><p class="muted">No movement recorded/);
  assert.doesNotMatch(html, /<polyline/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('a normal ride keeps its score and full coverage', () => {
  const track = Array.from({ length: 600 }, (_, i) => ({ t: T0 + i * 1000, lat: 12 + i * 1e-4, lon: 79, alt: 100 + (i % 50), v: 40 }));
  const ride = { id: 'r2', summary: { startT: T0, endT: T0 + 599000, distanceKm: 6.7, maxSpeedKmh: 62, avgSpeedKmh: 40, ascent: 20, descent: 18, scores: { overall: 82, smooth: 80, braking: 90, shifting: null } },
    events: [{ id: 'p', type: 'pothole', t: T0 + 5000, lat: 12, lon: 79, severity: 'moderate', p2pG: 1.2, speedKmh: 38 }], track,
    timeline: track.map((p) => ({ t: p.t, v: p.v, rpm: 3000 })) };
  const d = rideDetail(ride);
  assert.equal(d.score.overall, 82); assert.equal(d.coveragePct, 100); assert.equal(d.unrecordedKm, 0);
  assert.equal(d.counts.potholes, 1); assert.ok(d.engine); assert.equal(d.notes.length, 0);
  assert.ok(d.speed.length <= 240);
  assert.doesNotMatch(detailReportHtml(d), /undefined|NaN/);
});

test('stationary GPS drift is suppressed before and after measured movement', () => {
  const analyzer = createAnalyzer();
  const fix = (i, north, speed) => analyzer.pushGps(T0 + i * 1000, {
    lat: 12 + north / 111320, lon: 79, accuracy: 10, speed,
  });
  for (let i = 0; i < 60; i++) fix(i, i % 4 * 5, 0);
  assert.equal(analyzer.summary().distanceKm, 0);
  assert.ok(analyzer.track[0].lat !== analyzer.track[1].lat, 'the raw fixes drift');
  assert.deepEqual(recordedRouteSegments(analyzer.track), []);
  assert.match(detailReportHtml(rideDetail({ track: analyzer.track, summary: analyzer.summary() })), /<h2>Route<\/h2><p class="muted">No movement recorded/);

  for (let i = 60; i < 80; i++) fix(i, (i - 59) * 10, 10);
  for (let i = 80; i < 100; i++) fix(i, 200 + i % 4 * 5, 0);
  const segments = recordedRouteSegments(analyzer.track, analyzer.summary());
  assert.equal(segments.length, 1);
  assert.ok(segments[0][0].t >= T0 + 60000);
  assert.equal(segments[0].at(-1).t, T0 + 79000);
});

test('a recording gap between moving segments stays dashed in the detailed report', () => {
  const track = [0, 1, 90, 91].map((n) => ({ t: T0 + n * 1000, lat: 12 + n / 10000, lon: 79, v: 40 }));
  const detail = rideDetail({ track, summary: { distanceKm: 0.02 } });
  assert.deepEqual(detail.segments, [track.slice(0, 2), track.slice(2)]);
  assert.match(detailReportHtml(detail), /stroke-dasharray="6 6"/);
});
