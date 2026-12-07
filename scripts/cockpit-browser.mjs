import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright';

const data = await mkdtemp(join(tmpdir(), 'ridelens-browser-'));
const screenshots = process.env.RIDELENS_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const server = spawn(process.execPath, ['--input-type=module', '-e', "import { createServer } from './server/server.mjs'; const server = createServer().listen(0, () => console.log('Server listening on ' + server.address().port));"], {
  env: { ...process.env, PORT: '0', DATA_DIR: data }, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;

// A short changing tone supplies deterministic test input to Chromium's fake microphone.
function microphoneFixture(seconds = 4) {
  const rate = 16000;
  const length = rate * seconds;
  const wave = Buffer.alloc(44 + length * 2);
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(length * 2, 40);
  for (let sample = 0; sample < length; sample++) {
    const t = sample / rate;
    const gain = Math.pow(10, (-34 + 13 * Math.sin(t * 4.5)) / 20);
    wave.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 350 * t) * gain * 32767), 44 + sample * 2);
  }
  return wave;
}

function mockAirQuality(context) {
  return context.route('https://air-quality-api.open-meteo.com/**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    assert.match(params.get('latitude'), /^-?\d+\.\d{2}$/);
    const now = Date.now() - Date.now() % 3600000;
    const time = Array.from({ length: 24 }, (_, i) => new Date(now - (23 - i) * 3600000).toISOString().slice(0, 16));
    const fixture = { pm2_5: 100, pm10: 75, nitrogen_dioxide: 9, ozone: 120, carbon_monoxide: 365, sulphur_dioxide: 8 };
    const hourly = Object.fromEntries(Object.entries(fixture).map(([key, value]) => [key, Array(24).fill(value)]));
    return route.fulfill({ json: { current: { time: time.at(-1), ...fixture }, hourly: { time, ...hourly } } });
  });
}

try {
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 8000);
    server.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited (${code})`)); });
    server.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/Server listening on (\d+)/i) || String(chunk).match(/localhost:(\d+)/);
      if (match?.[1] && match[1] !== '0') { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const base = `http://localhost:${port}/`;
  const microphone = join(data, "mic.wav");
  await writeFile(microphone, microphoneFixture());
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${microphone}`],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, colorScheme: 'dark',
    geolocation: { latitude: 12.9716, longitude: 77.5946 }, permissions: ['geolocation', 'microphone'],
    serviceWorkers: 'block',
  });
  await mockAirQuality(context);
  await context.addInitScript(() => {
    // The fixture supplies ride fixes while one-shot geolocation still drives weather.
    Geolocation.prototype.watchPosition = () => 1;
    Geolocation.prototype.clearWatch = () => {};
  });
  await context.route(/https:\/\/(?:fonts\.|[^/]*tile\.openstreetmap\.org)/, (route) => route.abort());
  const original = await readFile(new URL('../public/js/app.js', import.meta.url), 'utf8');
  await context.route('**/js/app.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: original + '\nwindow.rideHarness = { feedImu, feedGps, feedObd };',
  }));
  const simulator = await readFile(new URL('../test/simulator.js', import.meta.url), 'utf8');
  await context.route('**/__sim.js', (route) => route.fulfill({ contentType: 'text/javascript', body: simulator }));
  let requests = 0;
  let failNext = true;
  await context.route('https://api.open-meteo.com/v1/forecast?*', (route) => {
    requests++;
    const { searchParams } = new URL(route.request().url());
    for (const key of ['latitude', 'longitude']) assert.match(searchParams.get(key), /^-?\d+\.\d{2}$/);
    if (failNext) { failNext = false; return route.fulfill({ status: 503 }); }
    const time = '2026-11-23T09:15';
    return route.fulfill({ json: {
      current: { time, temperature_2m: 23.5, weather_code: 2, precipitation: 0.2, wind_speed_10m: 14, wind_direction_10m: 225, wind_gusts_10m: 27 },
      hourly: { time: ['2026-11-23T09:00'], visibility: [12600], precipitation_probability: [20] },
    } });
  });

  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  await page.waitForFunction(() => !!window.rideHarness);
  assert.equal(requests, 0);
  await page.locator('#appearanceLab').waitFor({state:'attached'});
  await page.getByRole('navigation', {name:'RideLens'}).getByRole('button',{name:'Setup',exact:true}).click();
  const dashboardPicker = page.locator('#dashboardAppearance');
  const hudPicker = page.locator('#hudAppearance');
  assert.equal(await dashboardPicker.locator('option').count(),11);
  assert.equal(await hudPicker.locator('option').count(),17);
  await dashboardPicker.selectOption('pearl');
  await hudPicker.selectOption('cyan');
  assert.equal(await page.locator('html').getAttribute('data-dashboard-theme'),'pearl');
  assert.equal(await page.locator('html').getAttribute('data-hud-theme'),'cyan');
  await page.reload();
  await page.waitForFunction(() => !!window.rideHarness);
  await page.locator('#appearanceLab').waitFor({state:'attached'});
  assert.equal(await page.locator('html').getAttribute('data-dashboard-theme'),'pearl');
  assert.equal(await page.locator('html').getAttribute('data-hud-theme'),'cyan');
  await page.getByRole('navigation',{name:'RideLens'}).getByRole('button',{name:'Setup',exact:true}).click();
  await page.getByRole('button',{name:'Restore original appearances'}).click();
  await page.getByRole('navigation',{name:'RideLens'}).getByRole('button',{name:'Live',exact:true}).click();
  assert.equal(await page.locator('html').getAttribute('data-dashboard-theme'),null);
  for(const id of await dashboardPicker.locator('option').evaluateAll(es=>es.map(e=>e.value))) {
    await page.evaluate(async id=>{
      const {applyAppearance}=await import('/js/appearance.js');
      applyAppearance(document.documentElement,'dashboard',id,localStorage);
    },id);
    for(const [width,height] of [[390,844],[768,1024],[1440,900]]) {
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const bounds=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left< -1)&&getComputedStyle(e).visibility!=='hidden';}).slice(0,15).map(e=>({tag:e.tagName,id:e.id,cls:typeof e.className==='string'?e.className:'svg',right:Math.round(e.getBoundingClientRect().right),left:Math.round(e.getBoundingClientRect().left)}))}));
      assert.ok(bounds.scrollWidth<=bounds.width,'Dashboard overflow: '+id+' '+width+' '+JSON.stringify(bounds));
      assert.ok(await page.locator('#recBtn').isVisible());
      if(screenshots) await page.screenshot({path:join(screenshots,'dashboard-'+id+'-'+width+'.png'),animations:'disabled',fullPage:true});
    }
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{delete document.documentElement.dataset.dashboardTheme;localStorage.removeItem('ridelens.lab.dashboard');});
  await page.getByRole('article', { name: 'Coolant thermometer' }).getByText('Needs OBD').waitFor();
  // looks are opt-in; picking one turns off the Theme Lab dashboard theme, and the other way round
  assert.equal(await page.evaluate(() => document.documentElement.dataset.skin), undefined);
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Setup', exact: true }).click();
  await page.locator('#dashboardAppearance').selectOption('pearl');
  await page.locator('#skinGrid [data-skin="obsidian"]').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.skin), 'obsidian');
  assert.equal(await page.locator('html').getAttribute('data-dashboard-theme'), null);
  assert.equal(await page.locator('#dashboardAppearance').inputValue(), 'original');
  await page.locator('#dashboardAppearance').selectOption('teal');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.skin), undefined);
  await page.locator('#dashboardAppearance').selectOption('original');
  // keep Obsidian (drawn scenery) on for the viewport checks below
  await page.locator('#skinGrid [data-skin="obsidian"]').click();
  assert.match(await page.locator('body').evaluate((element) => getComputedStyle(element).backgroundImage), /data:image\/svg\+xml/);
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Live', exact: true }).click();
  await page.getByRole('button', { name: 'Get weather' }).click();
  await page.getByText('Forecast unavailable.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Get weather' }).click();
  await page.getByText('Partly cloudy').waitFor();
  assert.equal(requests, 2);
  await page.getByText('SW · Gusts 27 km/h').waitFor();
  await page.getByRole('button', { name: 'Toggle route perspective' }).click();
  assert.equal(await page.getByRole('button', { name: 'Toggle route perspective' }).getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: 'Toggle route perspective' }).press('Space');
  assert.equal(await page.getByRole('button', { name: 'Toggle route perspective' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Route map' }).click();
  await page.locator('#liveMap').waitFor();
  await page.getByRole('button', { name: 'Hide ride details' }).click();

  await page.getByRole('button', { name: 'Start ride' }).click();
  await page.evaluate(async () => {
    const { createSimulator } = await import('/__sim.js');
    const harness = window.rideHarness;
    const sim = createSimulator({
      seed: 7, startLat: 12.9716, startLon: 77.5946,
      onGps: harness.feedGps, onImu: harness.feedImu, onObd: harness.feedObd,
    });
    const end = Date.now();
    sim.state.t = end - 18 * 60000;
    while (sim.state.t < end) sim.step(0.02);
  });
  await page.getByRole('button', { name: 'Track air quality' }).click();
  await page.getByText('Poor · Estimate', { exact: false }).waitFor();
  assert.equal(await page.locator('#airStatus').getAttribute('data-tone'), 'danger');
  assert.equal(await page.locator('.metric-visibility').last().getAttribute('data-tone'), 'good');
  await page.getByText('Recorded GPS trace', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Road', exact: true }).click();
  await page.getByText('Last 30 s · m/s²').waitFor();
  await page.getByRole('button', { name: 'Speed', exact: true }).click();
  await page.getByRole('button', { name: 'Enable mic' }).click();
  await page.getByText(/Peak -?\d+ dBFS/).waitFor();
  await page.waitForTimeout(2500); // five half-second microphone samples
  for (const [width, height] of [[320, 700], [375, 812], [390, 844], [768, 1024], [1024, 768], [1440, 900], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.rideHarness.feedObd(Date.now(), { speed: 54, rpm: 2875, coolant: 87 }));
    await page.getByRole('article', { name: 'Coolant thermometer' }).getByText('87 °C').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `horizontal overflow at ${width} × ${height}`);
    if (height >= 812) {
      await page.evaluate(() => { window.scrollTo(0,0); });
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const bottom = await page.locator('.cockpit').evaluate((element) => element.getBoundingClientRect().bottom);
      const navTop = await page.locator('#tabbar').evaluate((element) => element.getBoundingClientRect().top);
      const panels = await page.locator('.cockpit-heading,.ride-metrics,.cockpit-route,.cockpit-conditions,.cockpit-trend,.cockpit-noise').evaluateAll(es=>es.map(e=>({class:e.className,height:Math.round(e.getBoundingClientRect().height),top:Math.round(e.getBoundingClientRect().top),bottom:Math.round(e.getBoundingClientRect().bottom)})));
      assert.ok(bottom <= navTop, `cockpit exceeds the viewport at ${width} × ${height} (${bottom} > ${navTop}) ${JSON.stringify(panels)}`);
    }
    if (screenshots && [390, 1440].includes(width)) {
      await page.screenshot({ path: join(screenshots, `cockpit-${width === 390 ? 'phone' : 'desktop'}.png`), animations: 'disabled' });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Uncalibrated · Add dBA' }).click();
  await page.getByLabel('Meter reading (dBA)').fill('90');
  await page.getByRole('button', { name: 'Apply reading' }).click();
  assert.equal(await page.locator('.cockpit-noise').getAttribute('data-tone'), 'caution');
  await page.getByRole('button', { name: '90 dBA · Elevated · Meter' }).click();
  await page.getByLabel('Meter reading (dBA)').fill('90.1');
  await page.getByRole('button', { name: 'Apply reading' }).click();
  assert.equal(await page.locator('.cockpit-noise').getAttribute('data-tone'), 'danger');
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Setup' }).click();
  await page.locator('#units').selectOption('imperial');
  await page.locator('#theme').selectOption('light');
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Live' }).click();
  await page.getByRole('button', { name: 'Enable mic' }).waitFor();
  await page.getByText('SW · Gusts 17 mph').waitFor();
  await page.evaluate(() => window.rideHarness.feedObd(Date.now(), { speed: 54, rpm: 2875, coolant: 108 }));
  const thermometer = page.getByRole('article', { name: 'Coolant thermometer' });
  await thermometer.getByText('226 °F').waitFor();
  await thermometer.getByText('Overheat · OBD').waitFor();
  assert.equal(await thermometer.getAttribute('data-tone'), 'danger');
  await page.getByRole('article', { name: 'Speedometer' }).getByText('mph').waitFor();
  await page.getByRole('button', { name: 'Clear weather' }).click();
  await page.getByText('Location needed').waitFor();
  await page.evaluate(() => {
    window.infographicLabels = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
      window.infographicLabels.push(String(text));
      return original.call(this, text, ...args);
    };
  });
  await page.locator('#recBtn').click();
  await page.locator('#view-report.active #reportBody h2').first().waitFor();
  // end of ride: detailed report as an image (for Photos / Gallery) and as an HTML file
  const done = page.locator('#rideDoneDialog[open]');
  await done.locator('img.ride-done-img').waitFor();
  const img = await done.locator('img.ride-done-img').evaluate((el) => el.decode().then(() => ({ w: el.naturalWidth, h: el.naturalHeight })));
  assert.equal(img.w, 1080); assert.ok(img.h > 3500, `report image ${img.h} px tall`);
  const labels = await page.evaluate(() => window.infographicLabels);
  for (const label of ['Severity distribution', 'Peak activity minutes', 'Road, riding & safety indicators']) assert.ok(labels.includes(label), `Missing JPG infographic label: ${label}`);
  assert.ok(labels.some(label => label.startsWith('Event overview')));
  const [jpg] = await Promise.all([page.waitForEvent('download'), done.getByRole('button', { name: 'Save image (JPG)' }).click()]);
  assert.match(jpg.suggestedFilename(), /^RideLens_ride_.*\.jpg$/);
  assert.deepEqual([...(await readFile(await jpg.path())).subarray(0, 3)], [0xff, 0xd8, 0xff], 'a real JPEG');
  const [html] = await Promise.all([page.waitForEvent('download'), done.getByRole('button', { name: 'Save HTML report' }).click()]);
  const doc = await readFile(await html.path(), 'utf8');
  assert.match(doc, /<h1>RideLens · Ride report analysis<\/h1>/);
  for (const heading of ['Event overview', 'Severity distribution', 'Road condition analysis', 'Risk &amp; activity insights', 'Peak event minutes']) assert.ok(doc.includes(heading), `Missing infographic section: ${heading}`);
  assert.match(doc, /class="donut"/);
  assert.doesNotMatch(doc, /undefined|NaN/);
  if (screenshots) await page.screenshot({ path: join(screenshots, 'ride-done.png') });
  await done.getByRole('button', { name: 'Close' }).click();
  await page.locator('#rideDoneDialog[open]').waitFor({ state: 'detached' }).catch(() => {});
  assert.equal(await page.locator('#rideDoneDialog').evaluate((el) => el.open), false);
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'History' }).click();
  await page.locator('#historyList .item').first().waitFor();
  assert.deepEqual(errors, []);

  // A parked phone can receive changing coordinates while its speed stays zero.
  await page.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Live', exact: true }).click();
  await page.getByRole('button', { name: 'Start ride' }).click();
  await page.evaluate(() => {
    window.routeReportLabels = [];
    window.addEventListener('ridelens:cockpit', ({ detail }) => { window.parkedCockpit = detail; });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text === 'No movement recorded') window.routeReportLabels.push(args[1]);
      return fillText.call(this, text, ...args);
    };
    window.parkedEnd = Date.now();
    const start = window.parkedEnd - 60000;
    for (let i = 0; i <= 60; i++) {
      window.rideHarness.feedGps(start + i * 1000, {
        lat: 12.9716 + i * 0.000006, lon: 77.5946 + Math.sin(i) * 0.00007, accuracy: 15, speed: 0,
      });
      window.rideHarness.feedImu(start + i * 1000, { x: 0, y: 0, z: 9.81 }, { x: 0, y: 0, z: 0 });
    }
  });
  await page.waitForFunction(() => window.parkedCockpit?.snap.fix?.t === window.parkedEnd);
  assert.deepEqual(await page.evaluate(() => window.parkedCockpit.route), []);
  await page.getByText('Waiting for a recorded GPS track').waitFor();
  await page.locator('#recBtn').click();
  await page.locator('#rideDoneDialog[open] img.ride-done-img').waitFor();
  assert.equal(await page.evaluate(() => new Set(window.routeReportLabels).size), 2, 'JPG labels both route and speed as stationary');
  const [parkedHtml] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#rideDoneDialog').getByRole('button', { name: 'Save HTML report' }).click(),
  ]);
  const parkedReport = await readFile(await parkedHtml.path(), 'utf8');
  assert.match(parkedReport, /<h2>Route<\/h2><p class="muted">No movement recorded/);
  assert.doesNotMatch(parkedReport, /<polyline/);
  await page.locator('#rideDoneDialog').getByRole('button', { name: 'Close' }).click();
  await page.locator('#reportMap').getByText('No movement recorded').waitFor();

  const evidence = await browser.newContext({
    viewport: { width: 390, height: 844 }, geolocation: { latitude: 12.9716, longitude: 77.5946 },
    permissions: ['camera', 'geolocation'], serviceWorkers: 'block', acceptDownloads: true,
  });
  await mockAirQuality(evidence);
  await evidence.addInitScript(() => {
    window.tf = {};
    window.cocoSsd = { load: async () => ({ detect: async () => [
      { class: 'motorcycle', score: 0.93, bbox: [100, 180, 240, 160] },
      { class: 'person', score: 0.88, bbox: [160, 90, 70, 132] },
    ] }) };
    window.Tesseract = { createWorker: async () => ({
      setParameters: async () => {},
      recognize: async (blob) => {
        if (blob.type !== 'image/png') throw new Error('Expected a processed OCR region');
        return { data: { text: 'KA 01 AB 1234', confidence: 95 } };
      },
    }) };
  });
  const evidencePage = await evidence.newPage();
  evidencePage.on('pageerror', (error) => errors.push(error.message));
  await evidencePage.goto(base);
  await evidencePage.getByRole('region', { name: 'Air pollution' }).getByRole('button', { name: 'Track air quality' }).click();
  await evidencePage.getByText('Poor · Estimate', { exact: false }).waitFor();
  await evidencePage.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Camera', exact: true }).click();
  assert.equal(await evidencePage.getByRole('region', { name: 'Air pollution' }).count(), 0);
  await evidencePage.getByRole('button', { name: 'Start camera' }).click();
  // the camera opens full screen with its controls drawn over the picture
  await evidencePage.locator('#hud').waitFor();
  await evidencePage.waitForFunction(() => Number.isFinite(window.__autoWatchStatus?.inferMs), null, { timeout: 30000 });
  assert.ok(await evidencePage.evaluate(() => window.__autoWatchStatus.inferMs > 0), 'live YOLOX model completed inference');
  const hud = await evidencePage.evaluate(() => {
    const cam = document.getElementById('camBox').getBoundingClientRect();
    const inView = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && r.width > 40; };
    return { full: Math.round(cam.width) === innerWidth && Math.round(cam.height) === innerHeight, buttons: ['hudExit', 'hudAuto', 'hudVoice', 'hudDash', 'hudRide'].every(inView) };
  });
  assert.deepEqual(hud, { full: true, buttons: true }, 'full-screen camera with every control on screen');
  if (screenshots) await evidencePage.screenshot({ path: join(screenshots, 'camera-fullscreen.png') });
  // Render every HUD preset over the existing fake camera, not a generated mockup.
  for (const id of await evidencePage.locator('#hudAppearance option').evaluateAll(es=>es.map(e=>e.value))) {
    await evidencePage.evaluate(async id => {
      const {applyAppearance}=await import('/js/appearance.js');
      applyAppearance(document.documentElement,'hud',id,localStorage);
    },id);
    for(const [width,height] of [[390,844],[844,390]]) {
      await evidencePage.setViewportSize({width,height});
      const ok=await evidencePage.evaluate(()=>['hudExit','hudAuto','hudVoice','hudDash','hudRide'].every(id=>{const r=document.getElementById(id).getBoundingClientRect();return r.width>=40&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}));
      assert.ok(ok,'HUD control bounds: '+id+' '+width+'x'+height);
      if(screenshots) await evidencePage.screenshot({path:join(screenshots,'hud-'+id+'-'+width+'.png'),animations:'disabled'});
    }
  }
  await evidencePage.setViewportSize({width:390,height:844});
  await evidencePage.evaluate(()=>{delete document.documentElement.dataset.hudTheme;localStorage.removeItem('ridelens.lab.hud');});
  // discreet: nothing on the full-screen camera says what is being looked for, and there is no tap-to-capture
  const hudText = await evidencePage.locator('#hud').innerText();
  assert.doesNotMatch(hudText, /wrong/i, `HUD text: ${hudText}`);
  assert.equal(await evidencePage.locator('#hudCapture').count(), 0);
  // voice commands switch screens (recogniser itself needs a real microphone; the command path is tested here)
  await evidencePage.evaluate(() => window.__voice.runVoice(window.__voice.parseCommand('show history')));
  assert.equal(await evidencePage.evaluate(() => document.querySelector('#view-history').classList.contains('active') && !document.body.classList.contains('immersive')), true);
  await evidencePage.evaluate(() => window.__voice.runVoice(window.__voice.parseCommand('camera')));
  assert.equal(await evidencePage.evaluate(() => document.body.classList.contains('immersive')), true, 'voice "camera" reopens the full-screen camera');
  // a hands-free detection: focus/zoom, burst, and the zoomed-in vehicle shown on the HUD
  // a phone's GPS keeps reporting; the emulated one reports once, so move it a step (same air
  // cell) the way a real fix stream would, or a slow page can outlive the 15 s fix window
  await evidence.setGeolocation({ latitude: 12.97161, longitude: 77.59461 });
  await evidencePage.waitForTimeout(300);
  await evidencePage.evaluate(() => window.__autoCapture({ type: 'Two-wheeler', vehicleClass: 'motorcycle', distanceM: 12, lateralM: -0.6, closingKmh: 60, oncomingKmh: 30, ownSpeedKmh: 30, score: 0.9, sightings: 4, spanS: 1, keep: 'left', box: [0.25, 0.35, 0.4, 0.4] }));
  await evidencePage.locator('#hudZoom').waitFor();
  assert.equal((await evidencePage.locator('#hudAlert').innerText()).trim(), '✓ Saved');
  if (screenshots) await evidencePage.screenshot({ path: join(screenshots, 'camera-autozoom.png') });
  // the HUD's Menu: leave full screen to the camera page (it used to be a plain Exit button)
  await evidencePage.locator('#hudExit').click();
  assert.equal(await evidencePage.locator('#hudMenu').isVisible(), true, 'Menu opens');
  await evidencePage.locator('#hudMenu button[data-go="camera"]').click();
  // Poll explicitly: an async predicate returns a Promise, which waitForFunction treats as
  // truthy at once, so the old wait passed before the analysis had been saved.
  for (let i = 0; ; i++) {
    const done = await evidencePage.evaluate(async () => {
      const { db } = await import('/js/db.js');
      return (await db.all('reports')).some((report) => report.analysis?.status === 'complete');
    });
    if (done) break;
    assert.ok(i < 120, 'evidence analysis did not complete within 60 s');
    await evidencePage.waitForTimeout(500);
  }
  assert.equal(await evidencePage.evaluate(() => document.body.classList.contains('immersive')), false);
  await evidencePage.locator('#wsList .item').first().click();
  await evidencePage.getByText('Air at capture · India AQI 233', { exact: false }).waitFor();
  assert.equal(await evidencePage.locator('#rpType').inputValue(), 'Two-wheeler');
  await evidencePage.getByText('Direction estimate', { exact: true }).waitFor();
  // The plate model ran and found no plate in the fake camera's picture. Reading other parts of
  // the vehicle as a plate made up registrations (7 Dec), so nothing is filled in; the manual
  // plate area below still reads one.
  assert.equal(await evidencePage.locator('#rpPlate').inputValue(), '');
  assert.equal(await evidencePage.evaluate(async () => { const { db } = await import('/js/db.js'); return (await db.all('reports'))[0].analysis.plateNote; }), 'no number plate found on this vehicle in the photos');
  const color = await evidencePage.evaluate(async () => {
    const { analyzeEvidence } = await import('/js/evidence-analysis.js');
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#c81818';
    ctx.fillRect(0, 0, 640, 480);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
    return (await analyzeEvidence([{ blob }])).vehicle.color;
  });
  assert.equal(color, 'Red');
  await evidencePage.locator('#rpPlate').fill('');
  await evidencePage.getByRole('button', { name: 'Select plate area' }).click();
  const bounds = await evidencePage.locator('#rpMain').boundingBox();
  await evidencePage.mouse.move(bounds.x + bounds.width * 0.37, bounds.y + bounds.height * 0.46);
  await evidencePage.mouse.down();
  await evidencePage.mouse.move(bounds.x + bounds.width * 0.63, bounds.y + bounds.height * 0.55, { steps: 5 });
  await evidencePage.mouse.up();
  await evidencePage.getByText('Plate area selected. Tap Read plate.').waitFor();
  await evidencePage.getByRole('button', { name: 'Read plate' }).click();
  await evidencePage.getByText('Filled plate. Review and tap Save.').waitFor();
  await evidencePage.getByRole('button', { name: 'Save', exact: true }).click();
  const report = await evidencePage.evaluate(async () => {
    const { db } = await import('/js/db.js');
    const [saved] = await db.all('reports');
    const crops = Object.fromEntries(Object.entries(saved.analysis?.crops || {}).map(([k, b]) => [k, b?.size || 0]));
    return { ...saved, photos: saved.photos.map(({ blob }) => blob.size), crops };
  });
  assert.equal(report.plate, 'KA01AB1234');
  assert.equal(report.vehicleType, 'Two-wheeler');
  assert.equal(report.analysis.vehicle.rider, true);
  assert.equal(report.lat, 12.97161);
  assert.ok(report.gpsTime);
  // compact storage: one key photo plus the vehicle / rider / head snapshots
  assert.ok(report.compacted && report.photos.length === 1 && report.photos[0] > 0, `photos ${report.photos}`);
  assert.ok(report.crops.vehicle > 0 && report.crops.rider > 0 && report.crops.head > 0, `crops ${JSON.stringify(report.crops)}`);
  assert.equal(report.analysis.helmet.model, 'ok', 'helmet model ran');
  assert.ok(['helmet', 'no helmet', 'unclear'].includes(report.analysis.helmet.verdict));
  assert.equal(report.analysis.models.plate, 'ok', 'plate model ran');
  await evidencePage.getByRole('button', { name: 'Stop camera' }).click();
  await evidencePage.getByRole('button', { name: 'Live', exact: true }).click();
  await evidencePage.getByRole('button', { name: 'Stop tracking' }).click();
  assert.equal(await evidencePage.locator('#airStats').isHidden(), true);
  assert.deepEqual(errors, []);

  // A phone's HTTP cache can hand out an old app.js under a fresh page (the 26 Nov field
  // report: new buttons, old code, nothing worked). The page must notice and heal itself.
  const stale = await browser.newContext({ serviceWorkers: 'block' });
  let staleServed = 0;
  await stale.route('**/js/app.js', (route) => (staleServed++ === 0
    ? route.fulfill({ contentType: 'text/javascript', body: '/* an older RideLens build */' })
    : route.continue()));
  const stalePage = await stale.newPage();
  await stalePage.goto(base);
  await stalePage.waitForFunction(() => !!window.__RIDELENS_APP_BUILD, null, { timeout: 20000 });
  assert.equal(await stalePage.evaluate(() => window.__RIDELENS_APP_BUILD === window.__RIDELENS_SHELL_BUILD), true, 'reloaded onto matching code');
  await stale.close();

  // Voice commands end to end, with a stand-in recogniser (the real one needs Apple's/Google's
  // servers): it ends after every phrase like iOS does, so the auto-restart is exercised too.
  const voiceCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['camera', 'geolocation'], geolocation: { latitude: 12.97, longitude: 77.59 } });
  await voiceCtx.addInitScript(() => {
    localStorage.setItem('ridelens.settings', JSON.stringify({
      ytLink: 'https://music.youtube.com/playlist?list=PLtestRideLensPlaylist',
    }));
    window.__musicActions = [];
    window.YT = { Player: class {
      constructor(_id, { events }) {
        this.events = events;
        queueMicrotask(() => events.onReady());
      }
      getVideoData() { return { title: 'Test track' }; }
      playVideo() {
        window.__musicActions.push('play');
        this.events.onStateChange({ data: 1 });
      }
      pauseVideo() {
        window.__musicActions.push('pause');
        this.events.onStateChange({ data: 2 });
      }
      previousVideo() { window.__musicActions.push('previous'); }
      nextVideo() { window.__musicActions.push('next'); }
    }};
    window.__sr = { starts: 0, active: null };
    class FakeSR { start() { window.__sr.starts++; window.__sr.active = this; setTimeout(() => this.onstart?.(), 10); } abort() { setTimeout(() => this.onend?.(), 5); } stop() { this.abort(); } }
    window.webkitSpeechRecognition = FakeSR; window.SpeechRecognition = FakeSR;
    window.__say = (text) => { const rec = window.__sr.active; rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); setTimeout(() => rec.onend?.(), 20); };
  });
  const voicePage = await voiceCtx.newPage();
  voicePage.on('pageerror', (error) => errors.push(error.message));
  await voicePage.goto(base);
  // the app module loads after the page's load event: tap only once it is listening for taps
  // (on CI the earlier tap landed before app.js had run, and voice never started)
  await voicePage.waitForFunction(() => !!window.__voice && window.__RIDELENS_APP_BUILD);
  await voicePage.mouse.click(200, 300); // first tap: microphone (and motion access) may start
  await voicePage.waitForFunction(() => window.__sr.starts > 0, null, { timeout: 10000 });
  const say = async (text, check) => {
    const starts = await voicePage.evaluate(() => window.__sr.starts);
    await voicePage.evaluate((t) => window.__say(t), text);
    await voicePage.waitForFunction(check, null, { timeout: 8000 });
    await voicePage.waitForFunction((previous) => window.__sr.starts > previous, starts);
  };
  await say('RideLens start ride', () => document.getElementById('recLabel').textContent === 'Stop');
  await say('RideLens camera', () => document.querySelector('#view-wrongside.active'));
  const youtubeControls = voicePage.getByRole('group', { name: 'Music controls', exact: true });
  await youtubeControls.waitFor();
  const music = voicePage.getByRole('group', { name: 'Camera music controls' });
  assert.equal(await music.isVisible(), false, 'no HUD controls until an audio file is selected');
  await voicePage.locator('#cameraMusicFile').setInputFiles({
    name: 'track.wav', mimeType: 'audio/wav', buffer: microphoneFixture(30),
  });
  const forward = music.getByRole('button', { name: 'Fast forward 10 seconds' });
  await forward.click();
  const audio = voicePage.locator('#cameraMusicAudio');
  assert.equal(await audio.evaluate((el) => el.currentTime), 10);
  await music.getByRole('button', { name: 'Rewind 10 seconds' }).click();
  assert.equal(await audio.evaluate((el) => el.currentTime), 0);
  await music.getByRole('button', { name: 'Play music' }).click();
  await music.getByRole('button', { name: 'Pause music' }).click();
  assert.equal(await audio.evaluate((el) => el.paused), true);
  await say('RideLens start camera', () => document.body.classList.contains('immersive') && document.getElementById('hudVoiceText').textContent === 'Listening');
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1440, 900]]) {
    await voicePage.setViewportSize({ width, height });
    assert.equal(await music.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const stats = document.querySelector('.hud-stats').getBoundingClientRect();
      const bottom = document.querySelector('.hud-bottom').getBoundingClientRect();
      return box.width <= 140 && box.height <= 46 && box.left >= 0
        && box.right <= innerWidth && box.bottom <= bottom.top && box.top >= stats.bottom
        && box.top > innerHeight / 2 && getComputedStyle(el).pointerEvents === 'none';
    }), true, `unobtrusive HUD at ${width}×${height}`);
    assert.equal(await youtubeControls.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const local = document.getElementById('cameraMusic').getBoundingClientRect();
      const bottom = document.querySelector('.hud-bottom').getBoundingClientRect();
      return !!el.closest('#camBox') && box.width > 0 && box.height > 0
        && box.left >= 0 && box.right <= innerWidth && box.top >= local.bottom
        && box.bottom <= bottom.top;
    }), true, `YouTube controls fit inside the HUD at ${width}×${height}`);
  }
  if (screenshots) await voicePage.screenshot({ path: join(screenshots, 'camera-music-hud.png') });
  await youtubeControls.getByRole('button', { name: 'Play', exact: true }).click();
  await voicePage.waitForFunction(() => document.getElementById('mfPlay').classList.contains('on'));
  await youtubeControls.getByRole('button', { name: 'Next song' }).click();
  await youtubeControls.getByRole('button', { name: 'Previous song' }).click();
  await youtubeControls.getByRole('button', { name: 'Pause', exact: true }).click();
  assert.deepEqual(await voicePage.evaluate(() => window.__musicActions.slice(-4)), ['play', 'next', 'previous', 'pause']);
  await say('RideLens play music', () => !document.getElementById('cameraMusicAudio').paused);
  await say('volume down', () => document.getElementById('hudHeard').textContent === 'Music volume 90%');
  await say('volume down', () => document.getElementById('hudHeard').textContent === 'Music volume 80%');
  await say('volume up', () => document.getElementById('hudHeard').textContent === 'Music volume 90%');
  await say('pause music', () => document.getElementById('cameraMusicAudio').paused);
  const pausedAt = await audio.evaluate((el) => el.currentTime);
  await say('fast forward', () => document.getElementById('hudHeard').textContent === 'Skipped forward 10 seconds');
  assert.ok(Math.abs(await audio.evaluate((el) => el.currentTime) - Math.min(30, pausedAt + 10)) < 0.1);
  await say('rewind', () => document.getElementById('hudHeard').textContent === 'Rewound 10 seconds');
  assert.ok(Math.abs(await audio.evaluate((el) => el.currentTime) - Math.min(20, pausedAt)) < 0.1);
  await say('stop music', () => document.getElementById('hudHeard').textContent === 'Music stopped');
  assert.equal(await audio.evaluate((el) => el.currentTime), 0);
  await say('RideLens history', () => document.querySelector('#view-history.active') && !document.body.classList.contains('immersive'));
  await say('stop the ride', () => document.getElementById('recLabel').textContent !== 'Stop');
  assert.ok(await voicePage.evaluate(() => window.__sr.starts >= 5), 'listener restarted itself after each phrase');
  assert.deepEqual(errors, []);
  await voiceCtx.close();

  const offline = await browser.newContext();
  await offline.route('https://**/*', (route) => route.abort());
  const offlinePage = await offline.newPage();
  await offlinePage.goto(base);
  await offlinePage.evaluate(() => navigator.serviceWorker.ready);
  await offlinePage.waitForFunction(() => !!navigator.serviceWorker.controller);
  await offline.setOffline(true);
  await offlinePage.reload();
  await offlinePage.getByRole('heading', { name: 'Ride dashboard' }).waitFor();
  await offlinePage.getByRole('navigation', { name: 'RideLens' }).getByRole('button', { name: 'Setup' }).click();
  await offlinePage.getByRole('heading', { name: 'OBD-II adapter' }).waitFor();
  console.log('Cockpit browser checks passed, including seven viewports, air quality, evidence capture, camera music and offline reload.');
} finally {
  await browser?.close();
  if (server.exitCode == null && !server.killed) { server.kill(); await once(server, 'exit'); }
  await rm(data, { recursive: true, force: true });
}
